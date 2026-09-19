// Harness hook runtime: `aw-memory hook <event>`.
//
// One entrypoint for Claude Code and Codex lifecycle hooks and for the git
// hooks that `aw-memory hooks install` writes. It reads the harness JSON on
// stdin (git events read nothing), runs the matching memory operation, and
// answers with the exit code and output the harness expects:
//
// - session-start: prints budgeted boot context as `additionalContext`
//   (re-injected after `compact` and `clear`, so memory survives summaries).
// - pre-tool-use: guards Bash commands and Edit/Write/MultiEdit/NotebookEdit
//   (and Codex apply_patch) paths. block and needs_human exit 2 with the cited
//   reason on stderr; warn and needs_review allow the call and pass the cited
//   reason to the model as `additionalContext`. Nothing is ever auto-approved.
// - stop and session-end: run close-session in non-strict mode over the
//   transcript, adding candidates only. Skipped when the transcript has not
//   changed since the last capture for that session. Always exit 0, because a
//   Stop hook that exits 2 would force the agent to keep going. Once per
//   session, a Stop may instead answer {"decision": "block", "reason": ...} to
//   ask the agent to review a few low-risk candidates no AI reviewer could
//   confirm (in-session-review.mjs); never while `stop_hook_active` is set.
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
// Fail-open: an internal error, bad input, or an unscaffolded project never
// breaks the harness. Errors are logged to `.aw/memory/cache/hook.log` (when
// the project has memory) and the hook exits 0. Only a guard block exits 2.
import { execFile as execFileCallback } from 'node:child_process';
import { appendFile, mkdir, readFile, rename, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { memoryPaths } from './store.mjs';
import { appendImportCandidates, bootMemory, closeSession, GUARD_LIMITS, guardAction } from './operations.mjs';
import { GUARD_EXIT_CODES, outcomeSeverity } from './guard.mjs';
import { importGitCandidates } from './importers/git.mjs';
import { parseTranscript, patchPaths, readTranscriptTail, sessionCloseInputFromTranscript } from './transcript.mjs';
import { HOOK_STATE_FILENAME, HOOK_STATE_SESSIONS, readHookState, transcriptLabel, writeHookState } from './hook-state.mjs';
import { triggerAutoReview } from './auto-review.mjs';
import { staleNote, triggerFreshness } from './freshness.mjs';
import { loadPolicy } from './policy.mjs';
import { normalizeFreshnessConfig } from './freshness-config.mjs';
import { triggerUpkeepCatchUp, upkeepReviewNote } from './upkeep.mjs';
import { planInSessionReview } from './in-session-review.mjs';
import { HOOKS_DISABLED_ENV } from './ai-cli.mjs';

const execFile = promisify(execFileCallback);

export const HOOK_EVENTS = Object.freeze(['session-start', 'pre-tool-use', 'stop', 'session-end', 'pre-commit', 'post-commit']);
const GIT_EVENTS = new Set(['pre-commit', 'post-commit']);

// Exit code that blocks a tool call (Claude Code, Codex) or a commit (git).
export const HOOK_BLOCK_EXIT_CODE = 2;

export const HOOK_LIMITS = Object.freeze({
  bootBudget: 3000,
  contextChars: 6000,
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

async function isDirectory(path) {
  try {
    return (await stat(path)).isDirectory();
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
    throw error;
  }
}

// The project root is `--root`, else `CLAUDE_PROJECT_DIR`, else the nearest
// ancestor of the hook's `cwd` (or the process cwd) that has `.aw/memory/`.
// Returns null when no memory exists, so the hook becomes a no-op.
export async function resolveHookRoot({ root, input, env = process.env, cwd = process.cwd() } = {}) {
  const starts = [];
  if (root) starts.push(resolve(root));
  else {
    if (env.CLAUDE_PROJECT_DIR) starts.push(resolve(env.CLAUDE_PROJECT_DIR));
    if (typeof input?.cwd === 'string' && isAbsolute(input.cwd)) starts.push(input.cwd);
    starts.push(resolve(cwd));
  }
  for (const start of starts) {
    let current = start;
    for (;;) {
      if (await isDirectory(join(current, '.aw', 'memory'))) return current;
      if (root) break;
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
  return null;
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

function hookJson(eventName, additionalContext) {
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

export async function sessionStartHook(root, input) {
  const boot = await bootMemory(root, { budget: HOOK_LIMITS.bootBudget });
  if (!boot.ok) return respond({ log: `boot failed: ${boot.diagnostics.map((item) => item.code).join(', ')}` });

  const source = typeof input?.source === 'string' ? input.source : 'startup';
  const pending = await countLines(memoryPaths(root).inbox);
  const lines = [
    SESSION_START_HEADERS[source] ?? 'Project memory for this session.',
    '',
    boot.text.trimEnd(),
    '',
    'Hooks: the aw-memory guard checks Bash commands and file edits before they run, and session close',
    'captures review candidates when the session stops. Before writing a new script, run',
    '`aw-memory tool find "<intent>"`; for task-specific memory, run `aw-memory boot --task "<task>"`.',
  ];
  if (pending > 0) lines.push(`${pending} candidate(s) wait for review: \`aw-memory review list\`.`);
  const stale = await freshnessNoteEnabled(root) ? staleNote(boot.possibly_stale) : null;
  if (stale) lines.push(stale);
  const review = await upkeepReviewNote(root);
  if (review) lines.push(`${review}.`);
  return respond({ stdout: hookJson('SessionStart', clip(`${lines.join('\n')}\n`, HOOK_LIMITS.contextChars)) });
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

function guardReason(result, lead) {
  return clip(`${lead}\n\n${result.text}`, HOOK_LIMITS.reasonChars);
}

export async function preToolUseHook(root, input) {
  const action = guardInputForTool(input);
  if (!action) return respond();

  // The semantic step only reads cached record vectors and stays inside
  // semantic.guard_budget_ms, or it is skipped (semantic.mjs).
  const result = await guardAction(root, action, { semantic: 'cache-only' });
  if (!result.ok) return respond({ log: `guard failed: ${result.diagnostics.map((item) => item.code).join(', ')}` });

  if (GUARD_EXIT_CODES[result.outcome] === HOOK_BLOCK_EXIT_CODE) {
    return respond({
      exitCode: HOOK_BLOCK_EXIT_CODE,
      stderr: guardReason(result, `aw-memory guard stopped this ${input.tool_name} call (${result.outcome}). Read the cited records; ask the user before retrying or working around it.`),
    });
  }
  if (result.outcome === 'warn' || result.outcome === 'needs_review') {
    const lead = result.outcome === 'warn'
      ? 'aw-memory guard warning: read the cited records before relying on this action.'
      : 'aw-memory guard: this action depends on an open question or a review-level rule. Resolve it or tell the user before going further.';
    return respond({ stdout: hookJson('PreToolUse', guardReason(result, lead)) });
  }
  return respond();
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

export async function sessionCaptureHook(root, input, event, { now = new Date() } = {}) {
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
  // nothing (the in-session review check still runs).
  const key = sessionKey(input, transcriptPath);
  const state = await readHookState(root);
  const previous = state.sessions[key];
  if (previous && previous.size === info.size && previous.mtime_ms === info.mtimeMs) {
    return event === 'stop' ? withInSessionReview(root, input, state, key, respond(), { now }) : respond();
  }

  const parsed = parseTranscript(await readTranscriptTail(transcriptPath, info.size), { root });
  const closeInput = sessionCloseInputFromTranscript(parsed);
  let captured = 0;
  let already = 0;
  let spooled = 0;
  if (closeInput.summary) {
    const result = await closeSession(root, closeInput, {
      createdBy: 'agent',
      summaryRef: transcriptRef(key),
      tags: [AUTO_CAPTURE_TAG],
      now,
      // Suggestions are for a reader; the hook skips them to stay fast.
      semantic: false,
      // A busy memory lock spools the candidates instead of blocking.
      onBusy: 'spool',
    });
    if (!result.ok) return respond({ log: `close-session failed: ${result.diagnostics.map((item) => item.code).join(', ')}` });
    captured = result.candidates.length;
    already = result.already_recorded.length;
    spooled = result.spooled ?? 0;
  }

  state.sessions[key] = {
    ...(previous?.in_session_review_at ? { in_session_review_at: previous.in_session_review_at } : {}),
    size: info.size,
    mtime_ms: info.mtimeMs,
    captured_at: now.toISOString(),
    event,
    transcript_path: transcriptPath,
  };
  const saved = await writeHookState(root, state, { entries: [key] });
  const response = respond({
    log: `captured ${captured} candidate(s)${spooled > 0 ? ` (spooled ${spooled}: memory was busy)` : ''}, ${already} already recorded (${parsed.format} transcript: ${parsed.commands.length} command(s), ${parsed.files.length} edited file(s), ${parsed.failures.length} lasting failure(s))${saved ? '' : '; hook state busy, not saved'}`,
    level: 'info',
    trigger: true,
  });
  return event === 'stop' ? withInSessionReview(root, input, state, key, response, { now }) : response;
}

// Adds the once-per-session review request to a Stop response when there is
// something only an AI reviewer could have confirmed. The request is recorded
// first; when the hook state cannot be saved, nothing is asked, so a busy
// cache can never make the agent loop.
async function withInSessionReview(root, input, state, key, response, { now }) {
  const plan = await planInSessionReview(root, input, state.sessions[key]);
  if (!plan.ask) return response;
  const entry = { ...(state.sessions[key] ?? { captured_at: now.toISOString(), event: 'stop' }), in_session_review_at: now.toISOString() };
  const saved = await writeHookState(root, { ...state, sessions: { ...state.sessions, [key]: entry } }, { entries: [key] });
  if (!saved) return response;
  const note = `asked the agent to review ${plan.ids.length} low-risk candidate(s): ${plan.ids.join(', ')}`;
  return {
    ...response,
    stdout: `${JSON.stringify({ decision: 'block', reason: plan.reason })}\n`,
    log: response.log ? `${response.log}; ${note}` : note,
    level: 'info',
  };
}

// ---------------------------------------------------------------------------
// git hooks

async function git(root, args) {
  const { stdout } = await execFile('git', ['-c', 'core.quotePath=false', ...args], { cwd: root, maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}

export async function preCommitHook(root) {
  const staged = (await git(root, ['diff', '--cached', '--name-only', '-z'])).split('\0').filter(Boolean);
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
    if (started.triggered) await writeHookLog(root, event, 'info', started.reason, { now });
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

// Runs one hook event. Never throws: any error is logged and becomes exit 0.
// Returns { exitCode, stdout, stderr }.
export async function runHook(event, rawInput, { root: rootOption, env = process.env, cwd = process.cwd(), now = new Date(), spawnImpl } = {}) {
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
    root = await resolveHookRoot({ root: rootOption, input, env, cwd });
    if (!root) return respond();
    if (!HOOK_EVENTS.includes(event)) throw new Error(`unknown hook event: ${event}; expected one of ${HOOK_EVENTS.join(', ')}`);
    if (parseError) throw new Error(`invalid hook input: ${parseError.message}`);

    let response;
    if (event === 'session-start') response = await sessionStartHook(root, input);
    else if (event === 'pre-tool-use') response = await preToolUseHook(root, input);
    else if (event === 'stop' || event === 'session-end') response = await sessionCaptureHook(root, input, event, { now });
    else if (event === 'pre-commit') response = await preCommitHook(root);
    else response = await postCommitHook(root, { now });

    if (response.log) await writeHookLog(root, event, response.level, response.log, { now });
    if (response.trigger) await startAutoReview(root, event, { env, now, spawnImpl });
    if (response.trigger && event === 'post-commit') await startFreshness(root, event, { env, now, spawnImpl });
    if (event === 'session-start') await startUpkeepCatchUp(root, event, { env, now, spawnImpl });
    return { exitCode: response.exitCode, stdout: response.stdout, stderr: response.stderr };
  } catch (error) {
    const message = `${error.message}${error.stack ? ` | ${error.stack.split('\n').slice(1, 3).map((line) => line.trim()).join(' | ')}` : ''}`;
    try {
      await writeHookLog(root, event, 'error', message, { now });
    } catch {
      // Logging is best effort; the hook still fails open below.
    }
    return { exitCode: 0, stdout: '', stderr: `aw-memory hook ${event}: ${error.message} (continuing; see .aw/memory/cache/${HOOK_LOG_FILENAME})\n` };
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
  for (let index = 0; index < rest.length; index += 1) {
    if (rest[index] === '--root' && rest[index + 1]) root = rest[++index];
  }
  const raw = GIT_EVENTS.has(event) ? '' : await readHookStdin();
  const result = await runHook(event, raw, { root });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exitCode = result.exitCode;
}
