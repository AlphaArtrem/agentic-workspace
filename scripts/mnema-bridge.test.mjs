// AW memory on Mnema: the bridge in scripts/lib/mnema-bridge.mjs keeps hook and
// git setup, the schedule, and the user config on AW's names (gaps 1 and 3),
// and turns a missing submodule into one clear fix line (gap 2).
import { execFile as execFileCallback, spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromRepoRoot } from './lib/paths.mjs';
import {
  AW_OWNED_MODULES, awOwnedUrl, hookSafeStdout, mapEnvironment, submoduleFixCommand, withPreload,
} from './lib/mnema-bridge.mjs';

const execFile = promisify(execFileCallback);
const CLI = fromRepoRoot('scripts', 'aw-memory.mjs');
const MNEMA_LIB = fromRepoRoot('packages', 'mnema', 'lib');

// A git project with AW memory, and an empty HOME so no real user file is read
// or written. Returns { dir, home, run(args, opts) }.
async function memoryProject(t) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'aw-mnema-bridge-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const dir = join(base, 'project');
  const home = join(base, 'home');
  await mkdir(dir);
  await mkdir(home);
  await execFile('git', ['init', '-q'], { cwd: dir });
  const env = { ...process.env, HOME: home, AW_MEMORY_DISCOVERY: 'off' };
  for (const key of Object.keys(env)) if (/^(AW_MEMORY_BIN|MNEMA_|AW_USER_SETTINGS|AW_HOME)/.test(key)) delete env[key];
  const run = (args, { input, cwd = dir, extraEnv = {} } = {}) => {
    const result = spawnSync(process.execPath, [CLI, ...args], { cwd, input, encoding: 'utf8', env: { ...env, ...extraEnv }, timeout: 60_000 });
    return result;
  };
  const init = run(['init']);
  assert.equal(init.status, 0, init.stderr);
  return { dir, home, env, run };
}

// Every path under `root` whose name mentions mnema (git objects skipped).
async function mnemaNamedPaths(root) {
  const found = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (/mnema/i.test(entry.name)) found.push(relative(root, path));
      if (entry.isDirectory() && entry.name !== 'objects') await walk(path);
    }
  }
  await walk(root);
  return found;
}

test('the bridge maps AW variables onto Mnema ones without overriding explicit MNEMA_ values', () => {
  const env = mapEnvironment({
    AW_MEMORY_BIN: '/a/bin.mjs', AW_MEMORY_DISCOVERY: 'off', MNEMA_DISCOVERY: 'on', AW_HOME: '/h', AW_USER_SETTINGS: '/s.json',
  }, { awRoot: '/aw' });
  assert.equal(env.MNEMA_BIN, '/a/bin.mjs');
  assert.equal(env.MNEMA_DISCOVERY, 'on');
  assert.equal(env.MNEMA_HOME, '/h');
  assert.equal(env.MNEMA_USER_SETTINGS, '/s.json');
  assert.equal(env.MNEMA_STORE_DIR, '.aw/memory');
  assert.equal(env.MNEMA_SHARED_STORE, join('/aw', '.aw', 'shared-memory'));
});

test('AW-owned modules export every name Mnema imports from the module they replace', async () => {
  const imported = new Map(AW_OWNED_MODULES.map((name) => [name, new Set()]));
  async function scan(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await scan(path);
      else if (entry.name.endsWith('.mjs')) {
        const text = await readFile(path, 'utf8');
        for (const match of text.matchAll(/import\s*\{([^}]+)\}\s*from\s*'[^']*\/([a-z-]+)\.mjs'/g)) {
          if (!imported.has(match[2])) continue;
          for (const name of match[1].split(',').map((item) => item.trim().split(/\s+as\s+/)[0]).filter(Boolean)) imported.get(match[2]).add(name);
        }
      }
    }
  }
  await scan(MNEMA_LIB);
  await scan(fromRepoRoot('packages', 'mnema', 'bin'));
  for (const [name, names] of imported) {
    const exports = await import(fromRepoRoot('scripts', 'lib', 'memory', `${name}.mjs`));
    const missing = [...names].filter((item) => !(item in exports));
    assert.deepEqual(missing, [], `scripts/lib/memory/${name}.mjs lacks exports Mnema imports`);
  }
});

test('only the AW-owned Mnema modules are redirected, and the preload flag is added once', () => {
  const dir = 'file:///x/packages/mnema/lib/memory/';
  assert.match(awOwnedUrl(`${dir}hook-install.mjs`, dir), /scripts\/lib\/memory\/hook-install\.mjs$/);
  assert.match(awOwnedUrl(`${dir}keychain.mjs`, dir), /scripts\/lib\/memory\/keychain\.mjs$/);
  assert.equal(awOwnedUrl(`${dir}store.mjs`, dir), null);
  assert.equal(awOwnedUrl('file:///elsewhere/hook-install.mjs', dir), null);
  const once = withPreload('--max-old-space-size=512');
  assert.equal(withPreload(once), once);
  assert.match(once, /^--max-old-space-size=512 --import=file:.*mnema-preload\.mjs$/);
});

