import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  HARNESSES, MODEL_FAMILIES, NATIVE_PROFILES, WORKER_PROFILE_SCHEMA, buildWorkerLaunch, loadRegistry, modelFamily,
  pickCriticProfile, probeOpenAiServer, readWorkerHealth, recordProfileFailure, recordProfileSuccess,
  resolveLaunchEnv, selectProfile, validateProfile, CAPABILITIES, checkOpencodeReadOnlyAgents, opencodeReadOnly,
  verifyOpencodeReadOnly, verifyReadOnly,
} from './lib/worker-registry.mjs';

const FORBIDDEN_FLAGS = ['--bare', '--setting-sources', '--restricted', '--ignore-user-config', '--ignore-rules'];
const NOW = new Date('2026-12-16T10:00:00Z');
const minutes = (n) => new Date(NOW.getTime() + n * 60_000);

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'aw-worker-registry-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const relayRaw = (extra = {}) => ({
  id: 'relay-a', kind: 'anthropic-relay', harness: 'claude', model: 'sonnet-x',
  baseUrl: 'https://relay.example.com/v1', apiKeyEnv: 'RELAY_KEY', ...extra,
});

test('constants', () => {
  assert.equal(WORKER_PROFILE_SCHEMA, 'aw.worker-profile.v1');
  assert.deepEqual([...HARNESSES], ['claude', 'codex', 'agy', 'cursor', 'copilot', 'opencode']);
  assert.deepEqual([...MODEL_FAMILIES], ['claude', 'openai', 'gemini', 'local', 'unknown']);
  assert.ok(Object.isFrozen(NATIVE_PROFILES));
  assert.deepEqual(Object.keys(NATIVE_PROFILES), [...HARNESSES]);
  assert.deepEqual(NATIVE_PROFILES.claude.fallbackProfileIds, ['codex', 'agy']);
  assert.deepEqual(NATIVE_PROFILES.agy.fallbackProfileIds, ['claude', 'codex']);
  assert.equal(NATIVE_PROFILES.cursor.healthKey, 'cursor');
});

test('modelFamily: model name first, harness default after', () => {
  const cases = [
    ['claude-opus-4', 'codex', 'claude'], ['sonnet', 'agy', 'claude'], ['haiku', 'cursor', 'claude'], ['fable', 'opencode', 'claude'],
    ['gpt-5', 'claude', 'openai'], ['codex-mini', 'cursor', 'openai'], ['o3', 'opencode', 'openai'],
    ['gemini-2', 'codex', 'gemini'], ['qwen3-coder', 'codex', 'local'], ['glm-4', 'claude', 'local'],
    ['deepseek-r1', 'opencode', 'local'], ['gemma', 'agy', 'local'],
    [null, 'claude', 'claude'], [null, 'codex', 'openai'], [null, 'agy', 'gemini'],
    [null, 'cursor', 'unknown'], ['mystery', 'copilot', 'unknown'], [null, 'opencode', 'unknown'],
  ];
  for (const [model, harness, family] of cases) assert.equal(modelFamily(model, harness), family, `${model}/${harness}`);
});

test('validateProfile accepts a relay and derives healthKey and family', () => {
  const result = validateProfile(relayRaw({ fallbackProfileIds: ['codex'] }));
  assert.equal(result.ok, true, result.errors.join());
  assert.equal(result.profile.healthKey, 'relay:relay.example.com');
  assert.equal(result.profile.family, 'claude');
  assert.deepEqual(result.profile.fallbackProfileIds, ['codex']);
});

test('validateProfile: a router harness without an explicit model is family unknown, whatever is declared', () => {
  for (const [harness, model] of [['copilot', null], ['copilot', 'auto'], ['cursor', 'AUTO'], ['opencode', null]]) {
    const result = validateProfile({ id: 'r', harness, ...(model ? { model } : {}), family: 'local' });
    assert.equal(result.ok, true, result.errors.join());
    assert.equal(result.profile.family, 'unknown', `${harness}/${model}`);
  }
  const explicit = validateProfile({ id: 'r', harness: 'copilot', model: 'claude-sonnet-4.5', family: 'claude' });
  assert.equal(explicit.profile.family, 'claude', 'an explicit model keeps its family');
  assert.equal(validateProfile({ id: 'r', harness: 'agy', family: 'gemini' }).profile.family, 'gemini', 'non-router harness unchanged');
  const registry = { profiles: new Map([['r', validateProfile({ id: 'r', harness: 'copilot', model: 'auto', family: 'local' }).profile]]) };
  assert.equal(selectProfile(registry, 'r', { excludeFamily: 'openai' }).profile, null, 'never a cross-family reviewer');
});

test('validateProfile accepts openai-local on loopback with a local healthKey', () => {
  const result = validateProfile({ id: 'mlx', kind: 'openai-local', harness: 'codex', model: 'qwen3-coder', baseUrl: 'http://127.0.0.1:8080/v1' });
  assert.equal(result.ok, true, result.errors.join());
  assert.equal(result.profile.healthKey, 'local:127.0.0.1:8080');
  assert.equal(result.profile.family, 'local');
});

test('validateProfile rejections', () => {
  const bad = (raw) => validateProfile(raw);
  const secret = bad(relayRaw({ apiKey: 'sk-supersecret' }));
  assert.equal(secret.ok, false);
  assert.match(secret.errors.join(), /secrets are never stored/);
  assert.doesNotMatch(secret.errors.join(), /supersecret/);
  assert.match(bad(relayRaw({ token: 'x' })).errors.join(), /secrets are never stored/);
  assert.equal(bad(relayRaw({ id: 'Bad Id' })).ok, false);
  assert.equal(bad(relayRaw({ id: '' })).ok, false);
  assert.equal(bad(relayRaw({ harness: 'vim' })).ok, false);
  assert.match(bad(relayRaw({ baseUrl: 'http://relay.example.com' })).errors.join(), /https/);
  const creds = bad(relayRaw({ baseUrl: 'https://user:hunter2@relay.example.com' }));
  assert.match(creds.errors.join(), /credentials/);
  assert.doesNotMatch(creds.errors.join(), /hunter2/);
  const { apiKeyEnv: _omit, ...noKey } = relayRaw();
  assert.match(bad(noKey).errors.join(), /apiKeyEnv/);
  assert.equal(bad(relayRaw({ apiKeyEnv: 'lower' })).ok, false);
  assert.equal(bad(relayRaw({ harness: 'codex' })).ok, false);
  assert.equal(bad({ id: 'x', kind: 'openai-local', harness: 'codex', baseUrl: 'https://api.example.com' }).ok, false);
  assert.equal(bad({ id: 'x', kind: 'openai-local', harness: 'claude', baseUrl: 'http://localhost:1' }).ok, false);
  assert.match(bad(relayRaw({ fallbackProfileIds: ['relay-a'] })).errors.join(), /itself/);
  assert.match(bad(relayRaw({ fallbackProfileIds: Array.from({ length: 9 }, (_, i) => `p${i}`) })).errors.join(), /more than 8/);
  assert.equal(bad(relayRaw({ fallbackProfileIds: ['Bad Id'] })).ok, false);
  assert.equal(bad(relayRaw({ model: '--bare' })).ok, false);
  assert.equal(bad(null).ok, false);
  assert.equal(bad([]).ok, false);
});

