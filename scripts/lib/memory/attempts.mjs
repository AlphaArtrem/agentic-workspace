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
//
// Attempts are agent-recorded and unreviewed, so they carry `medium`
// confidence and the card says so. A verdict that rules something out needs
// the number behind it (--result), a re-record keeps the earlier result and
// ref, and a changed verdict leaves its earlier verdict in the statement.
import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { MEMORY_SCHEMA_VERSION } from './schema.mjs';
import { redactSecrets } from './redaction.mjs';
import { stableMemoryId } from './importers/common.mjs';
import { memoryPaths } from './store.mjs';
import { loadValidatedLedger } from './operations.mjs';
import { gitShortSha, isCurrent, isoSecond, writeLatestWins } from './latest-wins.mjs';

export const ATTEMPT_VERDICTS = Object.freeze(['running', 'disproved', 'confirmed', 'inconclusive']);
// Verdicts that claim a finding; without a number behind them they are rumour.
const EVIDENCE_VERDICTS = new Set(['disproved', 'confirmed', 'inconclusive']);

export const THREAD_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const IDEA_MAX_CHARS = 200;
export const RESULT_MAX_CHARS = 500;
export const REF_MAX_CHARS = 300;
// The card is injected at every session start next to the boot card
// (BOOT_CARD_CHARS, 1800); both plus headers stay under the harness's
// 10,000-character hook limit (a test pins the sum).
export const ATTEMPT_CARD_CHARS = 6500;
// Threads with no attempt in this many days leave the card (still searchable).
export const ATTEMPT_CARD_DAYS = 30;
// A `running` attempt with no update for this long is probably abandoned.
export const RUNNING_STALE_HOURS = 12;
export const SUBAGENT_CARD_CHARS = 700;
// Widths a card line may be clipped to, widest first. The card uses the widest
// one at which every active attempt fits, and only drops attempts when even the
// narrowest cannot hold them all: a clipped line still shows the idea and its
// first numbers, a dropped one shows nothing.
export const LINE_WIDTHS = Object.freeze([400, 240, 170, 130]);
const FRESH_RUNNING_MAX = 5;
const SUMMARY_LINES_MAX = 5;
const HISTORY_ENTRIES = 3;
const HISTORY_RESULT_CHARS = 120;
const SIMILARITY = 0.6;
const WARNING_MAX = 3;
const THREAD_LIST_MAX = 8;
// Doc-imported records an attempt may repeat. An idea of fewer words matches too much.
const KNOWN_TYPES = new Set(['result', 'experiment', 'failure']);
const KNOWN_MIN_WORDS = 3;
// Fewer words than this share too much with any idea to call two of them similar.
const SIMILAR_MIN_WORDS = 3;

const SUBJECT_PATTERN = /^attempt ([a-z0-9][a-z0-9-]*): ([\s\S]+)$/;
const IDENTITY_TAG = /^idea-[0-9a-f]{12}$/;
// The earlier-verdict entries at the end of a statement, and each entry.
const EARLIER_TAIL = /((?: \(earlier: [^()]*\))*)( \(\+(\d+) older\))?$/;
const EARLIER_ENTRY = / \(earlier: ([^()]*)\)/g;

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

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

// The identity of an idea within a thread: case, spacing and trailing
// punctuation do not make a new idea.
export function ideaKey(idea) {
  return oneLine(idea).toLowerCase().replace(/[.!?;:,]+$/, '');
}

// The identity tag: a hash of the idea as it is stored (redacted), never of
// the raw text, so a hash in a git-tracked ledger cannot be used to guess a
// secret. Two wallet addresses stay two ideas because their fingerprints differ.
export function ideaTag(displayIdea) {
  return `idea-${sha256(ideaKey(displayIdea)).slice(0, 12)}`;
}

// A segment that redactSecrets' opaque-token rule masks in segmented mode: 24+
// letters or digits that mix both (addresses, keys, signatures). Identifiers
// joined by `- _ . /` (model names, result file names) are judged per segment.
const OPAQUE_RUN = /[A-Za-z0-9]{24,}/g;
const isOpaqueRun = (run) => /[A-Za-z]/.test(run) && /\d/.test(run);
// A git SHA in --ref: 7-40 lowercase hex characters.
const isGitSha = (run) => /^[0-9a-f]{7,40}$/.test(run);

