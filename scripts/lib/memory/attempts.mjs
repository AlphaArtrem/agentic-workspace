// Attempt ledger: one record per idea tested in a line of work (a "thread",
// such as `speed`), with its verdict. Long trial-and-error sessions lose what
// they already ruled out when the harness compacts the conversation, because
// a summary of a summary keeps code changes and drops negative results. These
// records keep it outside the conversation: the session-start hook renders
// them as a card rebuilt from the ledger after every compaction or clear, so
// the list is the same after the sixth compaction as after the first.
//
// Records are `experiment` type, accepted at once like stage and handoff
// (an observation the agent just made, not a policy to review), and
// latest-wins per thread and idea: re-recording an idea (running ->
// disproved) supersedes its previous record. Evidence is the CLI call only,
// so freshness and reconcile never retire an attempt because an external
// results folder moved; the reference the caller gives is kept in the text.
import { MEMORY_SCHEMA_VERSION } from './schema.mjs';
import { redactSecrets } from './redaction.mjs';
import { stableMemoryId } from './importers/common.mjs';
import { memoryPaths } from './store.mjs';
import { gitShortSha, isCurrent, isoSecond, readLedger, writeLatestWins } from './latest-wins.mjs';

// Card order: what is in flight, then what must not be re-tested.
export const ATTEMPT_VERDICTS = Object.freeze(['running', 'disproved', 'confirmed', 'inconclusive']);
const VERDICT_HEADINGS = Object.freeze({
  running: 'Running',
  disproved: 'Ruled out (do not re-test without a new reason)',
  confirmed: 'Confirmed',
  inconclusive: 'Inconclusive',
});

export const THREAD_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const IDEA_MAX_CHARS = 200;
export const RESULT_MAX_CHARS = 500;
export const REF_MAX_CHARS = 300;
// The card is injected at every session start next to the boot card; this
// keeps both together under the harness's 10,000-character context limit.
export const ATTEMPT_CARD_CHARS = 3000;
// Threads with no attempt in this many days leave the card (still searchable).
export const ATTEMPT_CARD_DAYS = 30;
const LINE_CHARS = 240;

const SUBJECT_PATTERN = /^attempt ([a-z0-9][a-z0-9-]*): ([\s\S]+)$/;