test('validateProfile allows http on every loopback form', () => {
  for (const host of ['127.0.0.1', 'localhost', '[::1]']) {
    const result = validateProfile({ id: 'l', kind: 'openai-local', harness: 'codex', baseUrl: `http://${host}:9000/v1` });
    assert.equal(result.ok, true, `${host}: ${result.errors.join()}`);
  }
});

test('loadRegistry: missing file gives natives only', async (t) => {
  const dir = await tempDir(t);
  const registry = loadRegistry({ file: join(dir, 'none.json'), env: {} });
  assert.deepEqual([...registry.profiles.keys()], [...HARNESSES]);
  assert.deepEqual(registry.errors, []);
});

test('loadRegistry: corrupt file collects an error and never throws', async (t) => {
  const dir = await tempDir(t);
  const file = join(dir, 'p.json');
  await writeFile(file, '{ not json');
  const registry = loadRegistry({ file, env: {} });
  assert.equal(registry.profiles.size, 6);
  assert.equal(registry.errors.length, 1);
  await writeFile(file, JSON.stringify({ version: 2, profiles: [] }));
  assert.equal(loadRegistry({ file, env: {} }).errors.length, 1);
});

test('loadRegistry: partially invalid file keeps valid entries and reports the rest', async (t) => {
  const dir = await tempDir(t);
  const file = join(dir, 'p.json');
  await writeFile(file, JSON.stringify({ version: 1, profiles: [relayRaw(), relayRaw({ id: 'broken', apiKey: 'sk-x' }), relayRaw(), 'junk'] }));
  const registry = loadRegistry({ file, env: {} });
  assert.ok(registry.profiles.has('relay-a'));
  assert.ok(!registry.profiles.has('broken'));
  assert.equal(registry.errors.length, 3); // secret field, duplicate, non-object
  assert.doesNotMatch(registry.errors.join(), /sk-x/);
});

test('loadRegistry: env var picks the file and a native id overrides the native', async (t) => {
  const dir = await tempDir(t);
  const file = join(dir, 'p.json');
  await writeFile(file, JSON.stringify({ version: 1, profiles: [{ id: 'claude', kind: 'native', harness: 'claude', model: 'opus', fallbackProfileIds: ['agy'] }] }));
  const registry = loadRegistry({ env: { AW_WORKER_PROFILES: file } });
  assert.equal(registry.profiles.get('claude').model, 'opus');
  assert.deepEqual(registry.profiles.get('claude').fallbackProfileIds, ['agy']);
  assert.equal(registry.profiles.get('codex').model, null);
  assert.deepEqual(registry.errors, []);
});

test('resolveLaunchEnv: relay sets base url and token, drops ANTHROPIC_API_KEY', () => {
  const profile = validateProfile(relayRaw()).profile;
  const result = resolveLaunchEnv(profile, { RELAY_KEY: 'relay-secret-value', ANTHROPIC_API_KEY: 'direct', PATH: '/bin', MNEMA_X: '1' });
  assert.equal(result.ok, true);
  assert.equal(result.env.ANTHROPIC_BASE_URL, 'https://relay.example.com/v1');
  assert.equal(result.env.ANTHROPIC_AUTH_TOKEN, 'relay-secret-value');
  assert.equal('ANTHROPIC_API_KEY' in result.env, false);
  assert.equal(result.env.AW_SWARM_WORKER, '1');
  assert.equal(result.env.MNEMA_X, '1');
  assert.equal('MNEMA_HOOKS_DISABLED' in result.env, false);
});

test('resolveLaunchEnv: missing or empty key names the variable and leaks no value', () => {
  const profile = validateProfile(relayRaw()).profile;
  for (const env of [{}, { RELAY_KEY: '' }]) {
    const result = resolveLaunchEnv(profile, { ...env, OTHER_SECRET: 'topsecret' });
    assert.equal(result.ok, false);
    assert.match(result.error, /missing_api_key/);
    assert.match(result.error, /RELAY_KEY/);
    assert.doesNotMatch(result.error, /topsecret/);
  }
});

test('resolveLaunchEnv: native keeps the environment, strips guard-disable names, never adds MNEMA_HOOKS_DISABLED', () => {
  const result = resolveLaunchEnv(NATIVE_PROFILES.codex, { ANTHROPIC_API_KEY: 'k', AW_VM_GUARD_DISABLED: '1', AW_RTK_DISABLED: '1' });
  assert.equal(result.env.ANTHROPIC_API_KEY, 'k');
  assert.equal('AW_VM_GUARD_DISABLED' in result.env, false);
  assert.equal('AW_RTK_DISABLED' in result.env, false);
  assert.equal(result.env.AW_SWARM_WORKER, '1');
  assert.equal('MNEMA_HOOKS_DISABLED' in result.env, false);
});

test('resolveLaunchEnv: openai-local forwards the optional key as AW_LOCAL_API_KEY', () => {
  const profile = validateProfile({ id: 'l', kind: 'openai-local', harness: 'codex', baseUrl: 'http://localhost:1', apiKeyEnv: 'LOCAL_KEY' }).profile;
  assert.equal(resolveLaunchEnv(profile, { LOCAL_KEY: 'v' }).env.AW_LOCAL_API_KEY, 'v');
  assert.equal(resolveLaunchEnv(profile, {}).ok, true);
});

