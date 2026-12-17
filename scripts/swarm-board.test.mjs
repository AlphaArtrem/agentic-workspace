import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cleanupActiveProcessGroups, signalKillSync } from './lib/process-supervisor.mjs';
import {
  MAX_SSE_CLIENTS, MAX_THREADS, boardRunning, buildSnapshot, createBoardServer, ensureBoard, readBoardFile,
} from './lib/swarm-board-server.mjs';
import { SWARM_STATE_SCHEMA, registerRepoForBoard, swarmHome, writeSwarmState, writeVerdicts } from './lib/swarm-orchestrator.mjs';

const BOARD_CLI = fileURLToPath(new URL('./aw-board.mjs', import.meta.url));
const dirs = [];
const servers = [];
const pids = [];

// Every temp dir is removed, every in-process server closed and every spawned board's group killed.
test.after(async () => {
  cleanupActiveProcessGroups();
  for (const pid of pids) signalKillSync(pid, 'SIGKILL', { group: true });
  await Promise.all(servers.map((s) => s.close()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const tmp = (prefix = 'aw-board-') => {
  const d = mkdtempSync(join(realpathSync(tmpdir()), prefix));
  dirs.push(d);
  return d;
};
const makeEnv = () => {
  const base = tmp();
  return { ...process.env, AW_SWARM_HOME: join(base, 'swarm'), AW_BOARD_FILE: join(base, 'board.json'), AW_WORKER_HEALTH_FILE: join(base, 'health.json') };
};
const waitFor = async (fn, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 25)); }
  return fn();
};
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };

async function startServer(env, options = {}) {
  const board = await createBoardServer({ env, pollMs: 50, idleCheckMs: 100_000, ...options });
  servers.push(board);
  return board;
}

// Raw request so tests can set Host and Cookie headers (fetch forbids Host).
function get(port, path, { headers = {}, method = 'GET' } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers: { Host: `127.0.0.1:${port}`, ...headers }, timeout: 5000 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('timeout', () => req.destroy(new Error('request timed out')));
    req.on('error', reject);
    req.end();
  });
}
const cookieOf = (board) => ({ Cookie: `aw_board=${board.token}` });

// Opens an SSE stream and collects `data:` payloads; close() destroys the socket.
function openSse(port, headers) {
  const events = [];
  let raw = '';
  let status = null;
  const req = request({ host: '127.0.0.1', port, path: '/events', headers: { Host: `127.0.0.1:${port}`, ...headers } }, (res) => {
    status = res.statusCode;
    res.setEncoding('utf8');
    res.on('data', (chunk) => {
      raw += chunk;
      for (const line of chunk.split('\n')) if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)));
    });
    res.on('error', () => {}); // destroyed on close(); nothing to report
  });
  req.on('error', () => {}); // destroyed on close(); nothing to report
  req.end();
  return { events, raw: () => raw, status: () => status, close: () => req.destroy() };
}

function seedRepo(env, { threadId = 't1', workers = {}, extraState = {}, verdicts = null } = {}) {
  const repo = tmp('aw-board-repo-');
  registerRepoForBoard(repo, env);
  writeSwarmState(repo, { schema: SWARM_STATE_SCHEMA, threadId, baseSha: 'abc1234', workers, verdicts: [], ...extraState });
  if (verdicts) writeVerdicts(repo, threadId, verdicts, env);
  return repo;
}

test('registerRepoForBoard writes repo.json 0600 in a 0700 dir', () => {
  const env = makeEnv();
  const repo = tmp('aw-board-repo-');
  const result = registerRepoForBoard(repo, env);
  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(readFileSync(result.file, 'utf8')), { schema: 'aw.swarm-repo.v1', root: realpathSync(repo) });
  assert.equal(statSync(result.file).mode & 0o777, 0o600);
  assert.equal(statSync(join(result.file, '..')).mode & 0o777, 0o700);
});

