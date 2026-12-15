// Read-only live board for `aw-memory swarm` runs: localhost HTTP + SSE, node built-ins only.
// Trust model: swarm-state.json and repo.json live in places a worker could write, so everything read from
// disk is shape-checked and clipped, and the snapshot is built from an allowlist of fields (never prompts,
// env, adminDir, worktreePath, keys or output). Verdicts come from the home verdict store only.
import { spawn as nodeSpawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { closeSync, constants as fsConstants, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isGroupAlive } from './process-supervisor.mjs';
import { REPO_REGISTRY_SCHEMA, SWARM_STATE_SCHEMA, readVerdicts, repoIdFor, swarmHome, swarmStatePath } from './swarm-orchestrator.mjs';

export const BOARD_SCHEMA = 'aw.swarm-board.v1';
export const MAX_REPOS = 20;
export const MAX_THREADS = 50;
export const MAX_WORKERS = 64;
export const MAX_SSE_CLIENTS = 16;
const MAX_STRING = 200;
const MAX_JSON_BYTES = 1024 * 1024;
// A worker that has not written state for this long no longer keeps the board open (a forged or stale pgid).
const STALE_WORKER_MS = 15 * 60 * 1000;
const THREAD_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const REPO_ID_RE = /^[0-9a-f]{16}$/;
const ACTIVE_STATUSES = new Set(['running', 'queued']);
const COOKIE_NAME = 'aw_board';
const HTML_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'swarm-board.html');
export const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

// ---------------------------------------------------------------- snapshot (pure reads, shape-checked)