test('buildWorkerLaunch: claude read-only and write use stdin', () => {
  const ro = buildWorkerLaunch(NATIVE_PROFILES.claude, { prompt: 'hi', cwd: '/w', readOnly: true });
  assert.equal(ro.bin, 'claude');
  assert.equal(ro.stdin, 'hi');
  assert.equal(ro.cwd, '/w');
  assert.ok(!ro.args.includes('hi'));
  assert.deepEqual(ro.args.slice(0, 3), ['-p', '--output-format', 'json']);
  assert.ok(ro.args.join(' ').includes('--tools Read,Grep,Glob --permission-mode plan'));
  const rw = buildWorkerLaunch({ ...NATIVE_PROFILES.claude, model: 'opus' }, { prompt: 'hi', cwd: '/w', readOnly: false });
  assert.ok(rw.args.join(' ').includes('--model opus'));
  assert.ok(rw.args.join(' ').includes('--permission-mode acceptEdits'));
  assert.ok(rw.args.includes('--tools') && !rw.args.join(' ').includes('Bash'));
});

test('buildWorkerLaunch: codex exec with sandbox, output file and local provider', () => {
  const ro = buildWorkerLaunch(NATIVE_PROFILES.codex, { prompt: 'p', cwd: '/w', readOnly: true, outputFile: '/o.txt' });
  assert.deepEqual(ro.args, ['exec', '--json', '--skip-git-repo-check', '-C', '/w', '-s', 'read-only', '-o', '/o.txt', '-']);
  assert.equal(ro.stdin, 'p');
  const local = validateProfile({ id: 'l', kind: 'openai-local', harness: 'codex', model: 'qwen3', baseUrl: 'http://127.0.0.1:8080/v1' }).profile;
  const rw = buildWorkerLaunch(local, { prompt: 'p', cwd: '/w', readOnly: false });
  assert.ok(rw.args.join(' ').includes('-m qwen3 -s workspace-write'));
  assert.ok(rw.args.includes('model_provider="aw_local"'));
  assert.ok(rw.args.includes('model_providers.aw_local.base_url="http://127.0.0.1:8080/v1"'));
  assert.equal(rw.args.at(-1), '-');
});

test('buildWorkerLaunch: agy, cursor, copilot, opencode put the prompt in argv', () => {
  const agy = buildWorkerLaunch({ ...NATIVE_PROFILES.agy, model: 'gemini-2' }, { prompt: 'q', cwd: '/w', readOnly: true });
  assert.deepEqual(agy.args, ['-p', 'q', '--output-format', 'json', '--model', 'gemini-2', '--mode', 'plan']);
  assert.equal(agy.stdin, null);
  assert.ok(buildWorkerLaunch(NATIVE_PROFILES.agy, { prompt: 'q', cwd: '/w', readOnly: false }).args.includes('accept-edits'));

  const cursorRo = buildWorkerLaunch(NATIVE_PROFILES.cursor, { prompt: 'q', cwd: '/w', readOnly: true });
  assert.equal(cursorRo.bin, 'cursor-agent');
  assert.deepEqual(cursorRo.args, ['-p', 'q', '--output-format', 'json', '--workspace', '/w', '--mode', 'plan']);
  // Only an isolated read-only run (the critic's empty scratch dir) trusts its folder; a reader elsewhere never does.
  const cursorCritic = buildWorkerLaunch(NATIVE_PROFILES.cursor, { prompt: 'q', cwd: '/scratch', readOnly: true, isolated: true });
  assert.deepEqual(cursorCritic.args, ['-p', 'q', '--output-format', 'json', '--workspace', '/scratch', '--mode', 'plan', '--trust']);
  assert.ok(!buildWorkerLaunch(NATIVE_PROFILES.cursor, { prompt: 'q', cwd: '/w', readOnly: false, isolated: true }).args.includes('--trust'));
  assert.ok(buildWorkerLaunch(NATIVE_PROFILES.cursor, { prompt: 'q', cwd: '/w', readOnly: false }).args.includes('--force'));

  const copRo = buildWorkerLaunch(NATIVE_PROFILES.copilot, { prompt: 'q', cwd: '/w', readOnly: true });
  assert.deepEqual(copRo.args, ['-p', 'q', '--output-format', 'json', '-C', '/w', '--no-ask-user', '--deny-tool', 'write', '--deny-tool', 'shell']);
  assert.ok(buildWorkerLaunch(NATIVE_PROFILES.copilot, { prompt: 'q', cwd: '/w', readOnly: false }).args.includes('--allow-all-tools'));

  const ocRo = buildWorkerLaunch(NATIVE_PROFILES.opencode, { prompt: '-dash', cwd: '/w', readOnly: true });
  const agent = opencodeReadOnly().agent;
  assert.deepEqual(ocRo.args, ['run', '--standalone', '--format', 'json', '--agent', agent, '--', '-dash']);
  assert.equal(ocRo.env.OPENCODE_CONFIG_CONTENT, opencodeReadOnly().content);
  assert.ok(!ocRo.args.includes('--auto') && !ocRo.args.includes('plan'));
  assert.ok(buildWorkerLaunch(NATIVE_PROFILES.opencode, { prompt: 'q', cwd: '/w', readOnly: false }).args.includes('--auto'));
});

test('buildWorkerLaunch: never passes flags that skip user settings or hooks', () => {
  for (const harness of HARNESSES) {
    for (const readOnly of [true, false]) {
      const launch = buildWorkerLaunch(NATIVE_PROFILES[harness], { prompt: 'p', cwd: '/w', readOnly, outputFile: '/o' });
      for (const flag of FORBIDDEN_FLAGS) assert.ok(!launch.args.includes(flag), `${harness} ${flag}`);
    }
  }
});

test('buildWorkerLaunch: long argv prompt throws, stdin prompt does not; bad input throws', () => {
  const long = 'x'.repeat(100_001);
  assert.throws(() => buildWorkerLaunch(NATIVE_PROFILES.agy, { prompt: long, cwd: '/w' }), /prompt_too_long/);
  assert.throws(() => buildWorkerLaunch(NATIVE_PROFILES.opencode, { prompt: long, cwd: '/w' }), /prompt_too_long/);
  assert.equal(buildWorkerLaunch(NATIVE_PROFILES.claude, { prompt: long, cwd: '/w' }).stdin.length, long.length);
  assert.equal(buildWorkerLaunch(NATIVE_PROFILES.codex, { prompt: long, cwd: '/w' }).stdin.length, long.length);
  assert.throws(() => buildWorkerLaunch(NATIVE_PROFILES.claude, { cwd: '/w' }), /prompt_required/);
});

