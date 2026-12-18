import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanupActiveProcessGroups } from './lib/process-supervisor.mjs';
import { validatePlan, UsageError } from './aw-swarm.mjs';
import { computeCostUsd, loadPriceTable, priceFor } from './lib/model-prices.mjs';
import { buildSnapshot, createBoardServer } from './lib/swarm-board-server.mjs';
import { readSwarmState, registerRepoForBoard, runSwarm, writeSwarmState, SWARM_STATE_SCHEMA } from './lib/swarm-orchestrator.mjs';
import {
  MAX_TRANSCRIPT_BYTES, createTranscriptWriter, readTranscriptTail, readableOutput, redactSecrets, transcriptPath,
} from './lib/swarm-transcript.mjs';
import { createEventLog } from './lib/transcript/event-log.mjs';
import { openSecretCount } from './lib/transcript/events.mjs';
import { transcriptEventsPath } from './lib/swarm-transcript.mjs';
import { buildUsage, detectBilling, parseAgyLimits, parseTokenUsage } from './lib/swarm-usage.mjs';
import { defaultGit } from './lib/swarm-orchestrator.mjs';

// Prices come only from the built-in table here: a cached LiteLLM copy or user file on the machine running the tests must not change the results.
process.env.AW_LITELLM_PRICES_FILE = '/nonexistent/aw-test/litellm-prices.json';
process.env.AW_MODEL_PRICES_FILE = '/nonexistent/aw-test/model-prices.json';

