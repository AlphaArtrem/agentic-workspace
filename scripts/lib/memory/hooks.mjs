// Harness hook runtime: `aw-memory hook <event>`.
//
// One entrypoint for Claude Code and Codex lifecycle hooks and for the git
// hooks that `aw-memory hooks install` writes. It reads the harness JSON on
// stdin (git events read nothing), runs the matching memory operation, and
// answers with the exit code and output the harness expects:
//
// - session-start: prints budgeted boot context as `additionalContext`
//   (re-injected after `compact` and `clear`, so memory survives summaries),
//   followed by the attempts card (attempts.mjs): recent ideas tested and
//   their verdicts, rebuilt from records so repeated compaction loses none.
// - user-prompt-submit: records per session whether the user explicitly asked
//   for the project docs (docs-access.mjs), so doc reads are allowed after.
// - pre-tool-use: checks reads of human docs (Read, Grep, Glob, and shell
//   reads) against `context.docs_access` (docs-access.mjs): allowed when the
//   user asked for docs or the session is updating that doc, otherwise a note
//   once per doc (warn) or a denied call (block). Then it guards Bash commands
//   and Edit/Write/MultiEdit/NotebookEdit (and Codex apply_patch) paths. block and needs_human exit 2 with the cited
//   reason on stderr; warn and needs_review allow the call and pass the cited
//   reason to the model as `additionalContext`. Nothing is ever auto-approved.
//   The guard speaks only when specific, once per session, and briefly: at
//   most 3 findings and 600 characters, a warn or needs_review finding shown
//   once per session, and in warn-only mode a weak semantic match not at all
//   (hook-guard.mjs). block and needs_human findings are always shown.
// - stop and session-end: run close-session in non-strict mode over the
//   transcript, adding candidates only: new scripts, and failed commands that
//   recur (session-failures.mjs; a no-match probe, a harness refusal, or a
//   one-off failure is never captured). Skipped when the transcript has not
//   changed since the last capture for that session. Always exit 0, because a
//   Stop hook that exits 2 would force the agent to keep going. Once per
//   session, a Stop may instead answer {"decision": "block", "reason": ...} to
//   ask the agent to review a few low-risk candidates no AI reviewer could
//   confirm (in-session-review.mjs), and to update the human docs that
//   describe files the session changed without touching them (doc-update.mjs);
//   both are asked together at most once each, never while
//   `stop_hook_active` is set.
// - Codex user pre-compact: captures like Stop before the summary, without
//   returning output. The SessionStart compact event replays the ledger card.
// - pre-commit (git): guards the staged paths; block and needs_human exit 2.
// - post-commit (git): imports HEAD as a candidate.
// - After a stop/session-end capture or a post-commit import, when the policy's
//   `auto_review.trigger` enables it, `aw-memory review auto --background` is
//   started detached (auto-review.mjs triggerAutoReview), so the hook itself
//   returns at once.
// - After a post-commit import, when `freshness.trigger` lists post-commit,
//   `aw-memory freshness check --head --background` is started detached the
//   same way (freshness.mjs triggerFreshness): an incremental check of the
//   records whose evidence the commit touched, then an automatic recheck.
// - session-start adds a one-line "N memories may be stale" note when current
//   records are labeled possibly stale, and a "N items need your review" note
//   when the last upkeep run (upkeep.mjs) left escalations in the digest.
// - After session-start, when `upkeep.catch_up_hours` is set and the last
//   upkeep run is older than that, `aw-memory upkeep --background` is started
//   detached (upkeep.mjs triggerUpkeepCatchUp), for machines that were asleep
//   at the scheduled time.
//
// Recursion guard: with AW_MEMORY_HOOKS_DISABLED=1 (set for every headless AI
// reviewer run, ai-cli.mjs) every event is a no-op that exits 0, so a Claude
// Code or Codex review started by a hook can never fire the project's hooks.
//
// Linked git worktrees (pilot bug B9): `.git/hooks` and project harness
// settings are shared by every worktree of a repository, so a hook can fire
// in a worktree whose own checkout has no `.aw/memory/`. Root resolution stops
// at the checkout boundary (the nearest directory with `.git`) and never
// walks into the enclosing checkout. In a linked worktree without its own
// memory, the read-only events (session-start, pre-tool-use, pre-commit) use
// the main checkout's memory, with paths taken relative to the worktree; the
// events that write memory (stop, session-end, post-commit) are skipped with
// a note in the main checkout's hook.log, because their evidence would cite
// the worktree's files.
//
// Fail-open: an internal error, bad input, or an unscaffolded project never
// breaks the harness. Errors are logged to `.aw/memory/cache/hook.log` (when
// the project has memory) and the hook exits 0. Only a guard block exits 2.
import { execFile as execFileCallback } from 'node:child_process';
import { appendFile, lstat, mkdir, readdir, readFile, rename, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { memoryPaths, readMemoryCorpus } from './store.mjs';
import { JOURNAL_FILENAME } from './journal.mjs';
import { QUARANTINE_DIRNAME, RECOVERY_LOG_FILENAME, SPOOL_DIRNAME } from './write-layer.mjs';
import { appendImportCandidates, bootMemory, closeSession, GUARD_LIMITS, guardAction } from './operations.mjs';
import { GUARD_EXIT_CODES, outcomeSeverity } from './guard.mjs';
import { guardSeenSet, renderHookFindings, selectHookFindings, suppressibleKeys, withGuardSeen } from './hook-guard.mjs';
import { importGitCandidates } from './importers/git.mjs';
import { parseTranscript, patchPaths, readTranscriptTail, sessionCloseInputFromTranscript } from './transcript.mjs';
import { duplicateSessionStartCard, HOOK_STATE_FILENAME, HOOK_STATE_SESSIONS, readHookState, transcriptLabel, updateHookSession } from './hook-state.mjs';
import { triggerAutoReview } from './auto-review.mjs';
import { staleNote, triggerFreshness } from './freshness.mjs';
import { loadPolicy } from './policy.mjs';
import { normalizeFreshnessConfig } from './freshness-config.mjs';
import { readUpkeepRecord, triggerUpkeepCatchUp, upkeepReviewNote } from './upkeep.mjs';
import { inboxCandidateIds, isFollowUpStop, planInSessionReview, reconcileOffers } from './in-session-review.mjs';
import { HOOKS_DISABLED_ENV } from './ai-cli.mjs';
import { memoryCommand } from './hook-install.mjs';
import { normalizeContextConfig } from './context-config.mjs';
import { buildBootCard, buildStatusLine, buildSubagentCard } from './boot-card.mjs';
import { loadBootCardInputs } from './boot-card-data.mjs';
import { MEMORY_DATA_NOTICE } from './projections.mjs';
import { isStore, resolveFrom } from './memory-root.mjs';
import { ATTEMPT_CARD_CHARS, sessionAttemptsCard, subagentAttemptsCard } from './attempts.mjs';
import { readDocCoverage } from './doc-coverage.mjs';
import { listHumanDocs } from './human-docs.mjs';
import { classifyToolCall, decideDocsAccess, detectDocsRequest, docsAccessMessage, sessionDocs, withSessionDocs } from './docs-access.mjs';
import { planDocUpdate } from './doc-update.mjs';
import { codexRoutingNudge } from './codex-routing-nudge.mjs';
import { recordSessionFailures, recurringFailureItem } from './session-failures.mjs';

const execFile = promisify(execFileCallback);

export const HOOK_EVENTS = Object.freeze(['session-start', 'user-prompt-submit', 'pre-tool-use', 'post-tool-use', 'stop', 'session-end', 'pre-compact', 'pre-commit', 'post-commit', 'subagent-start']);
const GIT_EVENTS = new Set(['pre-commit', 'post-commit']);
// Events that only read memory (they may update the hook-state cache); the
// rest add candidates.
const READ_ONLY_EVENTS = new Set(['session-start', 'user-prompt-submit', 'pre-tool-use', 'post-tool-use', 'pre-commit', 'subagent-start']);

// Exit code that blocks a tool call (Claude Code, Codex) or a commit (git).
export const HOOK_BLOCK_EXIT_CODE = 2;

export const HOOK_LIMITS = Object.freeze({
  bootBudget: 3000,
  contextChars: 6000,
  // The harness cuts additionalContext at 10,000 characters; keep a margin.
  totalContextChars: 10000,
  contextMargin: 100,
  reasonChars: 4000,
  stdinBytes: 1024 * 1024,
  stdinTimeoutMs: 2000,
  logBytes: 256 * 1024,
  stateSessions: HOOK_STATE_SESSIONS,
});

export const HOOK_LOG_FILENAME = 'hook.log';
export { HOOK_STATE_FILENAME };

// Tag on candidates the hooks capture, so review can tell them apart.
export const AUTO_CAPTURE_TAG = 'auto-capture';

const SHELL_TOOLS = new Set(['Bash', 'exec_command', 'shell', 'local_shell']);
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

function clip(text, limit) {
  const value = String(text ?? '');
  return value.length > limit ? `${value.slice(0, limit - 20)}\n[... truncated ...]\n` : value;
}

// ---------------------------------------------------------------------------
// Root, log, and state

// Where a hook's memory is. Returns { root, pathRoot, note }: `root` is the
// memory project (null when none applies), `pathRoot` the checkout that tool
// paths are relative to, and `note` { root, message } when the hook is
// skipped on purpose in a linked worktree or submodule. `--root` is taken as
// given; otherwise `CLAUDE_PROJECT_DIR`, the hook's `cwd`, and the process
// cwd are tried in order through the same resolver the CLI uses
// (memory-root.mjs). Global Codex hooks use only their own input cwd.
export async function resolveHookTarget({ root, input, env = process.env, cwd = process.cwd(), event = 'session-start', codexUser = false } = {}) {
  if (root) {
    const given = resolve(root);
    return { root: await isStore(given) ? given : null, pathRoot: given, note: null };
  }
  const starts = [];
  if (!codexUser && env.CLAUDE_PROJECT_DIR) starts.push(resolve(env.CLAUDE_PROJECT_DIR));
  if (typeof input?.cwd === 'string' && isAbsolute(input.cwd)) starts.push(input.cwd);
  if (!codexUser) starts.push(resolve(cwd));
  let note = null;
  for (const start of starts) {
    const found = await resolveFrom(start, 0, { untrusted: codexUser });
    if (!found.root) continue;
    if (found.via === null) return { root: found.root, pathRoot: found.root, note: null, warning: found.warning };
    // The store belongs to another checkout (main of a linked worktree, or the superproject).
    if (READ_ONLY_EVENTS.has(event)) return { root: found.root, pathRoot: found.top, note: null, shared: true, warning: found.warning };
    const what = found.via === 'submodule' ? 'submodule' : 'linked worktree';
    note ??= { root: found.root, warning: found.warning, message: `skipped in ${what} ${found.top}: it has no project memory of its own, and this event would write the other checkout's memory with this checkout's evidence` };
  }
  return { root: null, pathRoot: null, note };
}

// The memory project root for a hook, or null (see resolveHookTarget).
export async function resolveHookRoot(options = {}) {
  return (await resolveHookTarget(options)).root;
}

// A user hook can run in untrusted Codex projects. Check the layout before
// operations that may append, recover, or read through these paths. Leave a
// pending journal for an explicit AW command to recover.
async function localNode(path, directory = false) {
  try {
    const info = await lstat(path);
    return directory ? info.isDirectory() : info.isFile() && info.nlink === 1;
  } catch (error) {
    if (error.code === 'ENOENT') return true;
    throw error;
  }
}

async function safeCodexMemoryLayout(root) {
  const paths = memoryPaths(root);
  const aw = join(root, '.aw');
  const bin = join(aw, 'bin');
  const spool = join(paths.cache, SPOOL_DIRNAME);
  const directories = [aw, paths.dir, bin, paths.cache, paths.projections, spool, join(paths.cache, QUARANTINE_DIRNAME)];
  for (const path of directories) {
    if (!await localNode(path, true)) return false;
  }

  const files = [
    paths.events, paths.inbox, paths.freshness, paths.schemasLock, paths.policy,
    join(bin, 'aw-memory'), join(bin, '.gitignore'), join(paths.cache, '.gitignore'),
    join(paths.cache, HOOK_STATE_FILENAME), join(paths.cache, HOOK_LOG_FILENAME), join(paths.cache, RECOVERY_LOG_FILENAME),
  ];
  if (!(await Promise.all(files.map((path) => localNode(path)))).every(Boolean)) return false;

  try {
    await lstat(join(paths.cache, JOURNAL_FILENAME));
    return false;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  try {
    const spooled = (await readdir(spool)).filter((name) => name.endsWith('.jsonl'));
    return (await Promise.all(spooled.map((name) => localNode(join(spool, name))))).every(Boolean);
  } catch (error) {
    if (error.code === 'ENOENT') return true;
    throw error;
  }
}

// Appends one line to hook.log, rotating it to hook.log.1 past the size cap.
// Input values are never logged; they may hold secrets.
export async function writeHookLog(root, event, level, message, { now = new Date() } = {}) {
  if (!root) return;
  const { cache } = memoryPaths(root);
  const path = join(cache, HOOK_LOG_FILENAME);
  await mkdir(cache, { recursive: true });
  try {
    if ((await stat(path)).size > HOOK_LIMITS.logBytes) await rename(path, `${path}.1`);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await appendFile(path, `${now.toISOString()} ${event} ${level} ${String(message).replace(/\s+/g, ' ').trim()}\n`, 'utf8');
}

// ---------------------------------------------------------------------------
// Responses

// `log` is written to hook.log at `level` (warn unless given). `trigger` asks
// runHook to consider starting background auto-review.
function respond({ exitCode = 0, stdout = '', stderr = '', log = null, level = 'warn', trigger = false } = {}) {
  return { exitCode, stdout, stderr, log, level, trigger };
}

function hookJson(eventName, text, { memoryNotice = false } = {}) {
  const additionalContext = memoryNotice ? `${MEMORY_DATA_NOTICE}\n\n${text}` : text;
  return `${JSON.stringify({ hookSpecificOutput: { hookEventName: eventName, additionalContext } })}\n`;
}

// ---------------------------------------------------------------------------
// session-start

const SESSION_START_HEADERS = Object.freeze({
  compact: 'Project memory, re-injected after context compaction. It replaces any earlier copy.',
  clear: 'Project memory, re-injected after the conversation was cleared.',
  resume: 'Project memory for this resumed session.',
});

async function countLines(path) {
  try {
    return (await readFile(path, 'utf8')).split('\n').filter((line) => line.trim() !== '').length;
  } catch (error) {
    if (error.code === 'ENOENT') return 0;
    throw error;
  }
}

// The stale note follows freshness.enabled; an invalid policy hides it (the
// hook still fails open elsewhere).
async function freshnessNoteEnabled(root) {
  const policy = await loadPolicy(root);
  return policy.ok && normalizeFreshnessConfig(policy.policy.freshness).enabled;
}

async function bootMode(root) {
  const policy = await loadPolicy(root);
  return normalizeContextConfig(policy.ok ? policy.policy.context : undefined).boot;
}

// The attempts card under its own budget, appended after the boot text so a
// long boot never crowds it out. A failure leaves it out (logged) and the
// rest of the session start still goes through.
async function attemptsSection(root, cli, records = null, maxChars = undefined) {
  try {
    return { text: await sessionAttemptsCard(root, { cli, records, maxChars }), log: null };
  } catch (error) {
    return { text: '', log: `attempts card skipped: ${error.message}` };
  }
}

// After a compaction the summary may end with "Not yet in memory" (see
// compactInstructions); the card tells the agent to record those items first.
// The summariser can also cite a record id that does not exist, so the agent
// spot-checks a few and records again any item whose id is missing.
function afterCompactNote(source, cli) {
  if (source !== 'compact') return '';
  return `If the summary above has a "Not yet in memory" section, record those items now (\`${cli} attempt\` for results, \`${cli} handoff\` for running work) before anything else. Then check one or two record ids the summary cites with \`${cli} show <id>\`; record again any item whose id is missing.\n`;
}

function withAttempts(text, attempts, note = '') {
  const tail = `${attempts.text}${note}`;
  return tail ? `${text.trimEnd()}\n\n${tail}` : text;
}

// Boot failed on an unreadable ledger: say so, so the agent does not act as
// if the project had no memory. Exits 0 like every hook.
async function unreadableMemory(root, diagnostics, event = 'SessionStart', preferShim = true) {
  const codes = [...new Set(diagnostics.map((item) => item.code ?? 'unknown'))];
  const cli = await memoryCommand(root, { preferShim });
  const text = event === 'SubagentStart'
    ? `Project memory is unreadable (${codes.slice(0, 5).join(', ')}): run \`${cli} validate\`. This subagent has no project memory or attempts list; say so, do not guess.`
    : `Project memory is unreadable (${codes.slice(0, 5).join(', ')}): run \`${cli} validate\`. This session has no project memory or attempts list until it is fixed; say so, do not guess.`;
  return respond({ stdout: hookJson(event, text), log: `boot failed: ${codes.join(', ')}` });
}

// The small card (context.boot lite): stage, handoff, a few traps and
// decisions, the protocol, then the same notes the full output carries.
async function sessionStartCard(root, input, { preferShim, memoryNotice, includeCoverage }) {
  const inputs = await loadBootCardInputs(root, { includeCoverage });
  if (!inputs.ok) return unreadableMemory(root, inputs.diagnostics, 'SessionStart', preferShim);
  const source = typeof input?.source === 'string' ? input.source : 'startup';
  const cli = await memoryCommand(root, { preferShim });
  const notes = [...inputs.liveStateNotes];
  const pending = await countLines(memoryPaths(root).inbox);
  const upkeep = await readUpkeepRecord(root);
  const status = buildStatusLine({
    coverage: inputs.coverageFragment,
    incomplete: inputs.coverageIncomplete,
    pending,
    review: Number.isInteger(upkeep?.needs_review) ? upkeep.needs_review : 0,
    stale: await freshnessNoteEnabled(root) ? inputs.possiblyStale : 0,
  });
  if (status) notes.push(status);
  const text = buildBootCard({ stage: inputs.stage, handoff: inputs.handoff, traps: inputs.traps, decisions: inputs.decisions, counts: inputs.counts, cli, notes, header: SESSION_START_HEADERS[source] ?? 'Project memory for this session.' });
  // The card above already names the shim once, so the attempts card uses the bare name.
  const attempts = await attemptsSection(root, 'aw-memory', inputs.records);
  return respond({ stdout: hookJson('SessionStart', withAttempts(text, attempts, afterCompactNote(source, 'aw-memory')), { memoryNotice }), log: attempts.log });
}

// The subagent card: read-only, never blocks, empty without a stage, traps or
// ruled-out attempts. The attempts part is skipped (and logged) if it fails.
export async function subagentStartHook(root, { preferShim = true, memoryNotice = false, includeCoverage = true } = {}) {
  const inputs = await loadBootCardInputs(root, { includeCoverage });
  if (!inputs.ok) return unreadableMemory(root, inputs.diagnostics, 'SubagentStart', preferShim);
  const cli = await memoryCommand(root, { preferShim });
  let attempts = '';
  let log = null;
  try {
    attempts = await subagentAttemptsCard(root, { cli, records: inputs.records });
  } catch (error) {
    log = `subagent attempts skipped: ${error.message}`;
  }
  const text = [buildSubagentCard({ stage: inputs.stage, traps: inputs.traps, cli }), attempts].filter((part) => part !== '').join('\n');
  return text === '' ? respond({ log }) : respond({ stdout: hookJson('SubagentStart', text, { memoryNotice }), log });
}

export async function sessionStartHook(root, input, { preferShim = true, memoryNotice = false, includeCoverage = true } = {}) {
  if (await bootMode(root) === 'lite') return sessionStartCard(root, input, { preferShim, memoryNotice, includeCoverage });
  const boot = await bootMemory(root, { budget: HOOK_LIMITS.bootBudget, includeCoverage });
  if (!boot.ok) return unreadableMemory(root, boot.diagnostics, 'SessionStart', preferShim);

  const source = typeof input?.source === 'string' ? input.source : 'startup';
  const pending = await countLines(memoryPaths(root).inbox);
  // The command that works here: `aw-memory` is usually not on PATH.
  const cli = await memoryCommand(root, { preferShim });
  const lines = [
    SESSION_START_HEADERS[source] ?? 'Project memory for this session.',
    '',
    boot.text.trimEnd(),
    '',
    'Project context (facts, current state, traps, decisions, handoff) comes from this memory; for more,',
    `run \`${cli} search "<topic>"\`. Project docs are human reference: read them only when the user asks`,
    'in this session, or to update them for humans.',
    'Hooks: the aw-memory guard checks Bash commands and file edits before they run, and session close',
    `captures review candidates when the session stops. Run memory commands as \`${cli} <command>\`.`,
    `Before writing a new script, run \`${cli} tool find "<intent>"\`; for task-specific memory, run`,
    `\`${cli} boot --task "<task>"\`.`,
  ];
  if (pending > 0) lines.push(`${pending} candidate(s) wait for review: \`${cli} review list\`.`);
  const stale = await freshnessNoteEnabled(root) ? staleNote(boot.possibly_stale) : null;
  if (stale) lines.push(stale);
  const review = await upkeepReviewNote(root);
  if (review) lines.push(`${review}.`);
  // Full boot already includes the memory data notice.
  // The card and the after-compaction note get only what is left of the
  // harness limit after the boot text.
  const bootText = clip(`${lines.join('\n')}\n`, HOOK_LIMITS.contextChars);
  const note = afterCompactNote(source, cli);
  const left = HOOK_LIMITS.totalContextChars - HOOK_LIMITS.contextMargin - bootText.trimEnd().length - 2 - note.length;
  const attempts = await attemptsSection(root, cli, null, Math.min(ATTEMPT_CARD_CHARS, left));
  const text = withAttempts(bootText, attempts, note);
  return respond({ stdout: hookJson('SessionStart', text), log: attempts.log });
}

// ---------------------------------------------------------------------------
// Docs access (user-prompt-submit and the first step of pre-tool-use)

// The session key of a prompt or tool hook: the harness session id, else the
// transcript path; null when the input has neither.
function sessionKeyOf(input) {
  if (typeof input?.session_id === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(input.session_id)) return input.session_id;
  return typeof input?.transcript_path === 'string' && isAbsolute(input.transcript_path) ? `path:${input.transcript_path}` : null;
}

async function withSessionStartPair(root, input, response, { codexUser, now }) {
  const key = sessionKeyOf(input);
  if (!key || !response.stdout) return response;
  const source = typeof input?.source === 'string' ? input.source : 'startup';
  const transcriptPath = typeof input?.transcript_path === 'string' && isAbsolute(input.transcript_path) ? input.transcript_path : null;
  try {
    const duplicate = await duplicateSessionStartCard(root, key, { source, transcriptPath, codexUser, now });
    return duplicate ? { ...response, stdout: '' } : response;
  } catch (error) {
    // A missing or unwritable optional cache must not drop the startup card.
    const note = `could not pair session-start cards (${error.code ?? error.name})`;
    return { ...response, log: response.log ? `${response.log}; ${note}` : note };
  }
}

// The effective docs-access settings: { mode, globs, covered, coverage }. An
// invalid policy turns docs access off (the hook fails open).
async function loadDocsContext(root) {
  const policy = await loadPolicy(root);
  const config = normalizeContextConfig(policy.ok ? policy.policy.context : undefined);
  if (!policy.ok || config.docs_access === 'off') return { mode: 'off', globs: config.human_docs, covered: new Set(), coverage: { docs: {} } };
  const coverage = await readDocCoverage(root);
  return { mode: config.docs_access, globs: config.human_docs, covered: new Set(Object.keys(coverage.docs)), coverage };
}

export async function userPromptSubmitHook(root, input, { pathRoot = root, now = new Date() } = {}) {
  const key = sessionKeyOf(input);
  if (!key || typeof input?.prompt !== 'string') return respond();
  const context = await loadDocsContext(root);
  if (context.mode === 'off') return respond();
  if (sessionDocs((await readHookState(root)).sessions[key]).asked_at) return respond();
  const docs = await listHumanDocs(pathRoot, { globs: context.globs, covered: context.covered });
  const detected = detectDocsRequest(input.prompt, { docs, root: pathRoot });
  if (!detected.asked) return respond();
  const saved = await updateHookSession(root, key, (entry) => withSessionDocs(entry, { asked_at: now.toISOString(), asked_reason: detected.reason }), { now });
  if (!saved) return respond({ log: 'docs request not recorded: hook state busy' });
  return respond({
    stdout: hookJson('UserPromptSubmit', 'aw-memory: the user asked for the project docs, so reading them is fine for the rest of this session. Memory stays the source for project facts.'),
    log: `docs request recorded for this session (${detected.reason})`,
    level: 'info',
  });
}

// The docs-access step of pre-tool-use. Records edit intents, then decides a
// read. Returns {} (nothing to say), { note } (warn), or { block, message }.
async function docsAccessStep(root, input, { pathRoot, now, advisory }) {
  const context = await loadDocsContext(root);
  if (context.mode === 'off') return {};
  const call = classifyToolCall(input, { docs: context, pathRoot });
  if (call.reads.length === 0 && call.edits.length === 0) return {};
  const key = sessionKeyOf(input);
  const session = sessionDocs(key ? (await readHookState(root)).sessions[key] : null);
  if (call.edits.length > 0 && key) {
    await updateHookSession(root, key, (entry) => withSessionDocs(entry, { intents: call.edits }), { now });
    session.intents.push(...call.edits);
  }
  const mode = advisory && context.mode === 'block' ? 'warn' : context.mode;
  const decision = decideDocsAccess({ mode, reads: call.reads, session });
  if (decision.action === 'allow') return {};
  const message = docsAccessMessage(decision, { cli: await memoryCommand(root, { preferShim: !advisory }), tool: input.tool_name });
  if (decision.action === 'block') return { block: true, message, log: `docs read denied: ${decision.paths.join(', ')}` };
  if (key) await updateHookSession(root, key, (entry) => withSessionDocs(entry, { warned: decision.paths }), { now });
  return { note: message };
}

// ---------------------------------------------------------------------------
// pre-tool-use

// The guard action for a tool call, or null when the tool is not guarded.
export function guardInputForTool(input) {
  const tool = input?.tool_name;
  const toolInput = input?.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {};
  if (SHELL_TOOLS.has(tool)) {
    let command = toolInput.command ?? toolInput.cmd;
    if (Array.isArray(command)) command = command.join(' ');
    if (typeof command !== 'string' || command.trim() === '') return null;
    return { command: command.slice(0, GUARD_LIMITS.command) };
  }
  if (EDIT_TOOLS.has(tool)) {
    const path = toolInput.file_path ?? toolInput.notebook_path;
    return typeof path === 'string' && path.trim() !== '' ? { paths: [path.slice(0, GUARD_LIMITS.item)] } : null;
  }
  if (tool === 'apply_patch') {
    const paths = patchPaths(toolInput.command ?? toolInput.input ?? toolInput.patch)
      .map((entry) => entry.path.slice(0, GUARD_LIMITS.item));
    return paths.length > 0 ? { paths: [...new Set(paths)].slice(0, GUARD_LIMITS.paths) } : null;
  }
  return null;
}

// Tool paths inside `pathRoot` (a linked worktree using the main checkout's
// memory) are made relative to it, so policy globs like `config/**` match.
function relativeToCheckout(action, pathRoot, root) {
  if (!action.paths || !pathRoot || pathRoot === root) return action;
  return {
    ...action,
    paths: action.paths.map((path) => {
      if (!isAbsolute(path)) return path;
      const inside = relative(pathRoot, path);
      return inside !== '' && !inside.startsWith('..') && !isAbsolute(inside) ? inside : path;
    }),
  };
}

export async function preToolUseHook(root, input, { pathRoot = root, now = new Date(), advisory = false } = {}) {
  const docs = await docsAccessStep(root, input, { pathRoot, now, advisory });
  if (docs.block) return respond({ exitCode: HOOK_BLOCK_EXIT_CODE, stderr: clip(docs.message, HOOK_LIMITS.reasonChars), log: docs.log, level: 'info' });
  const noted = (text) => (docs.note ? `${docs.note}\n\n${text}` : text);
  const allow = () => (docs.note ? respond({ stdout: hookJson('PreToolUse', clip(docs.note, HOOK_LIMITS.reasonChars), { memoryNotice: advisory }) }) : respond());

  const guarded = guardInputForTool(input);
  if (!guarded) return allow();
  const action = relativeToCheckout(guarded, pathRoot, root);

  // A cache-only lookup may still compute a query vector remotely. Global
  // Codex hooks use only lexical and path rules from project policy.
  const result = await guardAction(root, action, { semantic: advisory ? 'off' : 'cache-only', recover: !advisory });
  if (!result.ok) return respond({ log: `guard failed: ${result.diagnostics.map((item) => item.code).join(', ')}` });

  // Speak only when specific, once per session, and briefly (hook-guard.mjs).
  // block and needs_human findings always pass: they gate the action.
  const key = sessionKeyOf(input);
  const seen = guardSeenSet(key ? (await readHookState(root)).sessions[key] : null);
  const selected = selectHookFindings(result, { seen });
  if (selected.length === 0) return allow();
  const gating = GUARD_EXIT_CODES[result.outcome] === HOOK_BLOCK_EXIT_CODE;
  const top = selected[0].outcome;
  let lead = top === 'warn'
    ? 'aw-memory guard warning: read the cited records before relying on this action.'
    : 'aw-memory guard: this action depends on an open question or a review-level rule. Resolve it or tell the user before going further.';
  if (gating) lead = advisory
    ? `aw-memory guard warning (${result.outcome}): the project policy flags this ${input.tool_name} call. Read the cited records and consult the user before continuing.`
    : `aw-memory guard stopped this ${input.tool_name} call (${result.outcome}). Read the cited records; ask the user before retrying or working around it.`;
  const { text, shown } = renderHookFindings(selected, result.records, lead);
  // Findings that were left out ("+N more") are not marked seen, so they can
  // still show later. A busy hook state only costs one repeated warning.
  const keys = suppressibleKeys(shown);
  if (key && keys.length > 0) await updateHookSession(root, key, (entry) => withGuardSeen(entry, keys), { now });
  if (gating && !advisory) return respond({ exitCode: HOOK_BLOCK_EXIT_CODE, stderr: clip(text, HOOK_LIMITS.reasonChars) });
  return respond({ stdout: hookJson('PreToolUse', noted(clip(text, HOOK_LIMITS.reasonChars)), { memoryNotice: advisory }) });
}

// ---------------------------------------------------------------------------
// stop and session-end

function sessionKey(input, transcriptPath) {
  const id = typeof input?.session_id === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(input.session_id) ? input.session_id : null;
  return id ?? `path:${transcriptPath}`;
}

// Short, filesystem-free session label for evidence refs.
function transcriptRef(key) {
  return `transcript:${transcriptLabel(key)}`;
}

// Candidate items for this session's failures that recur (session-failures.mjs):
// the failed command's run count in this session plus the earlier sessions the
// project-wide `command_failures` map remembers. A failure seen once is only
// remembered. When the hook state is busy the map is not updated and only this
// session's own count decides.
async function recurringFailureItems(root, key, failures, { now }) {
  let totals = null;
  const saved = await updateHookSession(root, key, () => null, {
    now,
    updateFailures: (current) => {
      // Nothing failed here and nothing to forget: leave the state unwritten.
      if (failures.length === 0 && !Object.values(current).some((entry) => entry.sessions.includes(key))) return null;
      const recorded = recordSessionFailures(current, key, failures, now);
      totals = recorded.totals;
      return recorded.map;
    },
  });
  return failures
    .map((failure) => recurringFailureItem(failure, saved === false || !totals ? { count: failure.count, sessions: 1 } : totals.get(failure.key)))
    .filter(Boolean);
}

export async function sessionCaptureHook(root, input, event, { now = new Date(), requestFollowUp = true, collectGitState = true, recover = true } = {}) {
  const askOnStop = event === 'stop' && requestFollowUp;
  const transcriptPath = input?.transcript_path;
  if (typeof transcriptPath !== 'string' || !isAbsolute(transcriptPath) || !transcriptPath.endsWith('.jsonl')) {
    return respond({ log: 'capture skipped: no absolute .jsonl transcript_path in hook input' });
  }
  let info;
  try {
    info = await stat(transcriptPath);
  } catch (error) {
    if (error.code === 'ENOENT') return respond({ log: 'capture skipped: transcript not found' });
    throw error;
  }
  if (!info.isFile()) return respond({ log: 'capture skipped: transcript is not a file' });

  // Debounce: repeated Stop events over an unchanged transcript capture
  // nothing (the Stop requests still run).
  const key = sessionKey(input, transcriptPath);
  const previous = (await readHookState(root)).sessions[key];
  if (previous && previous.size === info.size && previous.mtime_ms === info.mtimeMs) {
    return askOnStop ? withStopRequests(root, input, key, respond(), { now }) : respond();
  }

  const parsed = parseTranscript(await readTranscriptTail(transcriptPath, info.size), { root });
  const closeInput = sessionCloseInputFromTranscript(parsed);
  const failureItems = await recurringFailureItems(root, key, parsed.failures, { now });
  let captured = 0;
  let already = 0;
  let spooled = 0;
  if (closeInput.summary || failureItems.length > 0) {
    const result = await closeSession(root, closeInput, {
      createdBy: 'agent',
      summaryRef: transcriptRef(key),
      tags: [AUTO_CAPTURE_TAG],
      extraItems: failureItems,
      now,
      // Suggestions are for a reader; the hook skips them to stay fast.
      semantic: false,
      collectGitState,
      recover,
      // A busy memory lock spools the candidates instead of blocking.
      onBusy: 'spool',
    });
    if (!result.ok) return respond({ log: `close-session failed: ${result.diagnostics.map((item) => item.code).join(', ')}` });
    captured = result.candidates.length;
    already = result.already_recorded.length;
    spooled = result.spooled ?? 0;
  }

  // The session's other fields (docs access, earlier Stop requests) are kept.
  const saved = await updateHookSession(root, key, (entry) => ({
    ...(entry ?? {}),
    size: info.size,
    mtime_ms: info.mtimeMs,
    captured_at: now.toISOString(),
    event,
    transcript_path: transcriptPath,
    files: parsed.files,
  }), { now });
  const response = respond({
    log: `captured ${captured} candidate(s)${spooled > 0 ? ` (spooled ${spooled}: memory was busy)` : ''}, ${already} already recorded (${parsed.format} transcript: ${parsed.commands.length} command(s), ${parsed.files.length} edited file(s), ${parsed.failures.length} lasting failure(s))${saved ? '' : '; hook state busy, not saved'}`,
    level: 'info',
    trigger: true,
  });
  return askOnStop ? withStopRequests(root, input, key, response, { now }) : response;
}

// ---------------------------------------------------------------------------
// pre-compact

// What the summariser is told to keep. Claude Code appends a PreCompact hook's
// stdout to the compaction instructions. Keep it under 1,200 characters: the
// harness clips hook output.
export function compactInstructions(cli) {
  return [
    'AW project memory is re-injected after this summary (session card and attempts ledger), so keep the summary for what memory may not have yet.',
    'Keep verbatim: (1) every test, benchmark, experiment or check run in this conversation, with its exact numbers (n, metric vs baseline, gate, pass or fail) and its verdict;',
    '(2) decisions made and why; (3) work still running: commands, ids, paths and what to check next.',
    // The shim path appears once, so a long project path cannot push the
    // closing request past the harness's output cap.
    `End the summary with a section "Not yet in memory" listing each item from (1) and (2) that was not recorded with \`${cli}\` (attempt, stage, handoff or close-session) in this conversation, or "none".`,
  ].join(' ') + '\n';
}

// Captures like session-end, then answers with the summariser instructions.
// It must never block compaction (exit 2) and always prints the instructions:
// a failed or skipped capture is only logged.
export async function preCompactHook(root, input, { now = new Date() } = {}) {
  const cli = await memoryCommand(root);
  let capture;
  try {
    capture = await sessionCaptureHook(root, input, 'pre-compact', { now });
  } catch (error) {
    capture = respond({ log: `capture failed: ${error.message}` });
  }
  return { ...capture, exitCode: 0, stderr: '', stdout: compactInstructions(cli) };
}

// The Stop hook's doc-update request (doc-update.mjs) for this session.
async function planStopDocUpdate(root, input, entry) {
  const context = await loadDocsContext(root);
  if (context.mode === 'off') return { ask: false, why: 'context.docs_access is off' };
  const corpus = await readMemoryCorpus(root);
  return planDocUpdate({
    input,
    sessionEntry: entry,
    mode: context.mode,
    files: Array.isArray(entry?.files) ? entry.files : [],
    coverage: context.coverage,
    records: corpus.records,
    docs: context,
    cli: await memoryCommand(root),
  });
}

// Adds the once-per-session requests to a Stop response: review a few
// low-risk candidates only an AI reviewer could have confirmed
// (in-session-review.mjs), and update the human docs that describe changed
// files (doc-update.mjs). Each request is recorded first; when the hook state
// cannot be saved nothing is asked, so a busy cache can never make the agent
// loop. Docs named in the update request become edit intents.
//
// The review offers are project-wide: the ids offered here are recorded
// against this session, and on the session's follow-up Stop the ones it did
// not review become `left` for a human (in-session-review.mjs).
async function withStopRequests(root, input, key, response, { now }) {
  const state = await readHookState(root);
  const entry = state.sessions[key] ?? null;
  const review = await planInSessionReview(root, input, entry, state.in_session_offers);
  const docs = await planStopDocUpdate(root, input, entry);

  const at = now.toISOString();
  const candidateIds = review.ask || Object.keys(state.in_session_offers).length > 0 ? await inboxCandidateIds(root) : null;
  const offerChange = (offers) => reconcileOffers(offers, {
    session: key,
    candidateIds,
    leave: isFollowUpStop(input, entry),
    offered: review.ask ? review.ids : [],
    at,
  });
  if (!review.ask && !docs.ask && !(candidateIds && offerChange(state.in_session_offers).changed)) return response;

  let left = [];
  const saved = await updateHookSession(root, key, (current) => {
    if (!review.ask && !docs.ask) return null;
    let next = { ...(current ?? { captured_at: at, event: 'stop' }) };
    if (review.ask) next.in_session_review_at = at;
    if (docs.ask) next = { ...withSessionDocs(next, { intents: docs.docs }), doc_update_at: at };
    return next;
  }, {
    now,
    updateOffers: candidateIds
      ? (offers) => {
        const change = offerChange(offers);
        left = change.left;
        return change.changed ? change.offers : null;
      }
      : null,
  });
  if (saved === false) return response;
  const notes = [];
  if (left.length > 0) notes.push(`left ${left.length} candidate(s) for a human: ${left.join(', ')}`);
  if (review.ask) notes.push(`asked the agent to review ${review.ids.length} low-risk candidate(s): ${review.ids.join(', ')}`);
  if (docs.ask) notes.push(`asked the agent to update ${docs.docs.length} human doc(s): ${docs.docs.join(', ')}`);
  const log = response.log ? `${response.log}; ${notes.join('; ')}` : notes.join('; ');
  if (!review.ask && !docs.ask) return notes.length > 0 ? { ...response, log, level: 'info' } : response;
  const reason = [review.ask ? review.reason : null, docs.ask ? docs.reason : null].filter(Boolean).join('\n\n');
  return {
    ...response,
    stdout: `${JSON.stringify({ decision: 'block', reason })}\n`,
    log,
    level: 'info',
  };
}

// ---------------------------------------------------------------------------
// git hooks

async function git(root, args) {
  const { stdout } = await execFile('git', ['-c', 'core.quotePath=false', ...args], { cwd: root, maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}

// `gitRoot` is the checkout being committed (a linked worktree may borrow
// the main checkout's memory as `root`).
export async function preCommitHook(root, { gitRoot = root } = {}) {
  const staged = (await git(gitRoot, ['diff', '--cached', '--name-only', '-z'])).split('\0').filter(Boolean);
  if (staged.length === 0) return respond();

  let worst = null;
  const reports = [];
  for (let index = 0; index < staged.length; index += GUARD_LIMITS.paths) {
    const result = await guardAction(root, { paths: staged.slice(index, index + GUARD_LIMITS.paths).map((path) => path.slice(0, GUARD_LIMITS.item)) }, { semantic: 'off' });
    if (!result.ok) return respond({ log: `guard failed: ${result.diagnostics.map((item) => item.code).join(', ')}` });
    if (result.outcome !== 'allow') reports.push(result.text);
    if (!worst || outcomeSeverity(result.outcome) > outcomeSeverity(worst)) worst = result.outcome;
  }
  if (reports.length === 0) return respond();
  const blocked = GUARD_EXIT_CODES[worst] === HOOK_BLOCK_EXIT_CODE;
  const lead = blocked
    ? `aw-memory guard stopped this commit (${worst}). Use git commit --no-verify only after reading the cited records.`
    : `aw-memory guard (${worst}): read the cited records; the commit continues.`;
  return respond({ exitCode: blocked ? HOOK_BLOCK_EXIT_CODE : 0, stderr: clip(`${lead}\n\n${reports.join('\n')}`, HOOK_LIMITS.reasonChars) });
}

// Imports HEAD as a candidate, unless the commit only touches `.aw/`
// (memory upkeep, which would otherwise add a candidate per review).
export async function postCommitHook(root, { now = new Date() } = {}) {
  const files = (await git(root, ['show', '--name-only', '--pretty=format:', '-z', 'HEAD'])).split(/[\0\n]/).filter(Boolean);
  if (files.length > 0 && files.every((path) => path === '.aw' || path.startsWith('.aw/'))) return respond();
  const added = await appendImportCandidates(root, await importGitCandidates(root, { limit: 1, now }), { onBusy: 'spool' });
  if (!added.ok) return respond({ log: `commit import failed: ${added.diagnostics.map((item) => item.code).join(', ')}` });
  if (added.spooled > 0) return respond({ log: `spooled ${added.spooled} commit candidate(s): memory was busy`, level: 'info', trigger: true });
  return respond({ log: `imported ${added.appended} commit candidate(s)`, level: 'info', trigger: true });
}

// ---------------------------------------------------------------------------
// Dispatch

// Starts background auto-review when the policy enables it for this event.
// A failure to start is logged and never changes the hook result.
async function startAutoReview(root, event, { env, now, spawnImpl }) {
  try {
    const started = await triggerAutoReview(root, event, { env, ...(spawnImpl ? { spawnImpl } : {}) });
    if (started.triggered || started.quiet) await writeHookLog(root, event, 'info', started.reason, { now });
  } catch (error) {
    await writeHookLog(root, event, 'warn', `auto-review trigger failed: ${error.message}`, { now });
  }
}

// Starts the background freshness check after a commit when the policy
// enables it. A failure to start is logged and never changes the hook result.
async function startFreshness(root, event, { env, now, spawnImpl }) {
  try {
    const started = await triggerFreshness(root, event, { env, ...(spawnImpl ? { spawnImpl } : {}) });
    if (started.triggered) await writeHookLog(root, event, 'info', started.reason, { now });
  } catch (error) {
    await writeHookLog(root, event, 'warn', `freshness trigger failed: ${error.message}`, { now });
  }
}

// Starts a background upkeep catch-up run when the last one is overdue. A
// failure to start is logged and never changes the hook result.
async function startUpkeepCatchUp(root, event, { env, now, spawnImpl }) {
  try {
    const started = await triggerUpkeepCatchUp(root, { env, now, ...(spawnImpl ? { spawnImpl } : {}) });
    if (started.triggered) await writeHookLog(root, event, 'info', started.reason, { now });
  } catch (error) {
    await writeHookLog(root, event, 'warn', `upkeep catch-up trigger failed: ${error.message}`, { now });
  }
}

// True when AW_MEMORY_HOOKS_DISABLED is set to 1, true, or yes.
export function hooksDisabled(env = process.env) {
  return ['1', 'true', 'yes'].includes(String(env[HOOKS_DISABLED_ENV] ?? '').trim().toLowerCase());
}

// Parses hook stdin. Empty input is `{}`; anything else must be a JSON object.
export function parseHookInput(raw) {
  const text = String(raw ?? '').trim();
  if (text === '') return {};
  const value = JSON.parse(text);
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('hook input must be a JSON object');
  return value;
}

// An internal error must not cost the summariser its instructions.
async function failedPreCompactStdout(root, event) {
  if (event !== 'pre-compact' || !root) return '';
  try {
    return compactInstructions(await memoryCommand(root));
  } catch (error) {
    // The shim name could not be read either: log it and let compaction go on
    // without instructions (best effort, like the error log in runHook).
    await writeHookLog(root, event, 'error', `no summariser instructions: ${error.message}`).catch((logError) => {
      process.stderr.write(`aw-memory hook ${event}: could not log (${logError.message})\n`);
    });
    return '';
  }
}

// Runs one hook event. Never throws: any error is logged and becomes exit 0.
// Returns { exitCode, stdout, stderr }.
export async function runHook(event, rawInput, { root: rootOption, env = process.env, cwd = process.cwd(), now = new Date(), spawnImpl, codexUser = false } = {}) {
  let root = null;
  if (hooksDisabled(env)) return { exitCode: 0, stdout: '', stderr: '' };
  try {
    let input = {};
    let parseError = null;
    try {
      input = GIT_EVENTS.has(event) ? {} : parseHookInput(rawInput);
    } catch (error) {
      parseError = error;
    }
    // Resolve the root first so even a bad event or input can be logged.
    const target = await resolveHookTarget({ root: rootOption, input, env, cwd, event, codexUser });
    const memoryRoot = target.root ?? target.note?.root;
    if (codexUser && memoryRoot && !await safeCodexMemoryLayout(memoryRoot)) return respond();
    if (!target.root) {
      if (target.note) await writeHookLog(target.note.root, event, 'info', target.note.message, { now });
      if (target.note?.warning) await writeHookLog(target.note.root, event, 'warn', target.note.warning, { now });
      // A linked worktree that borrows another checkout's memory skips the
      // capture (it would file this checkout's evidence there). Claude still
      // gets its summariser instructions. Codex ignores plain stdout.
      if (!codexUser && event === 'pre-compact' && target.note?.root) return respond({ stdout: compactInstructions(await memoryCommand(target.note.root)) });
      return respond();
    }
    root = target.root;
    if (target.warning) await writeHookLog(root, event, 'warn', target.warning, { now });
    if (!HOOK_EVENTS.includes(event)) throw new Error(`unknown hook event: ${event}; expected one of ${HOOK_EVENTS.join(', ')}`);
    // Preserve Claude's compaction instructions even when its input is bad.
    if (parseError && event === 'pre-compact') await writeHookLog(root, event, 'warn', `invalid hook input: ${parseError.message}`, { now });
    else if (parseError) throw new Error(`invalid hook input: ${parseError.message}`);

    let response;
    // User hooks can run in untrusted projects. Coverage follows configured
    // document paths, so only trusted callers include it in the boot cards.
    const bootOptions = { preferShim: !codexUser, memoryNotice: codexUser, includeCoverage: !codexUser };
    if (event === 'session-start') {
      response = await sessionStartHook(root, input, bootOptions);
      response = await withSessionStartPair(root, input, response, { codexUser, now });
    } else if (event === 'subagent-start') response = await subagentStartHook(root, bootOptions);
    else if (event === 'user-prompt-submit') response = await userPromptSubmitHook(root, input, { pathRoot: target.pathRoot, now });
    else if (event === 'pre-tool-use') response = await preToolUseHook(root, input, { pathRoot: target.pathRoot, now, advisory: codexUser });
    else if (event === 'post-tool-use') {
      const nudge = codexUser && await codexRoutingNudge(root, input, { pathRoot: target.pathRoot, now, env });
      response = nudge ? respond({ stdout: hookJson('PostToolUse', nudge) }) : respond();
    } else if (event === 'stop' || event === 'session-end' || (codexUser && event === 'pre-compact')) {
      response = await sessionCaptureHook(root, input, event, {
        now, requestFollowUp: !codexUser, collectGitState: !codexUser, recover: !codexUser,
      });
    } else if (event === 'pre-compact') response = await preCompactHook(root, input, { now });
    else if (event === 'pre-commit') response = await preCommitHook(root, { gitRoot: target.pathRoot });
    else response = await postCommitHook(root, { now });

    if (response.log) await writeHookLog(root, event, response.level, response.log, { now });
    // A global Codex hook can see untrusted policy. Background operations
    // may execute a configured reviewer or contact an external endpoint.
    if (!codexUser) {
      if (response.trigger) await startAutoReview(root, event, { env, now, spawnImpl });
      if (response.trigger && event === 'post-commit') await startFreshness(root, event, { env, now, spawnImpl });
      if (event === 'session-start' && !target.shared) await startUpkeepCatchUp(root, event, { env, now, spawnImpl });
    }
    return { exitCode: response.exitCode, stdout: response.stdout, stderr: response.stderr };
  } catch (error) {
    const message = `${error.message}${error.stack ? ` | ${error.stack.split('\n').slice(1, 3).map((line) => line.trim()).join(' | ')}` : ''}`;
    try {
      await writeHookLog(root, event, 'error', message, { now });
    } catch {
      // Logging is best effort; the hook still fails open below.
    }
    return {
      exitCode: 0,
      stdout: codexUser ? '' : await failedPreCompactStdout(root, event),
      stderr: `aw-memory hook ${event}: ${error.message} (continuing; see .aw/memory/cache/${HOOK_LOG_FILENAME})\n`,
    };
  }
}

// Reads stdin with a size cap and a timeout, and never from a terminal, so a
// hook run by hand or by git cannot hang.
export async function readHookStdin(stream = process.stdin) {
  if (stream.isTTY) return '';
  return new Promise((resolvePromise) => {
    const chunks = [];
    let size = 0;
    const finish = () => {
      clearTimeout(timer);
      stream.removeAllListeners('data');
      stream.removeAllListeners('end');
      stream.removeAllListeners('error');
      stream.pause();
      if (typeof stream.unref === 'function') stream.unref();
      resolvePromise(Buffer.concat(chunks).toString('utf8'));
    };
    const timer = setTimeout(finish, HOOK_LIMITS.stdinTimeoutMs);
    stream.on('data', (chunk) => {
      size += chunk.length;
      if (size > HOOK_LIMITS.stdinBytes) {
        chunks.length = 0;
        chunks.push(Buffer.from('{"__oversized__":true'));
        finish();
        return;
      }
      chunks.push(chunk);
    });
    stream.on('end', finish);
    stream.on('error', finish);
  });
}

// CLI: `aw-memory hook <event> [--root <dir>]`. Argument problems fail open
// like everything else.
export async function runHookCli(argv) {
  // The recursion guard applies before stdin is even read.
  if (hooksDisabled()) return;
  const [event, ...rest] = argv;
  let root;
  let codexUser = false;
  for (let index = 0; index < rest.length; index += 1) {
    if (rest[index] === '--root' && rest[index + 1]) root = rest[++index];
    else if (rest[index] === '--codex-user') codexUser = true;
  }
  const raw = GIT_EVENTS.has(event) ? '' : await readHookStdin();
  const result = await runHook(event, raw, { root, codexUser });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exitCode = result.exitCode;
}