// ---- health store

const quota = { status: 429, stderr: 'usage limit reached, try again in 30 minutes' };

test('health: quota cools down with reset time from the message and file mode 0600', async (t) => {
  const file = join(await tempDir(t), 'sub', 'health.json');
  const entry = recordProfileFailure(file, NATIVE_PROFILES.claude, quota, NOW);
  assert.equal(entry.state, 'unavailable');
  assert.equal(entry.class, 'quota');
  assert.equal(entry.failures, 1);
  assert.equal(entry.until, '2026-12-16T10:30:00Z');
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  const health = readWorkerHealth(file);
  assert.equal(health.version, 1);
  assert.equal(health.providers.claude.class, 'quota');
});

test('health: exponential backoff grows across consecutive failures, including after expiry within 6h', async (t) => {
  const file = join(await tempDir(t), 'h.json');
  const bare = { status: 429 };
  const first = recordProfileFailure(file, NATIVE_PROFILES.codex, bare, NOW);
  assert.equal(first.class, 'quota'); // bare 429 still cools down
  assert.equal(first.until, '2026-12-16T10:01:00Z');
  const second = recordProfileFailure(file, NATIVE_PROFILES.codex, bare, minutes(0.5));
  assert.equal(second.failures, 2);
  assert.equal(Date.parse(second.until) - minutes(0.5).getTime(), 2 * 60_000);
  // after the cooldown expired but inside the 6 h window the streak continues
  const later = minutes(60);
  const third = recordProfileFailure(file, NATIVE_PROFILES.codex, bare, later);
  assert.equal(third.failures, 3);
  assert.equal(Date.parse(third.until) - later.getTime(), 4 * 60_000);
  // past 6 h the streak resets
  const reset = recordProfileFailure(file, NATIVE_PROFILES.codex, bare, minutes(60 + 4 + 361));
  assert.equal(reset.failures, 1);
});

test('health: failing cools down only on the second failure in a row; timeout and other never do', async (t) => {
  const file = join(await tempDir(t), 'h.json');
  const failing = { exitCode: 1, stderr: 'boom' };
  assert.equal(recordProfileFailure(file, NATIVE_PROFILES.agy, failing, NOW), null);
  const second = recordProfileFailure(file, NATIVE_PROFILES.agy, failing, minutes(1));
  assert.equal(second.class, 'failing');
  assert.equal(second.state, 'unavailable');
  assert.equal(recordProfileFailure(file, NATIVE_PROFILES.cursor, { error: 'request timed out' }, NOW), null);
  assert.equal(recordProfileFailure(file, NATIVE_PROFILES.cursor, { error: 'malformed answer' }, NOW), null);
  assert.ok(!('cursor' in readWorkerHealth(file).providers));
});

test('health: an observed (not yet cooling) entry does not block selection', async (t) => {
  const file = join(await tempDir(t), 'h.json');
  recordProfileFailure(file, NATIVE_PROFILES.agy, { exitCode: 2 }, NOW);
  const registry = loadRegistry({ file: join(tmpdir(), 'aw-none-' + process.pid), env: {} });
  assert.equal(selectProfile(registry, 'agy', { health: readWorkerHealth(file), now: NOW }).profile.id, 'agy');
});

test('health: success clears the entry; corrupt file reads empty', async (t) => {
  const file = join(await tempDir(t), 'h.json');
  recordProfileFailure(file, NATIVE_PROFILES.claude, quota, NOW);
  recordProfileFailure(file, NATIVE_PROFILES.codex, quota, NOW);
  recordProfileSuccess(file, NATIVE_PROFILES.claude, NOW);
  const providers = readWorkerHealth(file).providers;
  assert.ok(!('claude' in providers));
  assert.ok('codex' in providers);
  await writeFile(file, '{{{');
  assert.deepEqual(readWorkerHealth(file), { version: 1, providers: {} });
  assert.deepEqual(readWorkerHealth(join(file, 'missing')), { version: 1, providers: {} });
  assert.doesNotThrow(() => recordProfileFailure(file, NATIVE_PROFILES.claude, quota, NOW));
  assert.match(await readFile(file, 'utf8'), /"claude"/);
});

test('health: relay profiles use their own health key and redact secrets in reason', async (t) => {
  const file = join(await tempDir(t), 'h.json');
  const relay = validateProfile(relayRaw()).profile;
  const entry = recordProfileFailure(file, relay, { status: 429, stderr: 'rate limit exceeded for key sk-abcdefghijklmnopqrstuvwxyz123456' }, NOW);
  assert.ok(entry);
  assert.ok('relay:relay.example.com' in readWorkerHealth(file).providers);
  assert.doesNotMatch(entry.reason, /sk-abcdefghijklmnopqrstuvwxyz123456/);
});

// ---- selection

const registryWith = (...raws) => {
  const registry = loadRegistry({ file: join(tmpdir(), `aw-none-${process.pid}`), env: {} });
  for (const raw of raws) {
    const { profile } = validateProfile(raw);
    registry.profiles.set(profile.id, profile);
  }
  return registry;
};
const coolDown = (...ids) => ({
  version: 1,
  providers: Object.fromEntries(ids.map((id) => [id, { state: 'unavailable', class: 'quota', reason: 'r', since: 'x', until: minutes(30).toISOString(), failures: 1 }])),
});

test('selectProfile: preferred when available', () => {
  const result = selectProfile(registryWith(), 'claude', { health: coolDown(), now: NOW });
  assert.equal(result.profile.id, 'claude');
  assert.deepEqual(result.skipped, []);
});

test('selectProfile: fallback order and skipped reasons', () => {
  const registry = registryWith();
  const result = selectProfile(registry, 'claude', { health: coolDown('claude', 'codex'), now: NOW });
  assert.equal(result.profile.id, 'agy');
  assert.deepEqual(result.skipped.map((s) => [s.id, s.reason]), [['claude', 'unavailable'], ['codex', 'unavailable']]);
  assert.ok(result.skipped[0].until);
  const none = selectProfile(registry, 'claude', { health: coolDown('claude', 'codex', 'agy'), now: NOW });
  assert.equal(none.profile, null);
  assert.equal(none.skipped.length, 3);
});