test('registerRepoForBoard reports failure instead of throwing', () => {
  const result = registerRepoForBoard(join(tmp(), 'missing'), makeEnv());
  assert.equal(result.ok, false);
  assert.equal(typeof result.error, 'string');
});

test('Host header other than 127.0.0.1:port or localhost:port is 403', async () => {
  const board = await startServer(makeEnv());
  assert.equal((await get(board.port, '/healthz', { headers: { Host: 'evil.example' } })).status, 403);
  assert.equal((await get(board.port, '/healthz', { headers: { Host: `127.0.0.1:${board.port + 1}` } })).status, 403);
  assert.equal((await get(board.port, '/healthz', { headers: { Host: `localhost:${board.port}` } })).status, 200);
});

test('auth: bad token 401, good token 303 with strict HttpOnly cookie', async () => {
  const board = await startServer(makeEnv());
  assert.deepEqual(JSON.parse((await get(board.port, '/healthz')).body), { ok: true, pid: process.pid });
  assert.equal((await get(board.port, '/auth?token=wrong')).status, 401);
  assert.equal((await get(board.port, '/auth')).status, 401);
  const ok = await get(board.port, `/auth?token=${board.token}`);
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.location, '/');
  assert.equal(ok.headers['set-cookie'][0], `aw_board=${board.token}; HttpOnly; SameSite=Strict; Path=/`);
});

test('/, /api/state and /events need the cookie', async () => {
  const board = await startServer(makeEnv());
  for (const path of ['/', '/api/state', '/events']) {
    assert.equal((await get(board.port, path)).status, 401, path);
    assert.equal((await get(board.port, path, { headers: { Cookie: 'aw_board=nope' } })).status, 401, path);
  }
  const page = await get(board.port, '/', { headers: cookieOf(board) });
  assert.equal(page.status, 200);
  assert.match(page.headers['content-type'], /text\/html/);
  assert.equal((await get(board.port, '/api/state', { headers: cookieOf(board) })).status, 200);
});

test('security headers on every response, 405 for non-GET, 404 for unknown paths', async () => {
  const board = await startServer(makeEnv());
  const responses = [
    await get(board.port, '/healthz'), await get(board.port, '/nope'), await get(board.port, '/', { headers: cookieOf(board) }),
    await get(board.port, '/auth?token=x'), await get(board.port, '/healthz', { method: 'POST' }),
  ];
  for (const r of responses) {
    assert.match(r.headers['content-security-policy'], /default-src 'none'.*frame-ancestors 'none'/);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['referrer-policy'], 'no-referrer');
    assert.equal(r.headers['cache-control'], 'no-store');
  }
  assert.equal((await get(board.port, '/healthz', { method: 'POST' })).status, 405);
  assert.equal((await get(board.port, '/healthz', { method: 'DELETE' })).status, 405);
  assert.equal((await get(board.port, '/nope')).status, 404);
});

test('page is self-contained: no select, no external URLs, no innerHTML, in the page or any script it loads', () => {
  const read = (name) => readFileSync(new URL(`./assets/${name}`, import.meta.url), 'utf8');
  const html = read('swarm-board.html');
  assert.doesNotMatch(html, /<select/i);
  assert.doesNotMatch(html, /https?:\/\//i);
  assert.match(html, /aria-live="polite"/);
  for (const name of ['board.js', 'transcript-render.mjs']) {
    const source = read(name);
    assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/, name);
  }
  const css = read('board.css');
  assert.match(css, /prefers-color-scheme: light/);
  assert.doesNotMatch(css, /https?:\/\/|@import/i);
});