const clip = (value) => (typeof value === 'string' ? value.slice(0, MAX_STRING) : null);
const intOrNull = (value) => (Number.isInteger(value) ? value : null);
const isoOrNull = (value) => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value.slice(0, 40) : null);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Reads a small regular JSON file a worker may have tampered with. Opened without following symlinks
// and non-blocking, then checked on the open descriptor, so a FIFO, device, symlink or huge file is
// skipped (null) instead of hanging or flooding the board.
function readJsonFile(file) {
  let fd;
  try {
    fd = openSync(file, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0));
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_JSON_BYTES) return null;
    const buffer = Buffer.alloc(stat.size);
    const read = readSync(fd, buffer, 0, stat.size, 0);
    return JSON.parse(buffer.subarray(0, read).toString('utf8'));
  } catch (error) {
    // Missing, half-written, garbled or refused (symlink: ELOOP) files are normal or hostile; skip them.
    if (['ENOENT', 'ELOOP', 'EACCES', 'EPERM', 'ENOTDIR', 'EISDIR', 'ENXIO', 'EMLINK'].includes(error.code) || error instanceof SyntaxError) return null;
    throw error;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// A worker is alive only when its recorded process group still exists and it claims to be active.
function workerAlive(status, pgid, lastActivityAt, isAlive, now) {
  const fresh = lastActivityAt !== null && now - Date.parse(lastActivityAt) < STALE_WORKER_MS;
  return ACTIVE_STATUSES.has(status) && fresh && Number.isInteger(pgid) && pgid > 1 && isAlive(pgid);
}

export function sanitizeWorker(id, raw, isAlive = isGroupAlive, now = Date.now()) {
  if (!isPlainObject(raw)) return null;
  const status = clip(raw.status);
  return {
    id: clip(id),
    wave: intOrNull(raw.wave),
    status,
    profileId: clip(raw.profileId),
    harness: clip(raw.harness),
    branch: clip(raw.branch),
    commitSha: clip(raw.commitSha),
    exitCode: intOrNull(raw.exitCode),
    lastActivityAt: isoOrNull(raw.lastActivityAt),
    alive: workerAlive(status, raw.pgid ?? raw.pid, isoOrNull(raw.lastActivityAt), isAlive, now),
  };
}

export function sanitizeVerdict(raw) {
  if (!isPlainObject(raw)) return null;
  return {
    workerId: clip(raw.workerId),
    verdict: clip(raw.verdict),
    reviewed_commit_sha: clip(raw.reviewed_commit_sha),
    workerFamily: clip(raw.workerFamily),
    criticFamily: clip(raw.criticFamily),
  };
}

function readThread(root, threadId, env, isAlive) {
  let state;
  try {
    state = readJsonFile(swarmStatePath(root, threadId));
  } catch (error) {
    return null; // unreadable state (permissions, bad path): skip the thread, keep the board up
  }
  if (!isPlainObject(state) || state.schema !== SWARM_STATE_SCHEMA || !isPlainObject(state.workers)) return null;
  const workers = Object.entries(state.workers).slice(0, MAX_WORKERS)
    .map(([id, raw]) => sanitizeWorker(id, raw, isAlive)).filter(Boolean);
  let verdicts = [];
  try {
    verdicts = readVerdicts(root, threadId, env).slice(-MAX_WORKERS).map(sanitizeVerdict).filter(Boolean);
  } catch (error) {
    verdicts = []; // an unreadable verdict store shows as "no verdicts"; the board never gates a merge
  }
  return { threadId: clip(threadId), baseSha: clip(state.baseSha), updatedAt: isoOrNull(state.updatedAt), workers, verdicts };
}

function listThreadIds(root) {
  try {
    return readdirSync(join(root, '.aw', 'memory', 'cache', 'threads')).filter((id) => THREAD_ID_RE.test(id)).sort().slice(0, MAX_THREADS * 4);
  } catch (error) {
    // A worker can make this folder unreadable; that repo shows no threads, the board stays up.
    if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP'].includes(error.code)) return [];
    throw error;
  }
}

// The registry entry is trusted only when its root hashes to the directory it was found in.
function readRegisteredRoot(home, repoId) {
  const entry = readJsonFile(join(home, repoId, 'repo.json'));
  if (!isPlainObject(entry) || entry.schema !== REPO_REGISTRY_SCHEMA) return null;
  if (typeof entry.root !== 'string' || !isAbsolute(entry.root)) return null;
  try {
    const real = realpathSync(entry.root);
    return repoIdFor(real) === repoId ? real : null;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

function listRepoIds(home) {
  try {
    return readdirSync(home).filter((id) => REPO_ID_RE.test(id)).sort();
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

export function buildSnapshot({ env = process.env, now = new Date(), isAlive = isGroupAlive } = {}) {
  const home = swarmHome(env);
  const repos = [];
  for (const repoId of listRepoIds(home)) {
    if (repos.length >= MAX_REPOS) break;
    let root;
    try {
      root = readRegisteredRoot(home, repoId);
    } catch (error) {
      continue; // unreadable entry: skip this repo, keep the board up
    }
    if (!root) continue;
    const threads = [];
    let threadIds;
    try {
      threadIds = listThreadIds(root);
    } catch (error) {
      continue; // unexpected read failure: skip this repo, keep the board up
    }
    for (const threadId of threadIds) {
      let thread = null;
      try {
        thread = readThread(root, threadId, env, isAlive);
      } catch (error) {
        thread = null; // one bad thread never takes the board down
      }
      if (thread) threads.push(thread);
    }
    threads.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    repos.push({ root: clip(root), name: clip(basename(root)), threads: threads.slice(0, MAX_THREADS) });
  }
  return { schema: BOARD_SCHEMA, generatedAt: now.toISOString(), repos };
}

export function countActiveWorkers(snapshot) {
  return snapshot.repos.flatMap((r) => r.threads).flatMap((t) => t.workers)
    .filter((w) => ACTIVE_STATUSES.has(w.status) && w.alive).length;
}

// ---------------------------------------------------------------- board.json

export const boardFilePath = (env = process.env) => env.AW_BOARD_FILE || join(homedir(), '.aw-memory', 'board.json');

export function readBoardFile(env = process.env) {
  const data = readJsonFile(boardFilePath(env));
  if (!isPlainObject(data) || !Number.isInteger(data.pid) || !Number.isInteger(data.port)
    || typeof data.token !== 'string' || typeof data.url !== 'string') return null;
  return data;
}

function writeBoardFile(env, info) {
  const file = boardFilePath(env);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(info)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

// Only the owner removes it, so a newer board's file is never deleted by an old one exiting late.
function removeBoardFile(env, pid) {
  try {
    if (readBoardFile(env)?.pid === pid) unlinkSync(boardFilePath(env));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export const authUrl = (info) => `${info.url}/auth?token=${encodeURIComponent(info.token)}`;

// ---------------------------------------------------------------- HTTP

const digest = (value) => createHash('sha256').update(String(value)).digest();
export const safeEqual = (a, b) => timingSafeEqual(digest(a), digest(b));

function cookieValue(header, name) {
  for (const part of String(header ?? '').split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return null;
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}
const sendJson = (res, status, data) => send(res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8' });

// Starts the board. `onIdle` runs when the idle TTL expires (default: close). Returns
// { server, port, url, token, close, clientCount }.
export async function createBoardServer({
  env = process.env, port = 0, token = randomBytes(32).toString('base64url'), idleTtlMs = 1_800_000,
  idleCheckMs = Math.min(60_000, Math.max(50, Math.floor(idleTtlMs / 4))), pollMs = 1000, pingMs = 15_000, isAlive = isGroupAlive, onIdle,
} = {}) {
  const html = readFileSync(HTML_FILE);
  const clients = new Map(); // response -> content key last sent to it, so each client gets only real changes
  const timers = [];
  let idleSince = Date.now();
  let closed = false;
  let boundPort = 0;

  const snapshotJson = () => JSON.stringify(buildSnapshot({ env, isAlive }));
  // generatedAt differs on every poll, so change detection compares the content without it.
  const contentKey = (json) => JSON.stringify(JSON.parse(json).repos);
  const hostAllowed = (host) => host === `127.0.0.1:${boundPort}` || host === `localhost:${boundPort}`;
  const authed = (req) => {
    const cookie = cookieValue(req.headers.cookie, COOKIE_NAME);
    return cookie !== null && safeEqual(cookie, token);
  };

  function handleEvents(req, res) {
    if (clients.size >= MAX_SSE_CLIENTS) return send(res, 503, 'too many clients\n');
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive' });
    const json = snapshotJson();
    clients.set(res, contentKey(json));
    req.on('close', () => clients.delete(res));
    res.write(`data: ${json}\n\n`);
    return undefined;
  }

  function route(req, res) {
    if (!hostAllowed(req.headers.host)) return send(res, 403, 'forbidden host\n');
    if (req.method !== 'GET') return send(res, 405, 'method not allowed\n', { Allow: 'GET' });
    const url = new URL(req.url, `http://127.0.0.1:${boundPort}`);
    if (url.pathname === '/healthz') return sendJson(res, 200, { ok: true, pid: process.pid });
    if (url.pathname === '/auth') {
      const given = url.searchParams.get('token');
      if (given === null || !safeEqual(given, token)) return send(res, 401, 'unauthorized\n');
      return send(res, 303, '', { Location: '/', 'Set-Cookie': `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/` });
    }
    if (!['/', '/api/state', '/events'].includes(url.pathname)) return send(res, 404, 'not found\n');
    if (!authed(req)) return send(res, 401, 'unauthorized\n');
    if (url.pathname === '/') return send(res, 200, html, { 'Content-Type': 'text/html; charset=utf-8' });
    if (url.pathname === '/api/state') return send(res, 200, snapshotJson(), { 'Content-Type': 'application/json; charset=utf-8' });
    return handleEvents(req, res);
  }

  const server = createServer((req, res) => {
    try {
      route(req, res);
    } catch (error) {
      if (!res.headersSent) send(res, 500, 'internal error\n');
      else res.end();
    }
  });

  function pushIfChanged() {
    if (clients.size === 0) return;
    const json = snapshotJson();
    const key = contentKey(json);
    for (const [client, sent] of clients) {
      if (sent === key) continue;
      clients.set(client, key);
      client.write(`data: ${json}\n\n`);
    }
  }

  function checkIdle() {
    const active = countActiveWorkers(JSON.parse(snapshotJson())) + clients.size;
    if (active > 0) {
      idleSince = Date.now();
      return;
    }
    if (Date.now() - idleSince >= idleTtlMs) (onIdle ?? close)();
  }

  async function close() {
    if (closed) return;
    closed = true;
    timers.forEach(clearInterval);
    for (const client of clients.keys()) client.end();
    clients.clear();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    removeBoardFile(env, process.pid);
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  boundPort = server.address().port;
  const url = `http://127.0.0.1:${boundPort}`;
  // An uncaught throw inside a timer would end the board and leave board.json behind, so each tick is guarded.
  const guarded = (name, fn) => () => {
    try {
      fn();
    } catch (error) {
      process.stderr.write(`aw-memory board: ${name} failed: ${error?.message ?? error}\n`);
    }
  };
  timers.push(setInterval(guarded('poll', pushIfChanged), pollMs), setInterval(guarded('ping', () => {
    for (const client of clients.keys()) client.write(': ping\n\n');
  }), pingMs), setInterval(guarded('idle check', checkIdle), idleCheckMs));
  try {
    writeBoardFile(env, { pid: process.pid, port: boundPort, url, startedAt: new Date().toISOString(), token });
  } catch (error) {
    await close();
    throw error;
  }
  return { server, port: boundPort, url, token, close, clientCount: () => clients.size };
}

// ---------------------------------------------------------------- ensureBoard (used by `swarm run`)

// True only when the board on `port` reports the pid board.json recorded, so a reused pid or port
// never passes for the board (and --stop never signals another process).
function healthy(port, pid, timeoutMs = 1000) {
  return new Promise((resolve) => {
    const req = httpRequest({ host: '127.0.0.1', port, path: '/healthz', timeout: timeoutMs }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { if (body.length < 256) body += chunk; });
      res.on('end', () => {
        let reported = null;
        try {
          reported = JSON.parse(body)?.pid;
        } catch (error) {
          reported = null; // not our board
        }
        resolve(res.statusCode === 200 && reported === pid);
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
    req.end();
  });
}

const pidAlive = (pid) => isGroupAlive(pid, { group: false });
const BOARD_CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'aw-board.mjs');

export async function boardRunning(env = process.env) {
  const info = readBoardFile(env);
  return info && pidAlive(info.pid) && await healthy(info.port, info.pid) ? info : null;
}

// Never throws: returns { url, reused } or { error }. The board is its own detached process group, so
// it outlives the swarm run and is NOT registered with the run's signal cleanup.
export async function ensureBoard({ env = process.env, spawn = nodeSpawn, waitMs = 3000 } = {}) {
  try {
    const existing = await boardRunning(env);
    if (existing) return { url: authUrl(existing), reused: true };
    const stale = readBoardFile(env);
    const child = spawn(process.execPath, [BOARD_CLI, '--no-open'], { detached: true, stdio: 'ignore', env });
    let spawnError = null;
    child.on?.('error', (error) => { spawnError = error; });
    child.unref?.();
    const end = Date.now() + waitMs;
    while (Date.now() < end && !spawnError) {
      const info = readBoardFile(env);
      if (info && info.pid !== stale?.pid && await healthy(info.port, info.pid)) return { url: authUrl(info), reused: false };
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return { error: spawnError ? `board spawn failed: ${spawnError.message}` : 'board did not start within the wait limit' };
  } catch (error) {
    return { error: error.message };
  }
}