test('selectProfile: fallbacks are depth-first and cycle safe', () => {
  const registry = registryWith(
    { id: 'a', kind: 'native', harness: 'cursor', fallbackProfileIds: ['b', 'c'] },
    { id: 'b', kind: 'native', harness: 'copilot', fallbackProfileIds: ['d', 'a'] },
    { id: 'c', kind: 'native', harness: 'opencode', fallbackProfileIds: ['a'] },
    { id: 'd', kind: 'native', harness: 'agy', fallbackProfileIds: ['a', 'b'] },
  );
  const health = coolDown('a', 'b', 'c');
  assert.equal(selectProfile(registry, 'a', { health, now: NOW }).profile.id, 'd');
  const all = selectProfile(registry, 'a', { health: coolDown('a', 'b', 'c', 'd'), now: NOW });
  assert.equal(all.profile, null);
  assert.deepEqual(all.skipped.map((s) => s.id), ['a', 'b', 'd', 'c']);
});

test('selectProfile: missing preferred and missing fallback ids are reported', () => {
  const registry = registryWith({ id: 'a', kind: 'native', harness: 'cursor', fallbackProfileIds: ['ghost', 'claude'] });
  const result = selectProfile(registry, 'a', { health: coolDown('a'), now: NOW });
  assert.equal(result.profile.id, 'claude');
  assert.deepEqual(result.skipped.map((s) => [s.id, s.reason]), [['a', 'unavailable'], ['ghost', 'missing']]);
  assert.deepEqual(selectProfile(registry, 'nope').skipped, [{ id: 'nope', reason: 'missing' }]);
});

test('selectProfile: excludeFamily rejects the same family and unknown, and validates its argument', () => {
  const registry = registryWith();
  const result = selectProfile(registry, 'claude', { excludeFamily: 'claude' });
  assert.equal(result.profile.id, 'codex');
  assert.deepEqual(result.skipped.map((s) => [s.id, s.reason]), [['claude', 'same_family']]);
  const unknown = selectProfile(registry, 'cursor', { excludeFamily: 'openai' });
  assert.equal(unknown.profile.id, 'claude');
  assert.deepEqual(unknown.skipped.map((s) => [s.id, s.reason]), [['cursor', 'unknown_family']]);
  assert.throws(() => selectProfile(registry, 'claude', { excludeFamily: 'martian' }), /unknown_family_name/);
});

test('selectProfile: requireReadOnlyHarness skips opencode', () => {
  const result = selectProfile(registryWith(), 'opencode', { requireReadOnlyHarness: true });
  assert.equal(result.profile.id, 'claude');
  assert.equal(result.skipped[0].reason, 'no_read_only');
});

test('pickCriticProfile matrix', () => {
  const registry = registryWith();
  const pick = (family, health = coolDown()) => pickCriticProfile(registry, family, { health, now: NOW })?.id ?? null;
  assert.equal(pick('claude'), 'codex');
  assert.equal(pick('openai'), 'claude');
  assert.equal(pick('gemini'), 'claude');
  assert.equal(pick('local'), 'claude');
  assert.equal(pick('unknown'), 'claude');
  assert.equal(pick('claude', coolDown('codex')), 'agy');
  assert.equal(pick('openai', coolDown('claude')), 'agy');
  assert.equal(pick('gemini', coolDown('claude')), 'codex');
  assert.equal(pick('claude', coolDown('codex', 'agy')), null);
  assert.equal(pick('unknown', coolDown('claude', 'codex')), null);
});

test('pickCriticProfile never returns the worker family, even after an override', () => {
  const registry = registryWith({ id: 'codex', kind: 'native', harness: 'codex', model: 'claude-opus' });
  assert.equal(pickCriticProfile(registry, 'claude', { now: NOW }).id, 'agy');
});

// ---- probe

const okFetch = (body, status = 200) => async () => ({ ok: status < 400, status, json: async () => body });

test('probeOpenAiServer lists model ids', async () => {
  let called;
  const fetchImpl = async (url, init) => { called = [url, init]; return { ok: true, status: 200, json: async () => ({ data: [{ id: 'm1' }, { id: 'm2' }, { nope: 1 }] }) }; };
  const result = await probeOpenAiServer('http://127.0.0.1:8080/v1/', { fetchImpl });
  assert.deepEqual(result, { ok: true, models: ['m1', 'm2'] });
  assert.equal(called[0], 'http://127.0.0.1:8080/v1/models');
  assert.ok(called[1].signal);
});

test('probeOpenAiServer refuses non-loopback without calling fetch', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return {}; };
  for (const url of ['https://api.example.com/v1', 'http://10.0.0.5:8080', 'not a url', '']) {
    assert.equal((await probeOpenAiServer(url, { fetchImpl })).ok, false);
  }
  assert.equal(calls, 0);
});

test('probeOpenAiServer times out, even when fetch ignores the abort signal', async () => {
  const hang = () => new Promise(() => {});
  const started = Date.now();
  const result = await probeOpenAiServer('http://localhost:1/v1', { fetchImpl: hang, timeoutMs: 30 });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'timeout');
  assert.ok(Date.now() - started < 2000);
});

test('probeOpenAiServer: bad JSON, bad shape, http error and thrown fetch all give ok:false', async () => {
  const badJson = async () => ({ ok: true, status: 200, json: async () => JSON.parse('{oops') });
  assert.equal((await probeOpenAiServer('http://localhost:1', { fetchImpl: badJson })).ok, false);
  assert.equal((await probeOpenAiServer('http://localhost:1', { fetchImpl: okFetch({ models: [] }) })).ok, false);
  assert.equal((await probeOpenAiServer('http://localhost:1', { fetchImpl: okFetch({}, 500) })).ok, false);
  const throws = async () => { throw new Error('ECONNREFUSED'); };
  assert.deepEqual((await probeOpenAiServer('http://localhost:1', { fetchImpl: throws })).models, []);
});

test('openai-local codex launch names the key variable only when the profile has one', () => {
  const withKey = validateProfile({ id: 'lms', kind: 'openai-local', harness: 'codex', baseUrl: 'http://127.0.0.1:1234/v1', apiKeyEnv: 'LMSTUDIO_KEY' }).profile;
  const without = validateProfile({ id: 'lms2', kind: 'openai-local', harness: 'codex', baseUrl: 'http://127.0.0.1:1234/v1' }).profile;
  const keyed = buildWorkerLaunch(withKey, { prompt: 'p', cwd: '/tmp/x' }).args.join(' ');
  assert.match(keyed, /model_providers\.aw_local\.env_key="AW_LOCAL_API_KEY"/);
  assert.doesNotMatch(keyed, /LMSTUDIO_KEY/, 'the user variable name stays out of argv; resolveLaunchEnv copies it');
  assert.doesNotMatch(buildWorkerLaunch(without, { prompt: 'p', cwd: '/tmp/x' }).args.join(' '), /env_key/);
});