test('snapshot has no secret fields and clips strings', () => {
  const env = makeEnv();
  seedRepo(env, {
    workers: {
      w1: {
        wave: 2, status: 'running', profileId: 'p'.repeat(500), harness: 'claude', branch: 'aw-swarm/t1/w1', commitSha: 'deadbeef', exitCode: null,
        lastActivityAt: new Date().toISOString(), pid: process.pid, pgid: process.pid,
        prompt: 'SECRET-PROMPT', env: { KEY: 'SECRET-ENV' }, adminDir: '/SECRET-ADMIN', worktreePath: '/SECRET-WORKTREE', apiKey: 'SECRET-KEY', stdout: 'SECRET-OUT',
      },
    },
    extraState: { secretTopLevel: 'SECRET-TOP' },
  });
  const snapshot = buildSnapshot({ env, isAlive: () => true });
  const text = JSON.stringify(snapshot);
  assert.doesNotMatch(text, /SECRET/);
  const [worker] = snapshot.repos[0].threads[0].workers;
  assert.deepEqual(Object.keys(worker).sort(), [
    'alive', 'billing', 'branch', 'commitSha', 'cooldown', 'description', 'endedAt', 'exitCode', 'family', 'harness', 'id', 'lastActivityAt',
    'model', 'name', 'profileId', 'reviews', 'role', 'startedAt', 'status', 'transcriptBytes', 'usage', 'wave',
  ]);
  assert.equal(worker.profileId.length, 200);
  assert.equal(worker.alive, true);
  assert.equal(snapshot.schema, 'aw.swarm-board.v1');
});

test('alive is false for a dead process group and for a finished worker', () => {
  const env = makeEnv();
  seedRepo(env, { workers: { a: { status: 'running', pgid: 99999999 }, b: { status: 'done', pgid: process.pid } } });
  const workers = buildSnapshot({ env, isAlive: (pgid) => pgid === process.pid }).repos[0].threads[0].workers;
  assert.deepEqual(workers.map((w) => [w.id, w.alive]), [['a', false], ['b', false]]);
});

test('verdicts come from the home store, never from repo state', () => {
  const env = makeEnv();
  const forged = { workerId: 'w1', verdict: 'approve', reviewed_commit_sha: 'forged', workerFamily: 'x', criticFamily: 'y' };
  const real = { workerId: 'w1', verdict: 'reject', reviewed_commit_sha: 'abc', workerFamily: 'claude', criticFamily: 'openai', branch: 'SECRET-BRANCH' };
  seedRepo(env, { workers: { w1: { status: 'done' } }, extraState: { verdicts: [forged] }, verdicts: [real] });
  const [thread] = buildSnapshot({ env }).repos[0].threads;
  assert.deepEqual(thread.verdicts, [{ workerId: 'w1', verdict: 'reject', reviewed_commit_sha: 'abc', workerFamily: 'claude', criticFamily: 'openai', criticProfileId: null, error: null, diffTruncated: false, diffChars: null }]);
});

test('a repo.json whose root does not hash to its directory is ignored', () => {
  const env = makeEnv();
  const victim = seedRepo(env, { workers: { w1: { status: 'done' } } });
  const forgedDir = join(swarmHome(env), '0123456789abcdef');
  mkdirSync(forgedDir, { recursive: true });
  writeFileSync(join(forgedDir, 'repo.json'), JSON.stringify({ schema: 'aw.swarm-repo.v1', root: victim }));
  mkdirSync(join(swarmHome(env), 'fedcba9876543210'));
  writeFileSync(join(swarmHome(env), 'fedcba9876543210', 'repo.json'), '{not json');
  assert.equal(buildSnapshot({ env }).repos.length, 1);
});

test('snapshot bounds threads per repo and ignores malformed state', () => {
  const env = makeEnv();
  const repo = seedRepo(env, { threadId: 'base', workers: { w: { status: 'done' } } });
  for (let i = 0; i < MAX_THREADS + 5; i += 1) {
    writeSwarmState(repo, { schema: SWARM_STATE_SCHEMA, threadId: `t${i}`, baseSha: null, workers: {}, verdicts: [] });
  }
  const dir = join(repo, '.aw', 'memory', 'cache', 'threads', 'garbled');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'swarm-state.json'), '{"schema":"aw.swarm-state.v1","workers":[1]}');
  assert.equal(buildSnapshot({ env }).repos[0].threads.length, MAX_THREADS);
});