function redactToken(token, options) {
  if (redactSecrets(token, options) === token) return token;
  const opaque = (run) => isOpaqueRun(run) && !(options.keepHex && isGitSha(run));
  // If a pattern (password=, api_key=, URL credentials, ...) still fires once
  // the opaque runs are set aside, the token may hold a guessable secret: no
  // fingerprint, because a hash of it could be dictionary-recovered from a
  // git-tracked ledger.
  const rest = token.replace(OPAQUE_RUN, (run) => (opaque(run) ? 'X' : run));
  if (redactSecrets(rest, options) !== rest) return '[redacted]';
  // A 24+ character opaque run has too much entropy to guess, so its short
  // fingerprint only tells two such values apart.
  return token.replace(OPAQUE_RUN, (run) => (opaque(run) ? `[redacted:${sha256(run).slice(0, 6)}]` : run));
}

// Redacted text that keeps distinct opaque tokens (two wallet addresses)
// distinguishable as `[redacted:<6 hex>]`; every other secret, including one
// that spans tokens (`password: value`), becomes plain `[redacted]`.
// `ref` keeps git SHAs readable.
export function redactForDisplay(text, { ref = false } = {}) {
  const options = { segmented: true, keepHex: ref };
  const marked = text
    .split(/(\s+)/)
    .map((part) => (part === '' || /^\s+$/.test(part) ? part : redactToken(part, options)))
    .join('');
  return redactSecrets(marked, options);
}