test('selectProfile requireSandboxedWriter skips harnesses that do not confine writes', () => {
  const registry = { profiles: new Map(Object.entries(NATIVE_PROFILES)) };
  const agy = selectProfile(registry, 'agy', { requireSandboxedWriter: true });
  assert.equal(agy.profile.harness, 'claude');
  assert.ok(agy.skipped.some((s) => s.id === 'agy' && s.reason === 'unsandboxed_writer'));
  assert.equal(selectProfile(registry, 'cursor', { requireSandboxedWriter: true }).profile.harness, 'claude');
  assert.equal(selectProfile(registry, 'agy').profile.id, 'agy');
});

test('sandboxedWriter is set on claude, codex, relay and local profiles only', () => {
  assert.equal(NATIVE_PROFILES.claude.sandboxedWriter, true);
  assert.equal(NATIVE_PROFILES.codex.sandboxedWriter, true);
  assert.notEqual(NATIVE_PROFILES.agy.sandboxedWriter, true);
  assert.equal(validateProfile(relayRaw()).profile.sandboxedWriter, true);
  const local = validateProfile({ id: 'loc', kind: 'openai-local', harness: 'codex', model: 'm', baseUrl: 'http://127.0.0.1:1234/v1' });
  assert.equal(local.profile.sandboxedWriter, true);
});

test('codex exec always skips the git repo check', () => {
  for (const readOnly of [true, false]) {
    const l = buildWorkerLaunch(NATIVE_PROFILES.codex, { prompt: 'p', cwd: '/w', readOnly });
    assert.ok(l.args.includes('--skip-git-repo-check'));
  }
});

test('argv prompts that start with a dash are prefixed so they cannot parse as flags', () => {
  for (const h of ['agy', 'cursor', 'copilot']) {
    const l = buildWorkerLaunch(NATIVE_PROFILES[h], { prompt: '  --help me', cwd: '/w' });
    assert.equal(l.args[l.args.indexOf('-p') + 1], 'Task:   --help me');
  }
  const plain = buildWorkerLaunch(NATIVE_PROFILES.agy, { prompt: 'fine', cwd: '/w' });
  assert.equal(plain.args[1], 'fine');
});

test('claude launches never allow Bash; writers get edit tools only', () => {
  for (const readOnly of [true, false]) {
    const args = buildWorkerLaunch(NATIVE_PROFILES.claude, { prompt: 'p', cwd: '/tmp/x', readOnly }).args;
    const tools = args[args.indexOf('--tools') + 1];
    assert.ok(tools, `--tools present (readOnly=${readOnly})`);
    assert.ok(!tools.split(',').includes('Bash'));
    if (readOnly) assert.equal(tools, 'Read,Grep,Glob');
    else assert.equal(tools, 'Read,Grep,Glob,Edit,Write,MultiEdit,NotebookEdit');
  }
});

test('selectProfile requireSandboxedReader keeps only claude and codex style harnesses', () => {
  const registry = { profiles: new Map(Object.entries(NATIVE_PROFILES)) };
  for (const id of ['cursor', 'agy', 'copilot']) {
    const sel = selectProfile(registry, id, { requireSandboxedReader: true });
    assert.equal(sel.profile.harness, 'claude', id);
    assert.ok(sel.skipped.some((s) => s.id === id && s.reason === 'unsandboxed_reader'));
  }
  assert.equal(NATIVE_PROFILES.claude.sandboxedReader, true);
  assert.equal(NATIVE_PROFILES.codex.sandboxedReader, true);
  assert.notEqual(NATIVE_PROFILES.cursor.sandboxedReader, true);
  assert.equal(validateProfile(relayRaw()).profile.sandboxedReader, true);
  const local = validateProfile({ id: 'loc', kind: 'openai-local', harness: 'codex', model: 'm', baseUrl: 'http://127.0.0.1:1234/v1' });
  assert.equal(local.profile.sandboxedReader, true);
});

// ---- tiers

test('validateProfile: optional tier, invalid value rejected', () => {
  assert.equal(validateProfile(relayRaw()).profile.tier, undefined);
  assert.equal(validateProfile(relayRaw({ tier: 'deep' })).profile.tier, 'deep');
  const bad = validateProfile(relayRaw({ tier: 'huge' }));
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join(), /tier must be one of deep, standard, fast/);
});

test('selectProfile by tier: healthy profile of that tier, never another tier', () => {
  const registry = registryWith(
    { id: 'claude', kind: 'native', harness: 'claude', tier: 'standard', fallbackProfileIds: ['codex'] },
    { id: 'codex', kind: 'native', harness: 'codex', tier: 'deep' },
    { id: 'agy', kind: 'native', harness: 'agy', tier: 'deep' },
  );
  assert.equal(selectProfile(registry, undefined, { tier: 'standard', now: NOW }).profile.id, 'claude');
  assert.equal(selectProfile(registry, undefined, { tier: 'deep', now: NOW }).profile.id, 'codex');
  assert.equal(selectProfile(registry, undefined, { tier: 'deep', health: coolDown('codex'), now: NOW }).profile.id, 'agy');
  // the only standard profile is cooling down: its deep fallback must not be used silently
  const cooled = selectProfile(registry, undefined, { tier: 'standard', health: coolDown('claude'), now: NOW });
  assert.equal(cooled.profile, null);
  assert.notEqual(cooled.reason, 'no_profile_for_tier');
  const none = selectProfile(registry, undefined, { tier: 'fast', now: NOW });
  assert.equal(none.profile, null);
  assert.equal(none.reason, 'no_profile_for_tier');
  // profileId wins over tier
  assert.equal(selectProfile(registry, 'claude', { tier: 'deep', now: NOW }).profile.id, 'claude');
});

