// Hook capture state: `.aw/memory/cache/hook-state.json`, one entry per
// harness session with the transcript size, modification time, and path seen
// at the last capture. The stop hooks use it to skip unchanged transcripts, and
// evidence verification uses it to find the transcript a `transcript:<id>`
// evidence ref came from. It is a local cache: losing it costs one extra
// (idempotent) capture and makes command evidence unverifiable, nothing more.
// The prompt and tool hooks also keep a `docs` object per session (whether
// the user asked for the docs, docs the session is updating, docs already
// warned about; docs-access.mjs), and the Stop hook records when it asked for
// doc updates (`doc_update_at`, doc-update.mjs). Losing those costs at most
// one repeated note or request.
//
// The pre-tool-use guard keeps `guard_seen` per session: the record ids (or
// policy rule keys) whose warning it already showed, at most 500, so a warning
// is shown once per session (hook-guard.mjs). Losing it repeats a warning.
//
// The state also keeps one project-wide map, `in_session_offers`: which
// session the in-session review (in-session-review.mjs) offered each candidate
// to, and whether that session left it for a human. It is not per session
// because a candidate one agent declined must not be offered to another.
// Losing it only lets a candidate be offered again.
//
// A second project-wide map, `command_failures`, remembers which normalized
// commands failed in which recent sessions (session-failures.mjs), so a
// failure becomes a candidate only when it recurs. At most 200 commands, five
// sessions each. Losing it only delays a candidate until the failure recurs.
import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { memoryPaths } from './store.mjs';
import { atomicWriteFile } from './atomic-file.mjs';
import { withCacheLock, WRITE_LIMITS } from './write-layer.mjs';
import { normalizeFailureMap } from './session-failures.mjs';

export const HOOK_STATE_FILENAME = 'hook-state.json';
export const HOOK_STATE_SESSIONS = 100;
const SESSION_START_PAIR_MS = 30_000;
// Query vectors kept for the pre-tool-use semantic guard, least recently used
// dropped first.
export const HOOK_QUERY_VECTOR_LIMIT = 64;

function emptyState() {
  return { version: 1, sessions: {}, in_session_offers: {}, command_failures: {}, query_vectors: [] };
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function readHookState(root) {
  try {
    const parsed = JSON.parse(await readFile(join(memoryPaths(root).cache, HOOK_STATE_FILENAME), 'utf8'));
    if (!isObject(parsed) || !isObject(parsed.sessions)) return emptyState();
    return {
      ...parsed,
      in_session_offers: isObject(parsed.in_session_offers) ? parsed.in_session_offers : {},
      command_failures: normalizeFailureMap(parsed.command_failures),
      query_vectors: normalizeQueryVectors(parsed.query_vectors),
    };
  } catch (error) {
    // Missing or corrupt state only costs one extra (idempotent) capture.
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return emptyState();
    throw error;
  }
}

// Newest activity of a session entry: its last capture or its last update
// by the prompt and tool hooks (docs-access.mjs), whichever is later.
function entryTime(entry) {
  return [entry?.updated_at, entry?.captured_at].filter((value) => typeof value === 'string').sort().at(-1) ?? '';
}

function normalizeQueryVectors(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry) => isObject(entry) && typeof entry.provider === 'string' && typeof entry.text === 'string'
      && Array.isArray(entry.vector) && entry.vector.every((item) => typeof item === 'number'))
    .slice(0, HOOK_QUERY_VECTOR_LIMIT);
}

async function saveSessions(root, sessions, offers, failures, queryVectors) {
  const kept = Object.entries(sessions)
    .sort((left, right) => entryTime(right[1]).localeCompare(entryTime(left[1])))
    .slice(0, HOOK_STATE_SESSIONS);
  const state = { version: 1, sessions: Object.fromEntries(kept), in_session_offers: offers, command_failures: failures, query_vectors: queryVectors };
  await atomicWriteFile(join(memoryPaths(root).cache, HOOK_STATE_FILENAME), `${JSON.stringify(state, null, 2)}\n`, { fsync: false });
}

// Saves hook state under the hook-state cache lock, merged with what is on
// disk so a concurrent hook's session entry is not lost (`entries` names the
// sessions this caller changed; without it every entry in `state` wins).
// Returns false when the lock is busy past the hook budget: the state is a
// cache, and losing one update costs one extra, idempotent capture.
export async function writeHookState(root, state, { entries = null, waitMs = WRITE_LIMITS.hookLockWaitMs } = {}) {
  const { cache } = memoryPaths(root);
  await mkdir(cache, { recursive: true });
  return withCacheLock(root, 'hook-state', async () => {
    const current = await readHookState(root);
    const changed = entries ?? Object.keys(state.sessions);
    const sessions = { ...current.sessions };
    for (const key of changed) {
      if (Object.hasOwn(state.sessions, key)) sessions[key] = state.sessions[key];
    }
    await saveSessions(root, sessions, current.in_session_offers, current.command_failures, current.query_vectors);
    return true;
  }, { waitMs, onBusy: () => false });
}