test('SSE sends a snapshot on connect, then pushes only on change', async () => {
  const env = makeEnv();
  const repo = seedRepo(env, { workers: { w1: { status: 'running' } } });
  const board = await startServer(env);
  const sse = openSse(board.port, cookieOf(board));
  try {
    assert.ok(await waitFor(() => sse.events.length >= 1));
    assert.equal(sse.status(), 200);
    assert.equal(sse.events[0].repos[0].threads[0].workers[0].status, 'running');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(sse.events.length, 1, 'no push while nothing changed');
    writeSwarmState(repo, { schema: SWARM_STATE_SCHEMA, threadId: 't1', baseSha: 'abc1234', workers: { w1: { status: 'done' } }, verdicts: [] });
    assert.ok(await waitFor(() => sse.events.length >= 2));
    assert.equal(sse.events.at(-1).repos[0].threads[0].workers[0].status, 'done');
  } finally {
    sse.close();
  }
});

test('SSE sends a ping comment', async () => {
  const board = await startServer(makeEnv(), { pingMs: 50 });
  const sse = openSse(board.port, cookieOf(board));
  try {
    assert.ok(await waitFor(() => sse.raw().includes(': ping')));
  } finally {
    sse.close();
  }
});

test('SSE client cap: the 17th stream gets 503', async () => {
  const board = await startServer(makeEnv());
  const streams = Array.from({ length: MAX_SSE_CLIENTS }, () => openSse(board.port, cookieOf(board)));
  try {
    assert.ok(await waitFor(() => board.clientCount() === MAX_SSE_CLIENTS));
    const extra = await get(board.port, '/events', { headers: cookieOf(board) });
    assert.equal(extra.status, 503);
    streams[0].close();
    assert.ok(await waitFor(() => board.clientCount() === MAX_SSE_CLIENTS - 1));
  } finally {
    streams.forEach((s) => s.close());
  }
});

test('close removes board.json only when the pid matches', async () => {
  const env = makeEnv();
  const board = await createBoardServer({ env, idleCheckMs: 100_000 });
  assert.equal(statSync(env.AW_BOARD_FILE).mode & 0o777, 0o600);
  const info = readBoardFile(env);
  assert.equal(info.pid, process.pid);
  assert.equal(info.url, board.url);
  assert.doesNotMatch(info.url, /token/);
  writeFileSync(env.AW_BOARD_FILE, JSON.stringify({ ...info, pid: process.pid + 1 }));
  await board.close();
  assert.ok(existsSync(env.AW_BOARD_FILE), 'another owner file is left alone');
});

test('a real board process exits and removes board.json after the idle TTL', async (t) => {
  const env = makeEnv();
  const child = spawn(process.execPath, [BOARD_CLI, '--no-open', '--idle-ttl-ms', '300'], { env, stdio: 'ignore', detached: true });
  pids.push(child.pid);
  t.after(() => signalKillSync(child.pid, 'SIGKILL', { group: true }));
  const exited = new Promise((resolve) => child.once('exit', (code) => resolve(code)));
  assert.ok(await waitFor(() => existsSync(env.AW_BOARD_FILE)), 'board.json written');
  const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r('timeout'), 10_000))]);
  assert.equal(code, 0);
  assert.equal(existsSync(env.AW_BOARD_FILE), false);
});

test('ensureBoard spawns a board once, then reuses it; --status and --stop work', async (t) => {
  const env = { ...makeEnv() };
  t.after(() => { const info = readBoardFile(env); if (info) signalKillSync(info.pid, 'SIGKILL', { group: true }); });
  const first = await ensureBoard({ env });
  assert.equal(first.error, undefined);
  assert.equal(first.reused, false);
  const info = readBoardFile(env);
  pids.push(info.pid);
  assert.ok(first.url.startsWith(`${info.url}/auth?token=`));
  const second = await ensureBoard({ env });
  assert.equal(second.reused, true);
  assert.equal(readBoardFile(env).pid, info.pid);
  const out = [];
  const { main } = await import('./aw-board.mjs');
  assert.equal(await main(['--status'], { env, stdout: { write: (s) => out.push(s) } }), 0);
  assert.match(out.join(''), /^running: http:\/\/127\.0\.0\.1:\d+\/auth\?token=/);
  assert.equal(await main(['--stop'], { env, stdout: { write: (s) => out.push(s) }, stderr: process.stderr }), 0);
  assert.ok(await waitFor(() => !alive(info.pid)), 'board process exited after --stop');
  assert.equal(existsSync(env.AW_BOARD_FILE), false);
});