test('pickCriticProfile prefers a cross-family deep profile, else any healthy cross-family', () => {
  const base = { id: 'claude', kind: 'native', harness: 'claude' };
  const registry = registryWith(base, { id: 'codex', kind: 'native', harness: 'codex' }, { id: 'agy', kind: 'native', harness: 'agy', tier: 'deep' });
  assert.equal(pickCriticProfile(registry, 'claude', { now: NOW }).id, 'agy');
  assert.equal(pickCriticProfile(registry, 'claude', { health: coolDown('agy'), now: NOW }).id, 'codex');
  // a deep profile of the worker's own family is never chosen
  const own = registryWith({ ...base, tier: 'deep' }, { id: 'codex', kind: 'native', harness: 'codex' });
  assert.equal(pickCriticProfile(own, 'claude', { now: NOW }).id, 'codex');
  // no deep profile at all: unchanged
  assert.equal(pickCriticProfile(registryWith(base, { id: 'codex', kind: 'native', harness: 'codex' }), 'claude', { now: NOW }).id, 'codex');
});

// ---- configurable capabilities

const ocRaw = (extra = {}) => ({ id: 'oc-ro', harness: 'opencode', model: 'nano-gpt/deepseek/deepseek-v4.1-flash-1214:thinking', readOnly: true, ...extra });
const caps = (profile) => Object.fromEntries(CAPABILITIES.map((key) => [key, profile[key]]));

test('capabilities: built-in defaults are unchanged and opencode stays refused', () => {
  assert.deepEqual(CAPABILITIES, ['readOnly', 'sandboxedReader', 'sandboxedWriter']);
  assert.deepEqual(caps(NATIVE_PROFILES.claude), { readOnly: true, sandboxedReader: true, sandboxedWriter: true });
  assert.deepEqual(caps(NATIVE_PROFILES.codex), { readOnly: true, sandboxedReader: true, sandboxedWriter: true });
  for (const id of ['agy', 'cursor', 'copilot']) assert.deepEqual(caps(NATIVE_PROFILES[id]), { readOnly: true, sandboxedReader: false, sandboxedWriter: false }, id);
  assert.deepEqual(caps(NATIVE_PROFILES.opencode), { readOnly: false, sandboxedReader: false, sandboxedWriter: false });
  const verifyReadOnly = () => ({ ok: true });
  const sel = selectProfile(registryWith(), 'opencode', { requireReadOnlyHarness: true, verifyReadOnly });
  assert.equal(sel.profile.id, 'claude');
  assert.equal(sel.skipped[0].reason, 'no_read_only');
  const user = validateProfile({ id: 'oc-plain', harness: 'opencode' });
  assert.deepEqual(caps(user.profile), { readOnly: false, sandboxedReader: false, sandboxedWriter: false });
});

test('capabilities: a declared opencode read-only profile is accepted without attestation', () => {
  const result = validateProfile(ocRaw({ sandboxedReader: true, tier: 'fast' }));
  assert.equal(result.ok, true, result.errors.join('; '));
  assert.deepEqual(caps(result.profile), { readOnly: true, sandboxedReader: true, sandboxedWriter: false });
  assert.equal(result.profile.attest, undefined);
  // "nano-gpt" matches the openai name pattern, so a profile like this should declare its family.
  assert.equal(result.profile.family, 'openai');
  assert.equal(validateProfile(ocRaw({ family: 'local' })).profile.family, 'local');
  // "nano-gpt" matches the openai name pattern, so a profile like this should declare its family.
  assert.equal(result.profile.family, 'openai');
  assert.equal(validateProfile(ocRaw({ family: 'local' })).profile.family, 'local');
});

test('capabilities: raising one that cannot be enforced needs attest, and attest must match', () => {
  const refused = validateProfile({ id: 'oc-w', harness: 'opencode', sandboxedWriter: true });
  assert.equal(refused.ok, false);
  assert.match(refused.errors.join(';'), /sandboxedWriter on harness opencode cannot be enforced.*attest\.sandboxedWriter/);
  const attested = validateProfile({ id: 'oc-w', harness: 'opencode', sandboxedWriter: true, attest: { sandboxedWriter: true } });
  assert.equal(attested.ok, true);
  assert.deepEqual(attested.profile.attest, { sandboxedWriter: true });
  const cursor = validateProfile({ id: 'cur', harness: 'cursor', sandboxedReader: true });
  assert.equal(cursor.ok, false);
  assert.equal(validateProfile({ id: 'cur', harness: 'cursor', sandboxedReader: true, attest: { sandboxedReader: true } }).ok, true);
  // attesting something that is not raised is an error; lowering needs nothing
  assert.equal(validateProfile({ id: 'cl', harness: 'claude', attest: { readOnly: true } }).ok, false);
  assert.equal(validateProfile({ id: 'cl', harness: 'claude', sandboxedWriter: false }).profile.sandboxedWriter, false);
});

test('capabilities: invalid values are rejected', () => {
  for (const [extra, pattern] of [
    [{ readOnly: 'yes' }, /readOnly must be true or false/],
    [{ sandboxedReader: 1 }, /sandboxedReader must be true or false/],
    [{ attest: [] }, /attest must be an object/],
    [{ attest: { bogus: true } }, /attest.bogus is not a capability/],
    [{ sandboxedWriter: true, attest: { sandboxedWriter: 'true' } }, /attest.sandboxedWriter must be true or false/],
    [{ readOnly: false, sandboxedReader: true }, /sandboxedReader requires readOnly/],
    [{ critic: 'yes' }, /critic must be true or false/],
    [{ readOnly: false, critic: true }, /critic requires readOnly/],
  ]) {
    const result = validateProfile(ocRaw(extra));
    assert.equal(result.ok, false, JSON.stringify(extra));
    assert.match(result.errors.join(';'), pattern, JSON.stringify(extra));
  }
});

test('opencode read-only launch: enforced agent and env, never --auto; writers keep --auto', () => {
  const profile = validateProfile(ocRaw()).profile;
  const launch = buildWorkerLaunch(profile, { prompt: 'look', cwd: '/w', readOnly: true });
  const { agent, content } = opencodeReadOnly();
  assert.ok(launch.args.includes('--standalone'));
  assert.equal(launch.args[launch.args.indexOf('--agent') + 1], agent);
  assert.ok(!launch.args.includes('--auto'));
  assert.deepEqual(launch.args.slice(launch.args.indexOf('-m')), ['-m', profile.model, '--agent', agent, '--', 'look']);
  const config = JSON.parse(launch.env.OPENCODE_CONFIG_CONTENT);
  assert.equal(content, launch.env.OPENCODE_CONFIG_CONTENT);
  assert.equal(config.agent[agent].permission['*'], 'deny');
  assert.equal(config.agent[agent].permission.edit, undefined);
  const writer = buildWorkerLaunch(profile, { prompt: 'go', cwd: '/w', readOnly: false });
  assert.ok(writer.args.includes('--auto'));
  assert.equal(writer.env, undefined);
});