// Read-modify-write of one session entry under the hook-state lock, so
// concurrent hooks (parallel tool calls) never lose each other's fields.
// `update(entry)` gets the current entry (or null) and returns the new one,
// or null to leave the state untouched. `updateOffers(offers)` does the same
// for the project-wide `in_session_offers` map in the same write: it returns
// the new map, or null to leave it; `updateFailures(failures)` likewise for the
// `command_failures` map. Returns the saved entry, the current one
// when nothing changed, or false when the lock stayed busy.
export async function updateHookSession(root, key, update, { now = new Date(), waitMs = WRITE_LIMITS.hookLockWaitMs, updateOffers = null, updateFailures = null } = {}) {
  const { cache } = memoryPaths(root);
  await mkdir(cache, { recursive: true });
  return withCacheLock(root, 'hook-state', async () => {
    const current = await readHookState(root);
    const previous = current.sessions[key] ?? null;
    const next = update(previous);
    const offers = updateOffers ? updateOffers(current.in_session_offers) : null;
    const failures = updateFailures ? updateFailures(current.command_failures) : null;
    if ((next === null || next === undefined) && !offers && !failures) return previous;
    const entry = next === null || next === undefined ? previous : { ...next, updated_at: now.toISOString() };
    const sessions = entry ? { ...current.sessions, [key]: entry } : current.sessions;
    await saveSessions(root, sessions, offers ?? current.in_session_offers, failures ?? current.command_failures, current.query_vectors);
    return entry;
  }, { waitMs, onBusy: () => false });
}

// Older project hooks have no harness marker. Pair only opposite origins so
// repeated SessionStart events from a single registration still show a card.
export async function duplicateSessionStartCard(root, key, { source, transcriptPath, codexUser, now }) {
  const signature = createHash('sha256').update(JSON.stringify([source, transcriptPath])).digest('hex');
  const at = now.getTime();
  let duplicate = false;
  await updateHookSession(root, key, (entry) => {
    const { session_start: previous, ...rest } = entry ?? {};
    duplicate = previous?.signature === signature && previous.codex_user === !codexUser
      && Math.abs(at - previous.at) <= SESSION_START_PAIR_MS;
    return duplicate ? rest : { ...rest, session_start: { signature, codex_user: codexUser, at } };
  }, { now });
  return duplicate;
}

// The cached vector of `text` for the embeddings provider `providerKey`, or
// null. A pure read: the recency order is refreshed when a vector is stored.
export async function readQueryVector(root, providerKey, text) {
  const hit = (await readHookState(root)).query_vectors.find((entry) => entry.provider === providerKey && entry.text === text);
  return hit ? hit.vector : null;
}

// Stores a query vector as the most recent entry (an existing entry for the
// same provider and text is replaced), keeping HOOK_QUERY_VECTOR_LIMIT. Returns
// false when the hook-state lock stayed busy: the cache only costs a provider call.
export async function rememberQueryVector(root, providerKey, text, vector, { waitMs = WRITE_LIMITS.hookLockWaitMs } = {}) {
  const { cache } = memoryPaths(root);
  await mkdir(cache, { recursive: true });
  return withCacheLock(root, 'hook-state', async () => {
    const current = await readHookState(root);
    const others = current.query_vectors.filter((entry) => !(entry.provider === providerKey && entry.text === text));
    const queryVectors = [{ provider: providerKey, text, vector }, ...others].slice(0, HOOK_QUERY_VECTOR_LIMIT);
    await saveSessions(root, current.sessions, current.in_session_offers, current.command_failures, queryVectors);
    return true;
  }, { waitMs, onBusy: () => false });
}

// Short, filesystem-free session label used in evidence refs
// (`transcript:<label>:<line>`): the first 12 characters of the session id.
export function transcriptLabel(key) {
  return key.startsWith('path:') ? 'session' : key.slice(0, 12);
}

// The transcript path recorded for an evidence label, or null when the label
// is ambiguous, unknown, or was captured without a path.
export function transcriptPathForLabel(state, label) {
  if (label === 'session') return null;
  const matches = Object.entries(state.sessions)
    .filter(([key, entry]) => transcriptLabel(key) === label && typeof entry?.transcript_path === 'string');
  return matches.length === 1 ? matches[0][1].transcript_path : null;
}