test('setup and hooks install through the shim write AW hooks, AW git setup, and nothing named mnema', async (t) => {
  const { dir, run } = await memoryProject(t);
  const setup = run(['setup', 'claude,git']);
  assert.equal(setup.status, 0, setup.stderr);

  const settings = JSON.parse(await readFile(join(dir, '.claude', 'settings.json'), 'utf8'));
  const commands = Object.values(settings.hooks).flat().flatMap((entry) => entry.hooks.map((hook) => hook.command));
  assert.ok(commands.length > 0);
  // Project hooks run the CLI named by the pin, then `aw-memory` on PATH, as on main.
  for (const command of commands) {
    assert.match(command, /aw-memory-bin/, 'reads the AW pin');
    assert.match(command, /command -v aw-memory/, 'falls back to aw-memory on PATH');
    assert.doesNotMatch(command, /mnema/i);
  }
  assert.match(settings.hooks.SessionStart[0].hooks[0].command, /\.aw\/memory/, 'SessionStart reports AW memory by its folder');
  assert.match(await readFile(join(dir, '.gitattributes'), 'utf8'), /^\.aw\/memory\/\*\.jsonl merge=aw-ledger$/m);
  const driver = await execFile('git', ['config', '--local', '--get', 'merge.aw-ledger.driver'], { cwd: dir });
  assert.match(driver.stdout, /aw-memory-bin/);
  assert.equal((await readFile(join(dir, '.git', 'aw-memory-bin'), 'utf8')).trim(), CLI);
  assert.match(await readFile(join(dir, '.aw', 'bin', 'aw-memory'), 'utf8'), /scripts\/aw-memory\.mjs/);
  assert.match(await readFile(join(dir, '.git', 'hooks', 'post-commit'), 'utf8'), /aw-memory/);

  // Re-running updates in place: same files, every target reported unchanged.
  const before = await readFile(join(dir, '.claude', 'settings.json'), 'utf8');
  const again = run(['hooks', 'install', '--hooks', 'claude,git']);
  assert.equal(again.status, 0, again.stderr);
  assert.doesNotMatch(again.stdout, /\b(created|updated)\b/);
  assert.equal(await readFile(join(dir, '.claude', 'settings.json'), 'utf8'), before);

  assert.deepEqual(await mnemaNamedPaths(dir), []);
});

test('the SessionStart hook installed through the shim fires and prints the session card', async (t) => {
  const { dir, env } = await memoryProject(t);
  const { run } = { run: (args) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env }) };
  assert.equal(run(['stage', 'bridge hook check']).status, 0);
  assert.equal(run(['setup', 'claude']).status, 0);
  const settings = JSON.parse(await readFile(join(dir, '.claude', 'settings.json'), 'utf8'));
  const command = settings.hooks.SessionStart[0].hooks[0].command;
  const result = spawnSync('sh', ['-c', command], {
    cwd: dir,
    encoding: 'utf8',
    input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'bridge-test', cwd: dir }),
    env: { ...env, CLAUDE_PROJECT_DIR: dir },
    timeout: 60_000,
  });
  assert.equal(result.status, 0, result.stderr);
  const context = JSON.parse(result.stdout).hookSpecificOutput.additionalContext;
  assert.match(context, /bridge hook check/);
  assert.match(context, /\.aw\/bin\/aw-memory/);
  assert.deepEqual(await mnemaNamedPaths(dir), []);
});

test('user-level install keeps other hooks and updates AW memory hooks in place', async (t) => {
  const { home, run } = await memoryProject(t);
  const settingsPath = join(home, '.claude', 'settings.json');
  await mkdir(join(home, '.claude'), { recursive: true });
  const foreign = { type: 'command', command: '/home/me/.claude/hooks/claude-vm-block.sh notice', timeout: 5 };
  await writeFile(settingsPath, `${JSON.stringify({ hooks: { SessionStart: [{ hooks: [foreign] }] } }, null, 2)}\n`);

  assert.equal(run(['hooks', 'install', '--user', '--settings', settingsPath]).status, 0);
  const first = await readFile(settingsPath, 'utf8');
  const second = run(['setup', '--user', 'claude', '--settings', settingsPath]);
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /unchanged/);
  assert.equal(await readFile(settingsPath, 'utf8'), first);

  const settings = JSON.parse(first);
  const sessionStart = settings.hooks.SessionStart.flatMap((entry) => entry.hooks.map((hook) => hook.command));
  assert.equal(sessionStart.filter((command) => command === foreign.command).length, 1);
  assert.equal(sessionStart.filter((command) => command.includes('hook session-start')).length, 1);
  for (const command of Object.values(settings.hooks).flat().flatMap((entry) => entry.hooks.map((hook) => hook.command))) {
    assert.doesNotMatch(command, /mnema/i);
  }
});