const goodAgent = (id) => ({ id, permissions: [
  { action: '*', resource: '*', effect: 'allow' }, { action: 'read', resource: '*.env', effect: 'ask' },
  { action: '*', resource: '*', effect: 'deny' }, { action: 'read', resource: '*', effect: 'allow' },
  { action: 'read', resource: '*.env', effect: 'deny' }, { action: 'read', resource: '*.env.*', effect: 'deny' },
  { action: 'glob', resource: '*', effect: 'allow' }, { action: 'grep', resource: '*', effect: 'allow' }, { action: 'list', resource: '*', effect: 'allow' },
] });

test('checkOpencodeReadOnlyAgents: passes the deny-by-default agent, refuses anything looser', () => {
  const id = 'aw-x';
  assert.deepEqual(checkOpencodeReadOnlyAgents([goodAgent(id)], id), { ok: true });
  assert.equal(checkOpencodeReadOnlyAgents([], id).ok, false);
  assert.equal(checkOpencodeReadOnlyAgents('nope', id).ok, false);
  const withRule = (rule) => { const agent = goodAgent(id); agent.permissions.push(rule); return [agent]; };
  assert.match(checkOpencodeReadOnlyAgents(withRule({ action: 'shell', resource: '*', effect: 'allow' }), id).reason, /allow on "shell"/);
  assert.match(checkOpencodeReadOnlyAgents(withRule({ action: 'edit', resource: '/repo/*', effect: 'ask' }), id).reason, /ask on "edit"/);
  const noDeny = goodAgent(id);
  noDeny.permissions = noDeny.permissions.filter((rule) => !(rule.action === '*' && rule.effect === 'deny'));
  assert.match(checkOpencodeReadOnlyAgents([noDeny], id).reason, /no final deny/);
  assert.match(checkOpencodeReadOnlyAgents(withRule({ action: 'read', resource: '*', effect: 'allow' }), id).reason, /\.env/);
  const envOpen = goodAgent(id);
  envOpen.permissions = envOpen.permissions.filter((rule) => rule.resource !== '*.env.*');
  assert.match(checkOpencodeReadOnlyAgents([envOpen], id).reason, /\.env/);
});

test('verifyOpencodeReadOnly: runs opencode in the launch cwd with the config, caches, fails closed', () => {
  const { agent, content } = opencodeReadOnly();
  const calls = [];
  const run = (bin, args, options) => { calls.push({ bin, args, options }); return { status: 0, stdout: JSON.stringify([goodAgent(agent)]) }; };
  const dir = '/verify-a';
  assert.deepEqual(verifyOpencodeReadOnly({ cwd: dir, env: { HOME: '/h' }, run }), { ok: true });
  assert.deepEqual(verifyOpencodeReadOnly({ cwd: dir, env: { HOME: '/h' }, run }), { ok: true });
  assert.equal(calls.length, 1, 'cached per cwd and environment');
  assert.deepEqual(calls[0].args, ['debug', 'agents', '--standalone']);
  assert.equal(calls[0].options.cwd, dir);
  assert.equal(calls[0].options.env.OPENCODE_CONFIG_CONTENT, content);
  verifyOpencodeReadOnly({ cwd: '/verify-b', env: { HOME: '/h' }, run });
  assert.equal(calls.length, 2);
  const failing = (result) => verifyOpencodeReadOnly({ cwd: `/verify-${Math.random()}`, env: {}, run: () => result });
  assert.equal(failing({ status: 1, stdout: '' }).ok, false);
  assert.equal(failing({ error: Object.assign(new Error('x'), { code: 'ENOENT' }), status: null }).ok, false);
  assert.match(failing({ status: 0, stdout: 'not json' }).reason, /unparsable/);
  assert.equal(failing({ status: 0, stdout: JSON.stringify([{ id: agent, permissions: [{ action: '*', resource: '*', effect: 'allow' }] }]) }).ok, false);
  assert.equal(verifyReadOnly(NATIVE_PROFILES.claude, {}).ok, true);
});

test('selectProfile: a declared opencode read-only profile needs a passing verification', () => {
  const profile = validateProfile(ocRaw({ sandboxedReader: true })).profile;
  const registry = registryWith(ocRaw({ sandboxedReader: true }));
  const rules = { requireReadOnlyHarness: true, requireSandboxedReader: true };
  const ok = selectProfile(registry, 'oc-ro', { ...rules, verifyReadOnly: () => ({ ok: true }) });
  assert.equal(ok.profile.id, 'oc-ro');
  const refused = selectProfile(registry, 'oc-ro', { ...rules, verifyReadOnly: () => ({ ok: false, reason: 'agent permits allow on "shell"' }) });
  assert.equal(refused.profile.id, 'claude');
  assert.deepEqual(refused.skipped[0], { id: 'oc-ro', reason: 'read_only_not_enforced', detail: 'agent permits allow on "shell"' });
  const unverifiable = selectProfile(registry, 'oc-ro', rules);
  assert.equal(unverifiable.skipped[0].reason, 'read_only_not_enforced');
  // an attested writer is accepted for Wave 2 without any read-only check
  const writer = validateProfile({ id: 'oc-w', harness: 'opencode', sandboxedWriter: true, attest: { sandboxedWriter: true } }).profile;
  assert.equal(selectProfile({ profiles: new Map([['oc-w', writer]]) }, 'oc-w', { requireSandboxedWriter: true }).profile.id, 'oc-w');
  assert.equal(profile.harness, 'opencode');
});

test('pickCriticProfile: an opted-in critic is considered after the built-ins; readOnly false removes a built-in', () => {
  const registry = registryWith(ocRaw({ critic: true, family: 'local', tier: 'deep' }), { id: 'codex', harness: 'codex', readOnly: false });
  assert.equal(pickCriticProfile(registry, 'claude', { health: coolDown(), now: NOW })?.id, 'oc-ro');
  assert.equal(pickCriticProfile(registryWith(ocRaw({ family: 'local' })), 'claude', { health: coolDown(), now: NOW })?.id, 'codex');
});
