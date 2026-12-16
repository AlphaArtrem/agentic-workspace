// Where each app keeps the native session a worker is writing. Every function takes `home` so tests can point
// it at a fixture tree, and returns null (never throws) when the session is not there (yet).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SESSION_ID = /^[A-Za-z0-9_-]{8,80}$/;
export const isSessionId = (value) => typeof value === 'string' && SESSION_ID.test(value);

const safeList = (dir) => {
  try { return readdirSync(dir); } catch { return []; }
};

// ~/.codex/sessions/YYYY/MM/DD/rollout-<local time>-<thread id>.jsonl. The newest day directories are
// searched first because the file was just created.
export function locateCodexRollout(home, threadId, env = process.env) {
  if (!isSessionId(threadId)) return null;
  const root = join(env.CODEX_HOME || join(home, '.codex'), 'sessions');
  const desc = (names) => names.filter((n) => /^\d+$/.test(n)).sort().reverse();
  for (const year of desc(safeList(root))) {
    for (const month of desc(safeList(join(root, year)))) {
      for (const day of desc(safeList(join(root, year, month)))) {
        const dir = join(root, year, month, day);
        const hit = safeList(dir).find((name) => name.startsWith('rollout-') && name.endsWith(`-${threadId}.jsonl`));
        if (hit) return join(dir, hit);
      }
    }
  }
  return null;
}

export function copilotEventsPath(home, sessionId) {
  if (!isSessionId(sessionId)) return null;
  const file = join(home, '.copilot', 'session-state', sessionId, 'events.jsonl');
  return existsSync(file) ? file : null;
}

// Antigravity keeps the desktop app's conversations and the `agy` CLI's in two roots under ~/.gemini.
export function locateAgyTranscript(home, conversationId) {
  if (!isSessionId(conversationId)) return null;
  for (const root of ['antigravity-cli', 'antigravity']) {
    const dir = join(home, '.gemini', root, 'brain', conversationId, '.system_generated', 'logs');
    for (const name of ['transcript_full.jsonl', 'transcript.jsonl']) {
      const file = join(dir, name);
      if (existsSync(file)) return file;
    }
  }
  return null;
}

// ~/.cursor/chats/<md5 of the workspace path>/<chat id>/store.db. A new chat is the newest one created at or
// after the worker started; an older chat in the same folder is never picked up.
export function locateCursorChat(home, cwd, startedAtMs) {
  const candidates = new Set([cwd]);
  try { candidates.add(realpathSync(cwd)); } catch { /* a path that no longer exists is simply not matched */ }
  let best = null;
  for (const path of candidates) {
    const dir = join(home, '.cursor', 'chats', createHash('md5').update(path).digest('hex'));
    for (const chatId of safeList(dir)) {
      const store = join(dir, chatId, 'store.db');
      if (!existsSync(store)) continue;
      let createdAt = 0;
      try { createdAt = Number(JSON.parse(readFileSync(join(dir, chatId, 'meta.json'), 'utf8')).createdAtMs) || 0; } catch { createdAt = statSync(store).birthtimeMs; }
      if (createdAt >= startedAtMs - 2000 && (!best || createdAt > best.createdAt)) best = { store, createdAt, chatId };
    }
  }
  return best;
}

export function opencodeDbPath(home, env = process.env) {
  const file = join(env.XDG_DATA_HOME || join(home, '.local', 'share'), 'opencode', 'opencode.db');
  return existsSync(file) ? file : null;
}