function oneLine(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

function clipLine(text, limit) {
  return text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
}

function checkLength(name, value, limit) {
  if (value.length > limit) throw new Error(`attempt ${name} is ${value.length} characters; the limit is ${limit}`);
  return value;
}

// The identity of an idea within a thread: case, spacing and trailing
// punctuation do not make a new idea.
export function ideaKey(idea) {
  return oneLine(idea).toLowerCase().replace(/[.!?;:,]+$/, '');
}

// Validates and normalises the CLI input. Throws an Error naming the problem.
export function checkAttemptInput({ thread, idea, verdict, result, ref } = {}) {
  const cleanThread = oneLine(thread).toLowerCase();
  if (cleanThread === '') throw new Error('attempt requires --thread <name>, the line of work it belongs to (for example speed)');
  if (!THREAD_PATTERN.test(cleanThread)) throw new Error(`attempt thread "${cleanThread}" must be lowercase letters, digits and hyphens, up to 40 characters`);
  const cleanIdea = checkLength('idea', oneLine(idea), IDEA_MAX_CHARS);
  if (cleanIdea === '') throw new Error('attempt requires the idea tested, as the first argument');
  const cleanVerdict = oneLine(verdict).toLowerCase();
  if (!ATTEMPT_VERDICTS.includes(cleanVerdict)) throw new Error(`attempt requires --verdict ${ATTEMPT_VERDICTS.join('|')}`);
  return {
    thread: cleanThread,
    idea: redactSecrets(cleanIdea),
    verdict: cleanVerdict,
    result: redactSecrets(checkLength('result', oneLine(result), RESULT_MAX_CHARS)),
    ref: redactSecrets(checkLength('ref', oneLine(ref), REF_MAX_CHARS)),
  };
}

function statementOf({ idea, verdict, result, ref }) {
  let text = `${verdict.toUpperCase()}: ${idea}`;
  if (result) text += ` — ${result}`;
  if (ref) text += ` [ref: ${ref}]`;
  return text;
}

// { thread, idea } of an attempt record, or null for any other record.
function parseSubject(record) {
  if (record.type !== 'experiment' || !(record.tags ?? []).includes('attempt')) return null;
  const match = SUBJECT_PATTERN.exec(String(record.subject ?? ''));
  return match ? { thread: match[1], idea: match[2] } : null;
}

function verdictOf(record) {
  return ATTEMPT_VERDICTS.find((verdict) => (record.tags ?? []).includes(verdict)) ?? 'inconclusive';
}

function summarize(record) {
  const parsed = parseSubject(record);
  return {
    id: record.id,
    thread: parsed.thread,
    idea: parsed.idea,
    verdict: verdictOf(record),
    text: record.statement,
    created_at: record.created_at,
  };
}

function buildRecord(input, { now, sha, previous }) {
  const at = isoSecond(now);
  return {
    schema_version: MEMORY_SCHEMA_VERSION,
    id: stableMemoryId('attempt', [input.thread, ideaKey(input.idea), input.verdict, at, previous?.id ?? '']),
    type: 'experiment',
    scope: 'project',
    subject: `attempt ${input.thread}: ${input.idea}`,
    statement: statementOf(input),
    status: 'accepted',
    valid_from: at,
    valid_until: null,
    supersedes: previous ? [previous.id] : [],
    superseded_by: [],
    evidence: [{ kind: 'conversation', ref: `cli: aw-memory attempt${sha ? ` @ ${sha}` : ''}`, observed_at: at }],
    confidence: 'high',
    review: { state: 'reviewed', reviewed_by: 'auto', reviewed_at: at },
    tags: ['attempt', input.verdict],
    created_by: 'agent',
    created_at: at,
  };
}

function sameIdea(record, thread, key) {
  const parsed = parseSubject(record);
  return parsed !== null && isCurrent(record) && parsed.thread === thread && ideaKey(parsed.idea) === key;
}

// Records one attempt. Returns { ok, changed, attempt, superseded } or
// { ok: false, diagnostics }. Re-recording the same text is a no-op.
export async function writeAttempt(root, rawInput, { now = new Date() } = {}) {
  const input = checkAttemptInput(rawInput);
  const key = ideaKey(input.idea);
  const sha = await gitShortSha(root);
  const result = await writeLatestWins(root, {
    purpose: 'attempt write',
    journal: 'attempt',
    findCurrent: (records) => records.findLast((record) => sameIdea(record, input.thread, key)) ?? null,
    // Only a new verdict, result or ref is a change; respelling the idea is not.
    isUnchanged: (current) => current.statement === statementOf({ ...input, idea: parseSubject(current).idea }),
    build: (previous) => buildRecord(input, { now, sha, previous }),
  });
  if (!result.ok) return result;
  if (!result.changed) return { ok: true, changed: false, attempt: summarize(result.current), superseded: null };
  return { ok: true, changed: true, attempt: summarize(result.record), superseded: result.superseded };
}

// Current attempts from parsed ledger records, newest first. `thread` limits
// to one thread; `sinceDays` keeps only threads whose latest attempt is that
// recent (relative to `now`).
export function selectAttempts(records, { thread = null, sinceDays = null, now = new Date() } = {}) {
  const current = records.filter((record) => isCurrent(record) && parseSubject(record) !== null).map(summarize);
  const latestByThread = new Map();
  for (const attempt of current) {
    const seen = latestByThread.get(attempt.thread);
    if (!seen || String(attempt.created_at) > seen) latestByThread.set(attempt.thread, String(attempt.created_at));
  }
  const cutoff = sinceDays === null ? null : isoSecond(new Date(now.getTime() - sinceDays * 86400000));
  return current
    .filter((attempt) => (thread === null || attempt.thread === thread) && (cutoff === null || latestByThread.get(attempt.thread) >= cutoff))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

export async function listAttempts(root, options = {}) {
  const { records, diagnostics } = await readLedger(memoryPaths(root).events);
  if (diagnostics.length > 0) return { ok: false, diagnostics };
  return { ok: true, attempts: selectAttempts(records, options) };
}

function attemptLine(attempt) {
  // The verdict is the group heading, so the line drops the statement's prefix.
  const body = attempt.text.replace(/^[A-Z]+: /, '');
  return clipLine(`- ${String(attempt.created_at).slice(5, 10)} ${body}`, LINE_CHARS);
}

function threadBlock(thread, attempts, shown, cli) {
  const lines = [`Thread \`${thread}\` (${attempts.length} attempt${attempts.length === 1 ? '' : 's'}):`];
  for (const verdict of ATTEMPT_VERDICTS) {
    const group = attempts.filter((attempt) => attempt.verdict === verdict);
    const visible = group.filter((attempt) => shown.has(attempt.id));
    if (visible.length === 0) continue;
    lines.push(`${VERDICT_HEADINGS[verdict]}:`, ...visible.map(attemptLine));
  }
  const hidden = attempts.length - attempts.filter((attempt) => shown.has(attempt.id)).length;
  if (hidden > 0) lines.push(`+${hidden} more: \`${cli} attempt --thread ${thread}\``);
  return lines;
}

// The attempts card: every recent thread grouped by verdict, rebuilt from the
// records. Pure and deterministic. Over `maxChars`, it keeps running and
// ruled-out attempts first and drops the oldest confirmed and inconclusive
// ones, then the oldest ruled-out ones, naming how many it left out.
// Returns '' when there are no attempts.
export function buildAttemptsCard(attempts, { cli = 'aw-memory', maxChars = ATTEMPT_CARD_CHARS, header = true } = {}) {
  if (attempts.length === 0) return '';
  const threads = [...new Set(attempts.map((attempt) => attempt.thread))];
  const rank = (attempt) => ATTEMPT_VERDICTS.indexOf(attempt.verdict);
  // Priority order: verdict, then newest first (attempts arrive newest first).
  const priority = [...attempts].sort((a, b) => rank(a) - rank(b));
  const render = (count) => {
    const shown = new Set(priority.slice(0, count).map((attempt) => attempt.id));
    const out = [];
    if (header) {
      out.push(
        'Attempts recorded in memory (rebuilt from records, not from a summary; trust this over any recollection):',
      );
    }
    for (const thread of threads) out.push(...threadBlock(thread, attempts.filter((attempt) => attempt.thread === thread), shown, cli));
    out.push(`Record each test the same turn: \`${cli} attempt "<idea>" --thread <name> --verdict ${ATTEMPT_VERDICTS.join('|')} --result "<numbers>"\`.`);
    return `${out.join('\n')}\n`;
  };
  let count = priority.length;
  let text = render(count);
  while (text.length > maxChars && count > 0) {
    count -= 1;
    text = render(count);
  }
  return text;
}

// One line that teaches the command when no thread is active, so agents
// start recording before the first attempt exists. It sits outside the
// session card's cap, so it never displaces a trap or decision there.
export function attemptsHint(cli = 'aw-memory') {
  return `Trial and error: record each idea you test the same turn with \`${cli} attempt "<idea>" --thread <name> --verdict ${ATTEMPT_VERDICTS.join('|')}\`; recorded attempts are shown again after every compaction.\n`;
}

// The text for the session-start hook: the card of threads active in the last
// ATTEMPT_CARD_DAYS days, or the one-line hint when there are none.
export async function sessionAttemptsCard(root, { cli = 'aw-memory', now = new Date() } = {}) {
  const listed = await listAttempts(root, { sinceDays: ATTEMPT_CARD_DAYS, now });
  if (!listed.ok) throw new Error(`attempts unreadable: ${listed.diagnostics.map((item) => item.code).join(', ')}`);
  return listed.attempts.length > 0 ? buildAttemptsCard(listed.attempts, { cli }) : attemptsHint(cli);
}
