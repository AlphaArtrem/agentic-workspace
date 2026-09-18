// Hook capture state: `.aw/memory/cache/hook-state.json`, one entry per
// harness session with the transcript size, modification time, and path seen
// at the last capture. The stop hooks use it to skip unchanged transcripts, and
// evidence verification uses it to find the transcript a `transcript:<id>`
// evidence ref came from. It is a local cache: losing it costs one extra
// (idempotent) capture and makes command evidence unverifiable, nothing more.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { memoryPaths } from './store.mjs';

export const HOOK_STATE_FILENAME = 'hook-state.json';
export const HOOK_STATE_SESSIONS = 100;

export async function readHookState(root) {
  try {
    const parsed = JSON.parse(await readFile(join(memoryPaths(root).cache, HOOK_STATE_FILENAME), 'utf8'));
    return parsed && typeof parsed.sessions === 'object' && parsed.sessions !== null ? parsed : { version: 1, sessions: {} };
  } catch (error) {
    // Missing or corrupt state only costs one extra (idempotent) capture.
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return { version: 1, sessions: {} };
    throw error;
  }
}

export async function writeHookState(root, state) {
  const entries = Object.entries(state.sessions)
    .sort((left, right) => String(right[1].captured_at).localeCompare(String(left[1].captured_at)))
    .slice(0, HOOK_STATE_SESSIONS);
  const { cache } = memoryPaths(root);
  await mkdir(cache, { recursive: true });
  await writeFile(join(cache, HOOK_STATE_FILENAME), `${JSON.stringify({ version: 1, sessions: Object.fromEntries(entries) }, null, 2)}\n`, 'utf8');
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