const dirs = [];
const servers = [];
test.after(async () => {
  cleanupActiveProcessGroups();
  await Promise.all(servers.map((s) => s.close()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const tmp = (p = 'aw-dash-') => { const d = mkdtempSync(join(realpathSync(tmpdir()), p)); dirs.push(d); return d; };
const git = (args, opts) => defaultGit(['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'core.hooksPath=/dev/null', ...args], opts);
const FAKE_KEY = 'sk-ant-api03-abcdefghijklmnopqrstuvwx';

// ---------------------------------------------------------------- redaction + writer

test('redactSecrets masks key shapes, labelled values and known env values but keeps token counts', () => {
  const text = [`key ${FAKE_KEY}`, 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345', 'password=hunter2hunter2',
    '"input_tokens":1234567', 'ghp_abcdefghijklmnopqrstuvwxyz0123', 'custom MYVALUE-12345678 here'].join('\n');
  const out = redactSecrets(text, ['MYVALUE-12345678']);
  assert.doesNotMatch(out, /sk-ant|abcdefghijklmnopqrstuvwxyz0|hunter2|ghp_|MYVALUE/);
  assert.match(out, /"input_tokens":1234567/);
});

test('writer redacts line by line, tags stderr, masks private key blocks and caps size', () => {
  const file = join(tmp(), 'a', 'w.log');
  const w = createTranscriptWriter({ file, secrets: [], maxBytes: 400 });
  w.write('stdout', `hello ${FAKE_KEY.slice(0, 20)}`);
  w.write('stdout', `${FAKE_KEY.slice(20)} world\n-----BEGIN PRIVATE KEY-----\nMIIEv\n-----END PRIVATE KEY-----\n`);
  w.write('stderr', 'oops\n');
  w.end();
  const text = readFileSync(file, 'utf8');
  assert.match(text, /hello \[REDACTED\] world/);
  assert.doesNotMatch(text, /MIIEv|sk-ant/);
  assert.match(text, /\[stderr\] oops/);
  const w2 = createTranscriptWriter({ file: join(tmp(), 'b.log'), maxBytes: 100 });
  for (let i = 0; i < 50; i += 1) w2.write('stdout', 'x'.repeat(30) + '\n');
  w2.end();
  assert.ok(w2.bytes() <= 100);
  assert.ok(MAX_TRANSCRIPT_BYTES > 0);
});

test('readTranscriptTail returns the tail, redacts again and refuses symlinks', () => {
  const dir = tmp();
  const file = join(dir, 't.log');
  writeFileSync(file, `${'line\n'.repeat(100)}late ${FAKE_KEY}\n`);
  const tail = readTranscriptTail(file, 50);
  assert.equal(tail.truncated, true);
  assert.doesNotMatch(tail.text, /sk-ant/);
  symlinkSync(file, join(dir, 'link.log'));
  assert.equal(readTranscriptTail(join(dir, 'link.log')), null);
  assert.equal(readTranscriptTail(join(dir, 'missing.log')), null);
  assert.throws(() => transcriptPath(dir, 't1', '../x'));
});

// ---------------------------------------------------------------- prices + usage

test('price lookup is longest-prefix, unknown models have no price, user file extends the table', () => {
  assert.equal(priceFor('gpt-5-mini').key, 'gpt-5-mini');
  assert.equal(priceFor('claude-haiku-4-5-20251001').key, 'claude-haiku-4-5');
  assert.equal(priceFor('claude-opus-4-6'), null, 'a newer sibling is not priced as the older model');
  assert.equal(priceFor('gpt-5-nano'), null);
  assert.equal(priceFor('gpt-5.2'), null);
  assert.equal(priceFor('some-new-model'), null);
  assert.equal(computeCostUsd({ input: 1, cacheRead: 5 }, { input: 1, output: 1 }), null, 'missing cache rate is unknown, not guessed');
  assert.equal(computeCostUsd({ input: 1e6, output: 1e6 }, { input: 3, output: 15 }), 18);
  const file = join(tmp(), 'p.json');
  writeFileSync(file, JSON.stringify({ models: { 'my-model': { input: 2, output: 4 }, bad: { input: -1 } } }));
  const table = loadPriceTable({ AW_MODEL_PRICES_FILE: file });
  assert.equal(priceFor('my-model', table).output, 4);
  assert.equal(priceFor('bad', table), null);
});

test('detectBilling follows the env the worker gets', () => {
  assert.equal(detectBilling({ harness: 'claude', kind: 'native' }, {}).mode, 'subscription');
  assert.equal(detectBilling({ harness: 'claude', kind: 'native' }, { ANTHROPIC_API_KEY: 'x' }).mode, 'api');
  assert.equal(detectBilling({ harness: 'claude', kind: 'anthropic-relay' }, {}).mode, 'api');
  assert.equal(detectBilling({ harness: 'codex', kind: 'openai-local' }, {}).mode, 'local');
  assert.equal(detectBilling({ harness: 'cursor', kind: 'native' }, { CURSOR_API_KEY: 'x' }).mode, 'subscription');
  assert.equal(detectBilling({ harness: 'opencode', kind: 'native' }, {}).mode, 'unknown');
});

test('token parsers read claude, codex and agy output; others report nothing', () => {
  const claude = JSON.stringify({ usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 2 }, modelUsage: { 'claude-sonnet-4-5': {} } });
  const parsed = parseTokenUsage('claude', claude);
  assert.deepEqual(parsed.tokens, { input: 10, output: 5, cacheRead: 100, cacheWrite: 2 });
  assert.equal(parsed.model, 'claude-sonnet-4-5');
  const codex = ['{"type":"turn.completed","usage":{"input_tokens":1000,"cached_input_tokens":400,"output_tokens":50}}', 'not json'].join('\n');
  assert.deepEqual(parseTokenUsage('codex', codex).tokens, { input: 600, output: 50, cacheRead: 400, cacheWrite: null });
  assert.equal(parseTokenUsage('agy', JSON.stringify({ usage: { input_tokens: 9, output_tokens: 1, cache_read_tokens: 4 } })).tokens.input, 5);
  assert.equal(parseTokenUsage('cursor', '{}'), null);
  assert.equal(parseTokenUsage('claude', 'garbage'), null);
});

test('buildUsage: api cost from table, unavailable when model has no price, subscription shows limit or says not exposed', () => {
  const stdout = JSON.stringify({ usage: { input_tokens: 1e6, output_tokens: 1e6 } });
  const api = buildUsage({ profile: { harness: 'claude', model: 'claude-sonnet-4-5', family: 'claude' }, billing: { mode: 'api', plan: 'API key' }, stdout, limitProbe: () => null });
  assert.equal(api.costUsd, 18);
  const unknown = buildUsage({ profile: { harness: 'claude', model: 'claude-future-9', family: 'claude' }, billing: { mode: 'api', plan: 'API key' }, stdout, limitProbe: () => null });
  assert.equal(unknown.costUsd, null);
  assert.match(unknown.costNote, /no price for claude-future-9/);
  const sub = buildUsage({ profile: { harness: 'claude', family: 'claude' }, billing: { mode: 'subscription', plan: 'p' }, stdout, limitProbe: () => null });
  assert.equal(sub.costUsd, null);
  assert.match(sub.limitNote, /reported no plan limit/);
  const limits = { windows: [{ group: 'Gemini Models', window: '5h', remainingPct: 99, resetsAt: null }, { group: 'Claude and GPT models', window: '5h', remainingPct: 100, resetsAt: null }] };
  const agy = buildUsage({ profile: { harness: 'agy', family: 'gemini' }, billing: { mode: 'subscription', plan: 'p' }, stdout: '', limitProbe: () => limits });
  assert.deepEqual(agy.limit.windows.map((w) => w.group), ['Gemini Models']);
});

test('claude with several models is priced per model and the reported model beats the profile alias', () => {
  const stdout = JSON.stringify({ usage: { input_tokens: 2e6, output_tokens: 0 }, modelUsage: {
    'claude-sonnet-4-5': { inputTokens: 1e6, outputTokens: 0 }, 'claude-haiku-4-5': { inputTokens: 1e6, outputTokens: 0 } } });
  const api = { mode: 'api', plan: 'API key' };
  const multi = buildUsage({ profile: { harness: 'claude', model: 'sonnet', family: 'claude' }, billing: api, stdout, limitProbe: () => null });
  assert.equal(multi.costUsd, 4);
  const one = JSON.stringify({ usage: { input_tokens: 1e6, output_tokens: 0 }, modelUsage: { 'claude-sonnet-4-5': { inputTokens: 1e6 } } });
  assert.equal(buildUsage({ profile: { harness: 'claude', model: 'sonnet', family: 'claude' }, billing: api, stdout: one, limitProbe: () => null }).costUsd, 3);
  const future = JSON.stringify({ usage: { input_tokens: 1 }, modelUsage: { 'claude-opus-4-6': { inputTokens: 1 } } });
  assert.match(buildUsage({ profile: { harness: 'claude', family: 'claude' }, billing: api, stdout: future, limitProbe: () => null }).costNote, /no price for claude-opus-4-6/);
});

test('writer refuses a planted symlink, keeps 0600 on append and marks retries', () => {
  const dir = tmp();
  const victim = join(dir, 'victim.txt');
  writeFileSync(victim, 'KEEP');
  symlinkSync(victim, join(dir, 'x.log'));
  assert.throws(() => createTranscriptWriter({ file: join(dir, 'x.log') }));
  assert.equal(readFileSync(victim, 'utf8'), 'KEEP');
  const file = join(dir, 'r.log');
  const first = createTranscriptWriter({ file });
  first.write('stdout', 'one\n'); first.end();
  const retry = createTranscriptWriter({ file, append: true });
  retry.write('stdout', 'two\n'); retry.end();
  assert.equal(readFileSync(file, 'utf8'), 'one\ntwo\n');
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('parseAgyLimits reads agy usage --json', () => {
  const doc = { command: { data: { groups: [{ name: 'G', buckets: [{ window: 'weekly', remaining_fraction: 0.5, reset_time: '2026-12-20T00:00:00Z' }, { window: 'x' }] }] } } };
  assert.deepEqual(parseAgyLimits(JSON.stringify(doc)), { windows: [{ group: 'G', window: 'weekly', remainingPct: 50, resetsAt: '2026-12-20T00:00:00Z' }] });
  assert.equal(parseAgyLimits('nope'), null);
});

// ---------------------------------------------------------------- plan

test('validatePlan keeps optional name and description and rejects bad ones', () => {
  const plan = validatePlan({ threadId: 't', wave1: [{ id: 'a', prompt: 'p', profileId: 'x', name: ' Scout ', description: 'finds things' }, { id: 'b', prompt: 'p', profileId: 'x' }] });
  assert.equal(plan.wave1[0].name, 'Scout');
  assert.equal(plan.wave1[0].description, 'finds things');
  assert.equal('name' in plan.wave1[1], false);
  assert.throws(() => validatePlan({ threadId: 't', wave1: [{ id: 'a', prompt: 'p', profileId: 'x', name: 5 }] }), UsageError);
  assert.throws(() => validatePlan({ threadId: 't', wave1: [{ id: 'a', prompt: 'p', profileId: 'x', description: 'x'.repeat(301) }] }), UsageError);
});

// ---------------------------------------------------------------- orchestrator -> state -> board

const guardOk = { status: () => ({ claude: { installed: true, path: '/x' } }), rtk: { find: () => null } };

async function runFakeSwarm({ apiKey, stream = false }) {
  const repo = tmp('aw-dash-repo-');
  git(['init', '-q', '-b', 'main'], { cwd: repo });
  writeFileSync(join(repo, 'a.txt'), '1\n');
  git(['add', '.'], { cwd: repo });
  git(['commit', '-q', '-m', 'i'], { cwd: repo });
  const profile = { id: 'worker', family: 'claude', harness: 'claude', kind: 'native', model: 'claude-sonnet-4-5', healthKey: 'claude', fallbackProfileIds: [] };
  // A real stream-json `assistant` event first (the structured log only records events with a `type`), then the
  // final envelope; both carry a fake secret that must not reach either log.
  const assistantEvent = JSON.stringify({ type: 'assistant', uuid: 'u1', message: { id: 'm1', model: 'claude-sonnet-4-5', content: [{ type: 'text', text: `thinking aloud ${FAKE_KEY}` }] } });
  const envelope = JSON.stringify({ result: `done ${FAKE_KEY}`, usage: { input_tokens: 1e6, output_tokens: 0 }, modelUsage: { 'claude-sonnet-4-5': { inputTokens: 1e6 } } });
  const registry = {
    selectProfile: ({ profiles }, id) => ({ profile: profiles.get(id), skipped: [] }),
    buildWorkerLaunch: (p, { cwd }) => ({ bin: process.execPath, args: ['-e', `process.stdout.write(${JSON.stringify(`${stream ? `${assistantEvent}\n` : ''}${envelope}\n`)})`], cwd, stdin: null }),
    resolveLaunchEnv: (_p, env) => ({ ok: true, env: { ...env, ...(apiKey ? { ANTHROPIC_API_KEY: apiKey } : {}) } }),
    recordProfileFailure: () => null, recordProfileSuccess() {}, pickCriticProfile: () => null, modelFamily: () => 'unknown',
  };
  const home = tmp('aw-dash-home-');
  const env = { ...process.env, AW_SWARM_HOME: home, AW_WORKER_HEALTH_FILE: join(home, 'health.json'), AW_BOARD_FILE: join(home, 'board.json'), AW_MODEL_PRICES_FILE: join(home, 'none.json') };
  delete env.ANTHROPIC_API_KEY;
  await runSwarm({
    repo, threadId: 't', registry, profiles: new Map([['worker', profile]]), git: (a, o) => git(a, o), env, guardOptions: guardOk,
    hardware: { perfCores: 10, availableRamBytes: 24 * 1024 ** 3, freeDiskBytes: 100 * 1024 ** 3 }, limitProbe: () => null,
    wave1: [{ id: 'scout', profileId: 'worker', prompt: 'first line\nsecond', name: 'Scout', description: 'Maps the repo' }], timeoutMs: 20_000,
  });
  return { repo, env };
}

test('a finished worker releases its event log: its env secrets leave the masking registry', async () => {
  const before = openSecretCount();
  await runFakeSwarm({ apiKey: 'test-key-value-0123456789' });
  assert.equal(openSecretCount(), before);
});

test('runSwarm records identity, billing, usage and a redacted transcript per worker', async () => {
  const { repo } = await runFakeSwarm({ apiKey: 'test-key-value-0123456789' });
  const w = readSwarmState(repo, 't').workers.scout;
  assert.equal(w.name, 'Scout');
  assert.equal(w.description, 'Maps the repo');
  assert.equal(w.role, 'worker');
  assert.equal(w.model, 'claude-sonnet-4-5');
  assert.equal(w.billing.mode, 'api');
  assert.equal(w.usage.costUsd, 3);
  assert.equal(w.usage.model, 'claude-sonnet-4-5');
  assert.equal(w.usage.tokens.input, 1e6);
  const transcript = readFileSync(transcriptPath(repo, 't', 'scout'), 'utf8');
  assert.doesNotMatch(transcript, /sk-ant/);
  assert.match(transcript, /REDACTED/);
  assert.match(transcript, /^done \[REDACTED\]$/m, 'claude transcript shows the worker\'s words');
  assert.doesNotMatch(transcript, /input_tokens|usage/, 'not the raw JSON envelope');
  assert.doesNotMatch(JSON.stringify(readSwarmState(repo, 't')), /test-key-value/);
});

test('without a key the worker is subscription: no cost, limit not exposed', async () => {
  const { repo } = await runFakeSwarm({ apiKey: null });
  const w = readSwarmState(repo, 't').workers.scout;
  assert.equal(w.billing.mode, 'subscription');
  assert.equal(w.usage.costUsd, null);
  assert.match(w.usage.limitNote, /reported no plan limit/);
});

test('board snapshot exposes the new fields, defaults, cooldowns; transcript endpoint serves a tail and rejects bad input', async () => {
  const { repo, env } = await runFakeSwarm({ apiKey: 'test-key-value-0123456789' });
  writeFileSync(env.AW_WORKER_HEALTH_FILE, JSON.stringify({ version: 1, providers: { claude: { state: 'unavailable', class: 'quota', until: new Date(Date.now() + 3600_000).toISOString(), failing: 2, at: new Date().toISOString() } } }));
  const snap = buildSnapshot({ env });
  const [r] = snap.repos;
  const worker = r.threads[0].workers.find((x) => x.id === 'scout');
  assert.equal(worker.name, 'Scout');
  assert.equal(worker.usage.costUsd, 3);
  assert.ok(r.repoId);
  const server = await createBoardServer({ env, pollMs: 60_000 });
  servers.push(server);
  const get = async (path, auth = true) => fetch(`${server.url}${path}`, { headers: auth ? { cookie: `aw_board=${server.token}` } : {}, redirect: 'manual' });
  const q = `repo=${r.repoId}&thread=t&worker=scout`;
  assert.equal((await get(`/api/transcript?${q}`, false)).status, 401);
  const ok = await (await get(`/api/transcript?${q}`)).json();
  assert.equal(ok.exists, true);
  assert.doesNotMatch(ok.text, /sk-ant/);
  assert.equal((await get(`/api/transcript?repo=${r.repoId}&thread=t&worker=..%2Fx`)).status, 400);
  assert.equal((await get('/api/transcript?repo=zz&thread=t&worker=scout')).status, 400);
  assert.equal((await (await get(`/api/transcript?repo=${r.repoId}&thread=t&worker=nope`)).json()).exists, false);
  // A symlinked transcript pointing outside the cache is refused.
  const outside = join(tmp(), 'secret.log');
  writeFileSync(outside, 'TOP-SECRET');
  const link = transcriptPath(repo, 't', 'evil');
  mkdirSync(join(link, '..'), { recursive: true });
  symlinkSync(outside, link);
  assert.equal((await get(`/api/transcript?repo=${r.repoId}&thread=t&worker=evil`)).status, 404);
});

test('cooldown from the health store is attached to workers of that provider', () => {
  const home = tmp();
  const env = { ...process.env, AW_SWARM_HOME: join(home, 'swarm'), AW_WORKER_HEALTH_FILE: join(home, 'h.json') };
  const repo = tmp('aw-dash-repo-');
  registerRepoForBoard(repo, env);
  writeSwarmState(repo, { schema: SWARM_STATE_SCHEMA, threadId: 't', baseSha: 'abc1234', verdicts: [], workers: { w: { status: 'done', healthKey: 'codex' } } });
  writeFileSync(env.AW_WORKER_HEALTH_FILE, JSON.stringify({ version: 1, providers: { codex: { state: 'unavailable', class: 'quota', until: new Date(Date.now() + 3600_000).toISOString(), failing: 2, at: new Date().toISOString() } } }));
  const w = buildSnapshot({ env }).repos[0].threads[0].workers[0];
  assert.equal(w.cooldown.class, 'quota');
});

test('readableOutput unwraps claude JSON and leaves other output alone', () => {
  assert.equal(readableOutput('claude', JSON.stringify({ result: 'hi', usage: {} })), 'hi\n');
  assert.equal(readableOutput('claude', JSON.stringify({ is_error: true, result: 'boom' })), '[error] boom\n');
  assert.equal(readableOutput('claude', '{broken'), '{broken');
  assert.equal(readableOutput('codex', '{"a":1}'), '{"a":1}');
});

test('readableOutput falls back to the raw text when result is not a string', () => {
  const raw = JSON.stringify({ result: { a: 1 } });
  assert.equal(readableOutput('claude', raw), raw);
});

test('a spawn failure lands in the transcript as stderr', async () => {
  const repo = tmp('aw-dash-repo-');
  git(['init', '-q', '-b', 'main'], { cwd: repo });
  writeFileSync(join(repo, 'a.txt'), '1\n');
  git(['add', '.'], { cwd: repo });
  git(['commit', '-q', '-m', 'i'], { cwd: repo });
  const profile = { id: 'worker', family: 'claude', harness: 'claude', kind: 'native', healthKey: 'claude', fallbackProfileIds: [] };
  const registry = {
    selectProfile: ({ profiles }, id) => ({ profile: profiles.get(id), skipped: [] }),
    buildWorkerLaunch: (p, { cwd }) => ({ bin: '/nonexistent/aw-binary', args: [], cwd, stdin: null }),
    resolveLaunchEnv: (_p, env) => ({ ok: true, env }),
    recordProfileFailure: () => null, recordProfileSuccess() {}, pickCriticProfile: () => null, modelFamily: () => 'unknown',
  };
  const home = tmp('aw-dash-home-');
  await runSwarm({
    repo, threadId: 't', registry, profiles: new Map([['worker', profile]]), git: (a, o) => git(a, o),
    env: { ...process.env, AW_SWARM_HOME: home, AW_WORKER_HEALTH_FILE: join(home, 'h.json') }, guardOptions: guardOk, limitProbe: () => null,
    hardware: { perfCores: 10, availableRamBytes: 24 * 1024 ** 3, freeDiskBytes: 100 * 1024 ** 3 },
    wave1: [{ id: 'bad', profileId: 'worker', prompt: 'x' }], timeoutMs: 10_000,
  });
  assert.match(readFileSync(transcriptPath(repo, 't', 'bad'), 'utf8'), /\[stderr\] .*ENOENT/);
  assert.equal(readSwarmState(repo, 't').workers.bad.status, 'failed');
});

// ---------------------------------------------------------------- live transcript

test('a run writes a normalised, redacted events log that /api/events serves from an offset', async () => {
  const { repo, env } = await runFakeSwarm({ apiKey: 'test-key-value-0123456789', stream: true });
  const file = transcriptEventsPath(repo, 't', 'scout');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const lines = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines[0].kind, 'user', 'the brief comes first');
  assert.equal(lines[0].brief, true);
  assert.equal(lines.at(-1).kind, 'status');
  assert.doesNotMatch(readFileSync(file, 'utf8'), /sk-ant-api03/);
  const said = lines.find((l) => l.kind === 'assistant');
  assert.ok(said, 'the worker\'s assistant stream event reached the structured log');
  assert.match(said.text, /thinking aloud \[REDACTED\]/, 'its secret is masked in the structured log');
  const [r] = buildSnapshot({ env }).repos;
  const server = await createBoardServer({ env, pollMs: 60_000 });
  servers.push(server);
  const get = (path, auth = true) => fetch(`${server.url}${path}`, { headers: auth ? { cookie: `aw_board=${server.token}` } : {}, redirect: 'manual' });
  const q = `repo=${r.repoId}&thread=t&worker=scout`;
  assert.equal((await get(`/api/events?${q}`, false)).status, 401);
  const first = await (await get(`/api/events?${q}&offset=0`)).json();
  assert.equal(first.exists, true);
  assert.equal(first.events.length, lines.length);
  const rest = await (await get(`/api/events?${q}&offset=${first.next}`)).json();
  assert.deepEqual(rest.events, [], 'a caught-up viewer gets nothing new');
  assert.equal((await get(`/api/events?repo=${r.repoId}&thread=t&worker=..%2Fx`)).status, 400);
  assert.equal((await (await get(`/api/events?repo=${r.repoId}&thread=t&worker=nope`)).json()).exists, false);
  const outside = join(tmp(), 'secret.events.log');
  writeFileSync(outside, '{"kind":"note","text":"TOP-SECRET"}\n');
  symlinkSync(outside, transcriptEventsPath(repo, 't', 'evil'));
  assert.equal((await get(`/api/events?repo=${r.repoId}&thread=t&worker=evil`)).status, 404);
});

test('a PEM private key in a tool output is masked in the structured log the board serves', async () => {
  const { repo, env } = await runFakeSwarm({ apiKey: null });
  const body = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7FAKEFAKEFAKE';
  const pem = `-----BEGIN PRIVATE KEY-----\n${body}\nsecondline${body}\n-----END PRIVATE KEY-----`;
  const log = createEventLog({ file: transcriptEventsPath(repo, 't', 'pem'), secrets: [] });
  log.emit({ kind: 'tool', id: 'x', name: 'Bash', family: 'shell', title: 'Run command', input: 'cat key', status: 'ok', output: `before\n${pem}\nafter` });
  log.emit({ kind: 'tool', id: 'y', name: 'Bash', family: 'shell', title: 'Run command', input: 'cat key', status: 'ok', output: `cut\n-----BEGIN RSA PRIVATE KEY-----\n${body}` });
  log.end();
  const [r] = buildSnapshot({ env }).repos;
  const server = await createBoardServer({ env, pollMs: 60_000 });
  servers.push(server);
  const res = await fetch(`${server.url}/api/events?repo=${r.repoId}&thread=t&worker=pem&offset=0`, { headers: { cookie: `aw_board=${server.token}` } });
  const text = JSON.stringify(await res.json());
  assert.doesNotMatch(text, /MIIEv|FAKEFAKE|secondline|BEGIN [A-Z ]*PRIVATE KEY/);
  assert.match(text, /before\\n\[REDACTED\]\\nafter/, 'text around the block is kept');
});

test('only the named assets are served, behind the cookie, and scripts must come from the page origin', async () => {
  const { env } = await runFakeSwarm({ apiKey: null });
  const server = await createBoardServer({ env, pollMs: 60_000 });
  servers.push(server);
  const get = (path, auth = true) => fetch(`${server.url}${path}`, { headers: auth ? { cookie: `aw_board=${server.token}` } : {}, redirect: 'manual' });
  assert.equal((await get('/assets/board.js', false)).status, 401);
  assert.equal((await get('/assets/..%2Fswarm-board.html')).status, 404);
  assert.equal((await get('/assets/marked.LICENSE')).status, 404);
  const page = await get('/');
  const csp = page.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.doesNotMatch(csp, /script-src[^;]*unsafe/);
  assert.doesNotMatch(await page.text(), /<script(?![^>]*\bsrc=)/i, 'the page has no inline script');
  const js = await get('/assets/transcript-render.mjs');
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /text\/javascript/);
});

test('buildUsage prefers the limit the app reported during the run, as remaining percent', () => {
  const live = { source: 'claude rate_limit_event', windows: [{ id: 'five_hour', label: '5h', usedPct: 35, resetsAt: Date.UTC(2026, 11, 20) }, { id: 'bad', usedPct: null }] };
  const u = buildUsage({ profile: { harness: 'claude', family: 'claude' }, billing: { mode: 'subscription', plan: 'p' }, stdout: '', limitProbe: () => null, liveLimits: live });
  assert.equal(u.limit.source, 'claude rate_limit_event');
  assert.deepEqual(u.limit.windows.map((w) => [w.window, w.remainingPct, w.resetsAt]), [['5h', 65, '2026-12-20T00:00:00.000Z']]);
  assert.equal(u.limitNote, null);
});