// The statement's own separators must not appear inside the text they delimit,
// or parseStatement could not read the statement back.
function neutralize(text) {
  return text.replace(/\[ref:/g, '[ref;').replace(/\(earlier:/g, '(earlier;').replace(/\(\+(\d+) older\)/g, '(+$1 older;)');
}

// Validates and normalises the CLI input. Throws an Error naming the problem.
// `identity` is the idea's tag (of the redacted idea).
export function checkAttemptInput({ thread, idea, verdict, result, ref } = {}) {
  const cleanThread = oneLine(thread).toLowerCase();
  if (cleanThread === '') throw new Error('attempt requires --thread <name>, the line of work it belongs to (for example speed)');
  if (!THREAD_PATTERN.test(cleanThread)) throw new Error(`attempt thread "${cleanThread}" must be lowercase letters, digits and hyphens, up to 40 characters`);
  const cleanIdea = checkLength('idea', oneLine(idea), IDEA_MAX_CHARS);
  if (cleanIdea === '') throw new Error('attempt requires the idea tested, as the first argument');
  const cleanVerdict = oneLine(verdict).toLowerCase();
  if (!ATTEMPT_VERDICTS.includes(cleanVerdict)) throw new Error(`attempt requires --verdict ${ATTEMPT_VERDICTS.join('|')}`);
  const display = (text, options) => neutralize(redactForDisplay(text, options));
  const storedIdea = display(cleanIdea);
  return {
    thread: cleanThread,
    identity: ideaTag(storedIdea),
    idea: storedIdea,
    verdict: cleanVerdict,
    result: display(checkLength('result', oneLine(result), RESULT_MAX_CHARS)),
    ref: display(checkLength('ref', oneLine(ref), REF_MAX_CHARS), { ref: true }),
  };
}

// `VERDICT: idea — result [ref: ref] (earlier: ...) (earlier: ...) (+N older)`.
export function statementOf({ idea, verdict, result = '', ref = '', earlier = [], older = 0 }) {
  let text = `${verdict.toUpperCase()}: ${idea}`;
  if (result) text += ` — ${neutralize(result)}`;
  if (ref) text += ` [ref: ${neutralize(ref)}]`;
  for (const entry of earlier) text += ` (earlier: ${entry})`;
  if (older > 0) text += ` (+${older} older)`;
  return text;
}

// The inverse of statementOf, given the idea (the subject holds it, and an
// idea may itself contain " — "): { result, ref, earlier, older }. Anything it cannot
// read comes back empty, so a hand-edited statement loses its extras, not the record.
export function parseStatement(statement, idea) {
  let body = String(statement ?? '');
  const tail = EARLIER_TAIL.exec(body);
  const earlier = [...tail[1].matchAll(EARLIER_ENTRY)].map((match) => match[1]);
  const older = Number(tail[3] ?? 0);
  body = body.slice(0, tail.index).replace(/^[A-Z]+: /, '');
  if (!body.startsWith(idea)) return { result: '', ref: '', earlier, older };
  body = body.slice(idea.length);
  let ref = '';
  const refAt = body.lastIndexOf(' [ref: ');
  if (refAt >= 0 && body.endsWith(']')) {
    ref = body.slice(refAt + ' [ref: '.length, -1);
    body = body.slice(0, refAt);
  }
  return { result: body.startsWith(' — ') ? body.slice(3) : '', ref, earlier, older };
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

// What a previous record contributes to its replacement.
function previousFields(record) {
  const { idea } = parseSubject(record);
  return { idea, verdict: verdictOf(record), date: String(record.created_at).slice(0, 10), ...parseStatement(record.statement, idea) };
}

function earlierEntry(previous) {
  const result = previous.result ? ` — ${clipLine(previous.result.replace(/\(/g, '[').replace(/\)/g, ']'), HISTORY_RESULT_CHARS)}` : '';
  return `${previous.verdict.toUpperCase()} ${previous.date}${result}`;
}

// The fields of the next statement. With the same verdict an omitted result
// or ref keeps the previous one. A changed verdict never inherits the
// previous result (it is the evidence for the old verdict; ref may carry), so
// a finding always has its own. Whenever the verdict or the result changes,
// the previous one is pushed into the history (newest first, three kept, the
// rest counted). Throws when a finding would have no result.
function nextFields(input, previous, idea) {
  const before = previous ? previousFields(previous) : null;
  const verdictChanged = before !== null && before.verdict !== input.verdict;
  const result = input.result || (verdictChanged ? '' : before?.result ?? '');
  const ref = input.ref || before?.ref || '';
  if (EVIDENCE_VERDICTS.has(input.verdict) && result === '') {
    throw new Error(`attempt ${input.verdict} requires --result <what was measured or observed>; without it the verdict is not evidence${verdictChanged ? ' (the previous result belongs to the previous verdict)' : ''}`);
  }
  let earlier = before?.earlier ?? [];
  let older = before?.older ?? 0;
  if (before && (verdictChanged || result !== before.result)) {
    const pushed = [earlierEntry(before), ...earlier];
    older += Math.max(0, pushed.length - HISTORY_ENTRIES);
    earlier = pushed.slice(0, HISTORY_ENTRIES);
  }
  return { idea, verdict: input.verdict, result, ref, earlier, older };
}

function buildRecord(input, fields, { now, sha, previous }) {
  const at = isoSecond(now);
  return {
    schema_version: MEMORY_SCHEMA_VERSION,
    id: stableMemoryId('attempt', [input.thread, input.identity, input.verdict, at, previous?.id ?? '']),
    type: 'experiment',
    scope: 'project',
    subject: `attempt ${input.thread}: ${input.idea}`,
    statement: statementOf(fields),
    status: 'accepted',
    valid_from: at,
    valid_until: null,
    supersedes: previous ? [previous.id] : [],
    superseded_by: [],
    evidence: [{ kind: 'conversation', ref: `cli: aw-memory attempt${sha ? ` @ ${sha}` : ''}`, observed_at: at }],
    // Written by an agent and never reviewed: medium, and the tag says so.
    confidence: 'medium',
    review: { state: 'reviewed', reviewed_by: 'auto', reviewed_at: at },
    tags: ['attempt', input.verdict, 'agent-recorded', input.identity],
    created_by: 'agent',
    created_at: at,
  };
}

// Records without an identity tag (written before it existed) match by the old key.
function sameIdea(record, thread, identity, legacyKey) {
  const parsed = parseSubject(record);
  if (parsed === null || !isCurrent(record) || parsed.thread !== thread) return false;
  const tag = (record.tags ?? []).find((item) => IDENTITY_TAG.test(item));
  return tag ? tag === identity : ideaKey(parsed.idea) === legacyKey;
}

function words(text) {
  return new Set(String(text).toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 2));
}

function overlap(a, b) {
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return shared;
}

function jaccard(a, b) {
  const shared = overlap(a, b);
  return shared === 0 ? 0 : shared / (a.size + b.size - shared);
}

// One pass over the ledger: the current record of this idea, and the write-time
// warnings. Warnings never block; they point at what an agent may have missed.
function scanLedger(records, input, legacyKey) {
  const ideaWords = words(input.idea);
  let current = null;
  const threads = new Set();
  const similar = [];
  const known = [];
  for (const record of records) {
    if (!isCurrent(record)) continue;
    const parsed = parseSubject(record);
    if (parsed) {
      threads.add(parsed.thread);
      if (sameIdea(record, input.thread, input.identity, legacyKey)) current = record;
      else if (ideaWords.size >= SIMILAR_MIN_WORDS) {
        const other = words(parsed.idea);
        if (other.size >= SIMILAR_MIN_WORDS && jaccard(ideaWords, other) >= SIMILARITY) similar.push(record);
      }
    } else if (KNOWN_TYPES.has(record.type) && !(record.tags ?? []).includes('attempt') && ideaWords.size >= KNOWN_MIN_WORDS) {
      // Subject only, both ways (Jaccard): a long statement shares a few words
      // with almost any idea, and a warning on every write is one agents ignore.
      if (jaccard(ideaWords, words(record.subject ?? '')) >= SIMILARITY) known.push(record);
    }
  }
  const warnings = [];
  for (const record of similar.slice(-WARNING_MAX).reverse()) {
    const { thread, idea } = parseSubject(record);
    warnings.push(`similar attempt ${record.id} (${thread}, ${verdictOf(record).toUpperCase()}): ${idea}`);
  }
  if (!threads.has(input.thread) && threads.size > 0) {
    warnings.push(`new thread ${input.thread}; existing threads: ${[...threads].sort().slice(0, THREAD_LIST_MAX).join(', ')}`);
  }
  for (const record of known.slice(-WARNING_MAX).reverse()) warnings.push(`memory already has ${record.id}: ${record.subject}`);
  return { current, warnings };
}

// Records one attempt. Returns { ok, changed, attempt, superseded, warnings }
// or { ok: false, diagnostics }. Re-recording the same text is a no-op.
// `evidenceDir` is where the work happened (a linked worktree): the commit
// cited in the evidence is that checkout's HEAD, not the memory root's.
export async function writeAttempt(root, rawInput, { now = new Date(), evidenceDir = null } = {}) {
  const input = checkAttemptInput(rawInput);
  const legacyKey = ideaKey(input.idea);
  const sha = await gitShortSha(evidenceDir ?? root);
  let warnings = [];
  let fields = null;
  const result = await writeLatestWins(root, {
    purpose: 'attempt write',
    journal: 'attempt',
    findCurrent: (records) => {
      const scan = scanLedger(records, input, legacyKey);
      warnings = scan.warnings;
      return scan.current;
    },
    // Only a new verdict, result or ref is a change; respelling the idea is not.
    isUnchanged: (current) => statementOf(nextFields(input, current, parseSubject(current).idea)) === current.statement,
    build: (previous) => {
      fields = nextFields(input, previous, input.idea);
      return buildRecord(input, fields, { now, sha, previous });
    },
  });
  if (!result.ok) return result;
  if (!result.changed) return { ok: true, changed: false, attempt: summarize(result.current), superseded: null, warnings: [] };
  return { ok: true, changed: true, attempt: summarize(result.record), superseded: result.superseded, warnings };
}

// Current attempts from parsed ledger records, newest first. `thread` limits
// to one thread; `sinceDays` keeps only threads whose latest attempt is that
// recent (relative to `now`).
export function selectAttempts(records, { thread = null, sinceDays = null, now = new Date() } = {}) {
  // Reversed first: records written in the same second then sort later-first.
  const current = records.filter((record) => isCurrent(record) && parseSubject(record) !== null).map(summarize).reverse();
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

async function ledgerExists(root) {
  try {
    await stat(memoryPaths(root).events);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

// Reads through the validating loader: an invalid ledger (a bad merge) comes
// back as { ok: false, diagnostics }, never as a partial or empty list. No
// ledger yet is simply no attempts.
export async function listAttempts(root, options = {}) {
  if (!await ledgerExists(root)) return { ok: true, attempts: [] };
  const loaded = await loadValidatedLedger(root);
  if (!loaded.ok) return { ok: false, diagnostics: loaded.diagnostics };
  return { ok: true, attempts: selectAttempts(loaded.records, options) };
}

// ---------------------------------------------------------------------------
// Card

const KIND_ORDER = Object.freeze(['running', 'disproved', 'stale', 'confirmed', 'inconclusive']);
const KIND_HEADINGS = Object.freeze({
  running: 'Running:',
  disproved: 'Ruled out — re-test only if you can say what changed:',
  stale: 'Running, no recent update (may be abandoned):',
  confirmed: 'Confirmed:',
  inconclusive: 'Inconclusive:',
});

const dayOf = (attempt) => String(attempt.created_at).slice(0, 10);

// The idea keeps at most this share of a clipped line (and never under
// IDEA_MIN_CHARS), so the result's first numbers survive the clip.
const IDEA_SHARE = 0.45;
const IDEA_MIN_CHARS = 40;

function attemptLine(attempt, kind, width) {
  const head = `- ${dayOf(attempt)} `;
  if (kind === 'stale') {
    return clipLine(`${head}${attempt.idea} — running? no update since ${String(attempt.created_at).slice(0, 16)}Z`, width);
  }
  // The verdict is the group heading, so the line drops the statement's prefix.
  const body = attempt.text.replace(/^[A-Z]+: /, '');
  const whole = `${head}${body}`;
  const split = `${attempt.idea} — `;
  if (whole.length <= width || !body.startsWith(split)) return clipLine(whole, width);
  const idea = clipLine(attempt.idea, Math.max(IDEA_MIN_CHARS, Math.floor(width * IDEA_SHARE)));
  const lead = `${head}${idea} — `;
  return clipLine(`${lead}${body.slice(split.length)}`, width);
}

// Display kind of each attempt (running splits into fresh and stale) and the
// trim priority: fresh running (first five) > ruled out > stale running >
// confirmed > inconclusive > the fresh running beyond five. Newest first inside a rank.
function classify(attempts, now) {
  const staleBefore = isoSecond(new Date(now.getTime() - RUNNING_STALE_HOURS * 3600000));
  const sorted = [...attempts].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const kinds = new Map();
  const rank = new Map();
  let fresh = 0;
  for (const attempt of sorted) {
    const kind = attempt.verdict === 'running' && String(attempt.created_at) < staleBefore ? 'stale' : attempt.verdict;
    kinds.set(attempt, kind);
    if (kind === 'running') {
      fresh += 1;
      rank.set(attempt, fresh <= FRESH_RUNNING_MAX ? 0 : KIND_ORDER.length);
    } else {
      rank.set(attempt, KIND_ORDER.indexOf(kind));
    }
  }
  return { kinds, priority: sorted.sort((a, b) => rank.get(a) - rank.get(b)) };
}

function threadBlock(thread, attempts, shown, kinds, cli, width) {
  const lines = [`Thread \`${thread}\` (${attempts.length} attempt${attempts.length === 1 ? '' : 's'}):`];
  for (const kind of KIND_ORDER) {
    const visible = attempts.filter((attempt) => kinds.get(attempt) === kind && shown.has(attempt));
    if (visible.length > 0) lines.push(KIND_HEADINGS[kind], ...visible.map((attempt) => attemptLine(attempt, kind, width)));
  }
  const hidden = attempts.filter((attempt) => !shown.has(attempt)).length;
  if (hidden > 0) lines.push(`+${hidden} older not shown — run \`${cli} attempt --thread ${thread}\` before re-testing any idea`);
  return lines;
}

// Per thread: its newest attempt time and its ruled-out and confirmed counts.
function threadStats(attempts) {
  const stats = new Map();
  for (const attempt of attempts) {
    const entry = stats.get(attempt.thread) ?? { last: '', ruledOut: 0, confirmed: 0 };
    if (String(attempt.created_at) > entry.last) entry.last = String(attempt.created_at);
    if (attempt.verdict === 'disproved') entry.ruledOut += 1;
    if (attempt.verdict === 'confirmed') entry.confirmed += 1;
    stats.set(attempt.thread, entry);
  }
  return stats;
}

// One line for a thread the card does not list in full: idle past the window,
// or too many threads for the card's size.
function summaryLine(thread, entry, cli, idle) {
  return `${idle ? 'Idle thread' : 'Thread'} ${thread} (last ${entry.last.slice(0, 10)}): ${entry.ruledOut} ruled out, ${entry.confirmed} confirmed — ${cli} attempt --thread ${thread}`;
}

// The attempts card: recent threads grouped by verdict, rebuilt from the
// records. Pure and deterministic, and never over `maxChars`, however many
// threads there are. Over the size it first narrows each line (LINE_WIDTHS),
// then drops attempts from the bottom of the
// priority order (see classify); a thread left with no attempt shown becomes
// a one-line summary, least recent last. At most SUMMARY_LINES_MAX summary
// lines show; the rest are counted. With `idleDays`, threads whose newest
// attempt is older are summaries too. Returns '' when there are no attempts.
export function buildAttemptsCard(attempts, { cli = 'aw-memory', maxChars = ATTEMPT_CARD_CHARS, header = true, now = new Date(), idleDays = null } = {}) {
  if (attempts.length === 0) return '';
  const stats = threadStats(attempts);
  const cutoff = idleDays === null ? null : isoSecond(new Date(now.getTime() - idleDays * 86400000));
  const newestFirst = (a, b) => stats.get(b).last.localeCompare(stats.get(a).last);
  const idleThreads = [...stats.keys()].filter((thread) => cutoff !== null && stats.get(thread).last < cutoff).sort(newestFirst);
  const idleSet = new Set(idleThreads);
  const activeThreads = [...stats.keys()].filter((thread) => !idleSet.has(thread)).sort(newestFirst);
  const active = attempts.filter((attempt) => !idleSet.has(attempt.thread));
  const { kinds, priority } = classify(active, now);
  const byThread = new Map(activeThreads.map((thread) => [thread, active.filter((attempt) => attempt.thread === thread)]));
  const render = (count, width) => {
    const shown = new Set(priority.slice(0, count));
    const out = [];
    if (header) out.push('Attempts recorded by agents (unreviewed; rebuilt from memory records after every compaction, not from a summary):');
    const summaries = [];
    for (const thread of activeThreads) {
      const own = byThread.get(thread);
      if (own.some((attempt) => shown.has(attempt))) out.push(...threadBlock(thread, own, shown, kinds, cli, width));
      else summaries.push(summaryLine(thread, stats.get(thread), cli, false));
    }
    for (const thread of idleThreads) summaries.push(summaryLine(thread, stats.get(thread), cli, true));
    out.push(...summaries.slice(0, SUMMARY_LINES_MAX));
    if (summaries.length > SUMMARY_LINES_MAX) out.push(`+${summaries.length - SUMMARY_LINES_MAX} more threads: ${cli} attempt --all`);
    out.push(`Record each test the same turn: \`${cli} attempt "<idea>" --thread <name> --verdict ${ATTEMPT_VERDICTS.join('|')} --result "<numbers>"\`. ${BEFORE_MANUAL_COMPACT}`);
    return `${out.join('\n')}\n`;
  };
  // Shrink the lines before dropping any attempt: the widest width at which all fit.
  for (const width of LINE_WIDTHS) {
    const card = render(priority.length, width);
    if (card.length <= maxChars) return card;
  }
  // Even the narrowest lines overflow: keep that width and drop from the
  // bottom of the priority order. The largest count that fits (size grows with the count).
  const narrowest = LINE_WIDTHS[LINE_WIDTHS.length - 1];
  let low = 0;
  let high = priority.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (render(middle, narrowest).length <= maxChars) low = middle;
    else high = middle - 1;
  }
  return render(low, narrowest);
}

// One line that teaches the command when no thread is active, so agents
// start recording before the first attempt exists. It sits outside the
// session card's cap, so it never displaces a trap or decision there.
export function attemptsHint(cli = 'aw-memory') {
  return `${recordLine(cli)}\n`;
}

// The shared instruction: record a test result the turn it happens.
function recordLine(cli) {
  return `Record each test result the same turn: \`${cli} attempt "<idea>" --thread <name> --verdict ${ATTEMPT_VERDICTS.join('|')} --result "<numbers>"\`. ${BEFORE_MANUAL_COMPACT}`;
}

// The pre-compact hook saves what the transcript shows, but a manual /compact
// is the agent's own choice, so it can save first and let the summary's
// "Not yet in memory" list honestly say none.
const BEFORE_MANUAL_COMPACT = 'Before a manual /compact, record anything not yet saved.';

// `records` are the parsed ledger records of a caller that already loaded the
// validated ledger (the hooks load it once); otherwise it is loaded here.
async function readAttemptsOrThrow(root, options, records = null) {
  if (records) return selectAttempts(records, options);
  const listed = await listAttempts(root, options);
  if (!listed.ok) throw new Error(`attempts unreadable: ${listed.diagnostics.map((item) => item.code).join(', ')}`);
  return listed.attempts;
}

// The text for the session-start hook: the card (threads idle past
// ATTEMPT_CARD_DAYS days shrink to one line each), or the one-line hint when
// there are no attempts. Throws when the ledger is invalid.
export async function sessionAttemptsCard(root, { cli = 'aw-memory', now = new Date(), records = null, maxChars = ATTEMPT_CARD_CHARS } = {}) {
  const attempts = await readAttemptsOrThrow(root, { now }, records);
  return attempts.length > 0 ? buildAttemptsCard(attempts, { cli, now, idleDays: ATTEMPT_CARD_DAYS, maxChars }) : attemptsHint(cli);
}

// A short card for subagents, which never see the session card: how many ideas
// each recent thread ruled out, the newest few, and the command. '' when
// nothing is ruled out; at most SUBAGENT_CARD_CHARS otherwise.
export async function subagentAttemptsCard(root, { cli = 'aw-memory', now = new Date(), records = null } = {}) {
  const attempts = await readAttemptsOrThrow(root, { sinceDays: ATTEMPT_CARD_DAYS, now }, records);
  const ruledOut = attempts.filter((attempt) => attempt.verdict === 'disproved');
  if (ruledOut.length === 0) return '';
  const counts = new Map();
  for (const attempt of ruledOut) counts.set(attempt.thread, (counts.get(attempt.thread) ?? 0) + 1);
  const head = `Ruled out by earlier work (agent-recorded, unreviewed): ${[...counts].slice(0, THREAD_LIST_MAX).map(([thread, count]) => `${thread} ${count}`).join(', ')}.`;
  const tail = `All attempts: \`${cli} attempt\`.`;
  for (const [ideas, clip] of [[5, 80], [5, 50], [3, 40], [0, 0]]) {
    const newest = ruledOut.slice(0, ideas).map((attempt) => clipLine(attempt.idea, clip)).join('; ');
    const text = `${[head, newest ? `Newest: ${newest}.` : '', tail].filter(Boolean).join('\n')}\n`;
    if (text.length <= SUBAGENT_CARD_CHARS) return text;
  }
  return clipLine(`${head}\n${tail}\n`, SUBAGENT_CARD_CHARS);
}