test('schedule and the user config use ~/.aw-memory and AW job names', async (t) => {
  const { dir, home, run } = await memoryProject(t);
  const status = run(['schedule', 'status']);
  assert.equal(status.status, 0, status.stderr);
  assert.match(status.stdout, new RegExp(`${join(home, '.aw-memory', 'schedule').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/[0-9a-f]{12}\\.sh`));
  if (process.platform === 'darwin') assert.match(status.stdout, /com\.aw-memory\.upkeep\.[0-9a-f]{12}/);
  assert.doesNotMatch(status.stdout, /\.mnema|com\.mnema/);

  const dry = run(['schedule', 'install', '--dry-run']);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /\.aw-memory\/schedule\//);
  assert.doesNotMatch(dry.stdout, /\.mnema/);
  await assert.rejects(readdir(join(home, '.aw-memory')), { code: 'ENOENT' }, 'a dry run writes nothing');

  // The user config is read from ~/.aw-memory/config.json.
  await mkdir(join(home, '.aw-memory'), { recursive: true });
  await writeFile(join(home, '.aw-memory', 'config.json'), '{"version": 1, "ai": {"provider": "none"}}\n');
  const ai = run(['ai', 'status', '--json'], { extraEnv: { AW_MEMORY_DISCOVERY: 'on' } });
  assert.equal(ai.status, 0, ai.stderr);
  assert.ok(ai.stdout.includes(join(home, '.aw-memory', 'config.json')), ai.stdout);
  assert.deepEqual(await mnemaNamedPaths(home), []);
  assert.deepEqual(await mnemaNamedPaths(dir), []);
});

test('Mnema background runs started with the preload use AW modules too', async (t) => {
  const { dir, env } = await memoryProject(t);
  const preload = `--import=${new URL('./lib/mnema-preload.mjs', import.meta.url).href}`;
  const result = spawnSync(process.execPath, [fromRepoRoot('packages', 'mnema', 'bin', 'mnema.mjs'), 'hooks', 'status'], {
    cwd: dir, encoding: 'utf8', env: { ...env, MNEMA_STORE_DIR: '.aw/memory', NODE_OPTIONS: preload },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /\.git\/aw-memory-bin/);
  assert.doesNotMatch(result.stdout, /mnema-bin/);
});

test('a missing submodule prints the fix, keeps hooks safe, and fails direct calls cleanly', async (t) => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'aw-no-mnema-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  // A checkout after a plain `git pull`: the scripts, an empty packages/mnema.
  await mkdir(join(base, 'scripts', 'lib'), { recursive: true });
  await mkdir(join(base, 'packages', 'mnema'), { recursive: true });
  for (const file of ['aw-memory.mjs', 'aw-memory-mcp.mjs', 'lib/mnema-bridge.mjs', 'lib/mnema-preload.mjs']) {
    await cp(fromRepoRoot('scripts', file), join(base, 'scripts', file));
  }
  const fix = submoduleFixCommand(base);
  const run = (script, args) => spawnSync(process.execPath, [join(base, 'scripts', script), ...args], { cwd: base, encoding: 'utf8', input: '{}' });

  const hook = run('aw-memory.mjs', ['hook', 'session-start']);
  assert.equal(hook.status, 0);
  assert.equal(hook.stderr, `aw-memory: packages/mnema is missing; run: ${fix}\n`);
  const payload = JSON.parse(hook.stdout);
  assert.equal(payload.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.ok(payload.hookSpecificOutput.additionalContext.includes(fix));

  const preTool = run('aw-memory.mjs', ['hook', 'pre-tool-use']);
  assert.equal(preTool.status, 0);
  assert.equal(preTool.stdout, '');
  assert.equal(run('aw-memory.mjs', ['hook', 'pre-tool-use', '--antigravity-user']).stdout, '{"decision":"allow"}\n');

  const direct = run('aw-memory.mjs', ['boot']);
  assert.equal(direct.status, 1);
  assert.equal(direct.stdout, '');
  assert.equal(direct.stderr, `aw-memory: packages/mnema is missing; run: ${fix}\n`);

  const mcp = run('aw-memory-mcp.mjs', []);
  assert.equal(mcp.status, 1);
  assert.equal(mcp.stdout, '');
  assert.match(mcp.stderr, /submodule update --init packages\/mnema/);
});

test('hook-safe stdout is empty for non-hook calls and other harness events', () => {
  assert.equal(hookSafeStdout(['boot'], 'n'), '');
  assert.equal(hookSafeStdout(['hook', 'stop'], 'n'), '');
  assert.equal(hookSafeStdout(['hook', 'stop', '--antigravity-user'], 'n'), '{}\n');
});