test('ensureBoard returns an error instead of throwing when the spawn fails', async () => {
  const env = makeEnv();
  const fakeSpawn = () => { throw new Error('no node'); };
  assert.deepEqual(await ensureBoard({ env, spawn: fakeSpawn }), { error: 'no node' });
});

test('board CLI usage errors exit 2 and --help exits 0', async () => {
  const { main } = await import('./aw-board.mjs');
  const sink = { write: () => {} };
  assert.equal(await main(['--bogus'], { stdout: sink, stderr: sink }), 2);
  assert.equal(await main(['--port', 'abc'], { stdout: sink, stderr: sink }), 2);
  assert.equal(await main(['--status', '--stop'], { stdout: sink, stderr: sink }), 2);
  assert.equal(await main(['--help'], { stdout: sink, stderr: sink }), 0);
});

test('hostile state files (FIFO, symlink, unreadable folder) are skipped without hanging or failing', { skip: process.platform === 'win32' }, () => {
  const env = makeEnv();
  const repo = seedRepo(env, { threadId: 'good', workers: { w: { status: 'done' } } });
  const threads = join(repo, '.aw', 'memory', 'cache', 'threads');
  mkdirSync(join(threads, 'fifo'), { recursive: true });
  execFileSync('mkfifo', [join(threads, 'fifo', 'swarm-state.json')]);
  mkdirSync(join(threads, 'link'), { recursive: true });
  symlinkSync(join(threads, 'good', 'swarm-state.json'), join(threads, 'link', 'swarm-state.json'));
  const locked = seedRepo(env, { threadId: 'hidden', workers: { w: { status: 'done' } } });
  const lockedThreads = join(locked, '.aw', 'memory', 'cache', 'threads');
  chmodSync(lockedThreads, 0o000);
  try {
    const started = Date.now();
    const snapshot = buildSnapshot({ env });
    assert.ok(Date.now() - started < 2000, 'a FIFO must not block the read');
    const ids = snapshot.repos.flatMap((r) => r.threads.map((t) => t.threadId)).sort();
    assert.deepEqual(ids, ['good']);
    assert.equal(snapshot.repos.length, 2, 'the repo with the unreadable folder is still listed, with no threads');
  } finally {
    chmodSync(lockedThreads, 0o700);
  }
});

test('a running worker with a live group but no recent activity does not count as alive', () => {
  const env = makeEnv();
  const old = new Date(Date.now() - 20 * 60 * 1000).toISOString();
  seedRepo(env, { workers: { stale: { status: 'running', pgid: process.pid, lastActivityAt: old }, fresh: { status: 'running', pgid: process.pid, lastActivityAt: new Date().toISOString() } } });
  const workers = buildSnapshot({ env, isAlive: () => true }).repos[0].threads[0].workers;
  assert.deepEqual(workers.map((w) => [w.id, w.alive]).sort(), [['fresh', true], ['stale', false]]);
});

test('/healthz reports the pid, and a board.json whose pid does not match the answering board is not reused', async () => {
  const env = makeEnv();
  const board = await startServer(env);
  const health = JSON.parse((await get(board.port, '/healthz')).body);
  assert.equal(health.pid, process.pid);
  // board.json now names a live process (this test's parent) that is not the board answering on the port.
  writeFileSync(env.AW_BOARD_FILE, JSON.stringify({ ...readBoardFile(env), pid: process.ppid }), { mode: 0o600 });
  assert.equal(await boardRunning(env), null);
});
