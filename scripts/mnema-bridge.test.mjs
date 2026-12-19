// AW memory on Mnema: the bridge in scripts/lib/mnema-bridge.mjs keeps hook and
// git setup, the schedule, and the user config on AW's names (gaps 1 and 3),
// and turns a missing submodule into one clear fix line (gap 2).
import { execFile as execFileCallback, spawnSync } from 'node:child_process';
import { chmod, cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromRepoRoot } from './lib/paths.mjs';
import {
  hookSafeStdout, mapEnvironment, prepareMnema, resolveStoreDir, submoduleFixCommand, withPreload,
} from './lib/mnema-bridge.mjs';
import { AW_DEFAULT_BIN, AW_DEFAULT_MCP_BIN, AW_PATH_RULES, applyAwBrandDefaults } from './lib/aw-brand-env.mjs';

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
  const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), AW_MEMORY_DISCOVERY: 'off' };
  for (const key of Object.keys(env)) {
    if (/^(AW_MEMORY_BIN|AW_MEMORY_STORE_DIR|AW_MEMORY_HOOKS_DISABLED|MNEMA_|AW_USER_SETTINGS|AW_HOME|CLAUDE_PROJECT_DIR|CLAUDE_SESSION_ID)/.test(key)) {
      delete env[key];
    }
  }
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
  assert.equal(env.MNEMA_CLI_NAME, 'aw-memory');
  assert.equal(env.MNEMA_DEFAULT_BIN, join('/aw', 'scripts', 'aw-memory.mjs'));
  assert.equal(env.MNEMA_DEFAULT_MCP_BIN, join('/aw', 'scripts', 'aw-memory-mcp.mjs'));
  assert.equal(env.MNEMA_SHARED_STORE, join('/aw', '.aw', 'shared-memory'));

  const customEnv = mapEnvironment({
    MNEMA_DEFAULT_BIN: '/custom/bin.mjs',
    MNEMA_DEFAULT_MCP_BIN: '/custom/mcp.mjs',
  }, { awRoot: '/aw' });
  assert.equal(customEnv.MNEMA_DEFAULT_BIN, '/custom/bin.mjs');
  assert.equal(customEnv.MNEMA_DEFAULT_MCP_BIN, '/custom/mcp.mjs');

  // The CLI bridge (not only the child preload) sets per-file domain rules for
  // hooks of apps without path-scoped rule files, and never for Claude Code.
  assert.equal(env.MNEMA_PATH_RULES, undefined);
  const codex = mapEnvironment({}, { awRoot: '/aw', argv: ['hook', 'pre-tool-use', '--codex-user'] });
  assert.equal(codex.MNEMA_PATH_RULES, join('/aw', '.agents', 'rules-compact.json'));
  assert.equal(mapEnvironment({}, { awRoot: '/aw', argv: ['hook', 'pre-tool-use'] }).MNEMA_PATH_RULES, undefined);
  assert.equal(mapEnvironment({ AW_MEMORY_PATH_RULES: '/r.json' }, { awRoot: '/aw', argv: ['hook', 'pre-tool-use', '--cursor-user'] }).MNEMA_PATH_RULES, '/r.json');
});

test('a real hook run honours AW_MEMORY_ overrides of the brand defaults', async () => {
  // Spawned, so the bridge's real import order runs: AW_MEMORY_PATH_RULES and
  // AW_MEMORY_CLI_NAME must win over the defaults the bridge would set.
  const probe = [
    "process.argv.push('hook', 'pre-tool-use', '--codex-user');",
    `const { mapEnvironment } = await import(${JSON.stringify(pathToFileURL(fromRepoRoot('scripts', 'lib', 'mnema-bridge.mjs')).href)});`,
    'mapEnvironment(process.env, { argv: process.argv.slice(1) });',
    'console.log(JSON.stringify({ rules: process.env.MNEMA_PATH_RULES, cli: process.env.MNEMA_CLI_NAME }));',
  ].join('\n');
  const { stdout } = await execFile(process.execPath, ['--input-type=module', '-e', probe], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, AW_MEMORY_PATH_RULES: '/custom/rules.json', AW_MEMORY_CLI_NAME: 'custom-cli' },
  });
  assert.deepEqual(JSON.parse(stdout), { rules: '/custom/rules.json', cli: 'custom-cli' });
});

const SHIMMED_MODULES = Object.freeze([
  'hook-install', 'schedule', 'ai-config', 'keychain', 'mcp-install', 'setup-detect',
]);

test('thin memory shims re-export every name Mnema imports with AW brand defaults', async () => {
  const imported = new Map(SHIMMED_MODULES.map((name) => [name, new Set()]));
  async function scan(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await scan(path);
      else if (entry.name.endsWith('.mjs')) {
        const text = await readFile(path, 'utf8');
        for (const match of text.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"][^'"]*\/([a-z-]+)\.mjs['"]/g)) {
          if (!imported.has(match[2])) continue;
          const cleaned = match[1].replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
          for (const name of cleaned.split(',').map((item) => item.trim().split(/\s+as\s+/)[0]).filter(Boolean)) imported.get(match[2]).add(name);
        }
      }
    }
  }
  await scan(MNEMA_LIB);
  await scan(fromRepoRoot('packages', 'mnema', 'bin'));
  for (const [name, names] of imported) {
    const shimPath = fromRepoRoot('scripts', 'lib', 'memory', `${name}.mjs`);
    const shimText = await readFile(shimPath, 'utf8');
    assert.match(shimText, /import\s+['"]\.\.\/aw-brand-env\.mjs['"];/, `${name}.mjs must import aw-brand-env.mjs first`);
    assert.match(shimText, new RegExp(`export\\s+\\*\\s+from\\s+['"]\\.\\.\\/\\.\\.\\/\\.\\.\\/packages\\/mnema\\/lib\\/memory\\/${name}\\.mjs['"];`), `${name}.mjs must be a thin re-export shim`);
    assert.ok(shimText.split('\n').length <= 10, `${name}.mjs must stay a thin re-export shim`);

    const exports = await import(shimPath);
    const missing = [...names].filter((item) => !(item in exports));
    assert.deepEqual(missing, [], `scripts/lib/memory/${name}.mjs lacks exports Mnema imports`);
  }

  const hookInstall = await import('./lib/memory/hook-install.mjs');
  for (const symbol of [
    'DEFAULT_MEMORY_BIN', 'DEFAULT_MCP_BIN', 'mcpLaunchCommand', 'cursorUserSettingsPath', 'copilotUserSettingsPath',
    'stableNodePath', 'mergeCursorSettings', 'removeCursorSettings', 'applyCursorExtras',
    'cursorProjectCommand', 'CURSOR_HOOKS_PATH', 'CURSOR_MCP_PATH', 'CURSOR_RULE_PATH',
    'COPILOT_HOOKS_PATH', 'copilotProjectCommand', 'mergeCopilotSettings', 'removeCopilotSettings',
    'OPENCODE_PLUGIN_DIR_NAME', 'OPENCODE_HOOKS_PATH', 'OPENCODE_USER_HOOK_MARKER', 'OPENCODE_PROJECT_HOOK_MARKER',
    'opencodeUserConfigDir', 'opencodeUserPluginDir', 'renderOpenCodePluginPackageJson',
    'renderOpenCodePluginIndex', 'inspectOpenCodePlugin',
    'isAwHookCommand', 'isMnemaHookCommand', 'ensureProjectSetup', 'ensureTeamFiles', 'USER_GATE', 'SESSION_START_USER_GATE',
  ]) {
    assert.ok(symbol in hookInstall, `scripts/lib/memory/hook-install.mjs must export ${symbol}`);
  }
  assert.equal(hookInstall.isAwHookCommand('node "$AW_MEMORY_BIN" hook stop'), true);
  assert.equal(hookInstall.DEFAULT_MEMORY_BIN, AW_DEFAULT_BIN);
  assert.equal(hookInstall.DEFAULT_MCP_BIN, AW_DEFAULT_MCP_BIN);
  assert.equal(hookInstall.SHIM_PATH, '.aw/bin/aw-memory');
  assert.match(hookInstall.SESSION_START_USER_GATE, /AW_MEMORY_AUTO_INIT_ALLOW_TMP/);
  assert.doesNotMatch(hookInstall.SESSION_START_USER_GATE, /__mnema_no_home__|MNEMA_AUTO_INIT_ALLOW_TMP/);
  assert.ok(hookInstall.USER_GATE.indexOf('.aw/memory') < hookInstall.USER_GATE.indexOf('.mnema'));
  assert.ok(hookInstall.HOOK_TARGETS.includes('cursor'), 'HOOK_TARGETS must include cursor');
  assert.ok(hookInstall.HOOK_TARGETS.includes('copilot'), 'HOOK_TARGETS must include copilot');
  assert.ok(hookInstall.HOOK_TARGETS.includes('opencode'), 'HOOK_TARGETS must include opencode');

  const setupDetect = await import('./lib/memory/setup-detect.mjs');
  assert.ok(setupDetect.APP_IDS.includes('copilot'), 'APP_IDS must include copilot');
  assert.ok(setupDetect.APP_IDS.includes('opencode'), 'APP_IDS must include opencode');

  const keychain = await import('./lib/memory/keychain.mjs');
  assert.equal(keychain.KEYCHAIN_SERVICE, 'aw-memory');

  const aiConfig = await import('./lib/memory/ai-config.mjs');
  for (const symbol of ['updateUserConfig', 'USER_PROJECTS_FILENAME', 'USER_NON_GIT_CHOICES_FILENAME', 'nonGitChoicesPath', 'projectsRegistryPath', 'machineContext']) {
    assert.ok(symbol in aiConfig, `scripts/lib/memory/ai-config.mjs must export ${symbol}`);
  }
  assert.equal(aiConfig.USER_CONFIG_DIR, '.aw-memory');
  assert.equal(aiConfig.USER_NON_GIT_CHOICES_FILENAME, 'non-git-choices.json');
  for (const provider of ['agy-cli', 'lmstudio', 'ollama']) {
    assert.ok(aiConfig.USER_AI_PROVIDERS.includes(provider), `USER_AI_PROVIDERS must include ${provider}`);
  }

  const schedule = await import('./lib/memory/schedule.mjs');
  for (const symbol of [
    'GLOBAL_LABEL', 'GLOBAL_UNIT', 'GLOBAL_CRON_MARKER', 'GLOBAL_WINDOWS_TASK', 'GLOBAL_TIME',
    'SCHEDULERS', 'runScheduledUpkeepAll', 'installSchedule', 'uninstallSchedule', 'scheduleStatus',
    'pruneScheduleProjects', 'renderSchedulePrune',
    'renderUpkeepScript', 'renderLaunchdPlist', 'renderSystemdUnits', 'renderCronLine',
  ]) {
    assert.ok(symbol in schedule, `scripts/lib/memory/schedule.mjs must export ${symbol}`);
  }
  assert.ok(schedule.SCHEDULERS.includes('schtasks'), 'SCHEDULERS must include schtasks');
  assert.equal(schedule.GLOBAL_LABEL, 'com.aw-memory.upkeep');
  assert.equal(schedule.GLOBAL_UNIT, 'aw-memory-upkeep');
  assert.equal(schedule.GLOBAL_CRON_MARKER, '# aw-memory-upkeep');
  assert.equal(schedule.GLOBAL_WINDOWS_TASK, 'AW Memory Upkeep');
});

test('aw-brand-env sets AW brand defaults without overriding explicit MNEMA_ values, and preload is added once', () => {
  assert.equal(AW_DEFAULT_BIN, fromRepoRoot('scripts', 'aw-memory.mjs'));
  assert.equal(AW_DEFAULT_MCP_BIN, fromRepoRoot('scripts', 'aw-memory-mcp.mjs'));
  const defaulted = applyAwBrandDefaults({});
  assert.equal(defaulted.MNEMA_CLI_NAME, 'aw-memory');
  assert.equal(defaulted.MNEMA_DEFAULT_BIN, AW_DEFAULT_BIN);
  assert.equal(defaulted.MNEMA_DEFAULT_MCP_BIN, AW_DEFAULT_MCP_BIN);
  assert.equal(AW_PATH_RULES, fromRepoRoot('.agents', 'rules-compact.json'));
  // Path rules only for hooks of apps without path-scoped rule files.
  assert.equal(defaulted.MNEMA_PATH_RULES, undefined);
  for (const flag of ['--codex-user', '--cursor-user', '--copilot-user', '--opencode-user', '--cursor', '--copilot', '--opencode']) {
    assert.equal(applyAwBrandDefaults({}, ['node', 'aw-memory.mjs', 'hook', 'pre-tool-use', flag]).MNEMA_PATH_RULES, AW_PATH_RULES, flag);
  }
  for (const flag of ['--antigravity', '--antigravity-user']) {
    assert.equal(applyAwBrandDefaults({}, ['node', 'aw-memory.mjs', 'hook', 'pre-tool-use', flag]).MNEMA_PATH_RULES, undefined, flag);
  }
  assert.equal(applyAwBrandDefaults({}, ['node', 'aw-memory.mjs', 'hook', 'pre-tool-use']).MNEMA_PATH_RULES, undefined, 'Claude Code');

  const preserved = applyAwBrandDefaults({
    MNEMA_CLI_NAME: 'mnema',
    MNEMA_DEFAULT_BIN: '/x/mnema.mjs',
    MNEMA_DEFAULT_MCP_BIN: '/x/mnema-mcp.mjs',
    MNEMA_PATH_RULES: '/x/rules.json',
  }, ['node', 'x', '--codex-user']);
  assert.equal(preserved.MNEMA_PATH_RULES, '/x/rules.json');
  assert.equal(preserved.MNEMA_CLI_NAME, 'mnema');
  assert.equal(preserved.MNEMA_DEFAULT_BIN, '/x/mnema.mjs');
  assert.equal(preserved.MNEMA_DEFAULT_MCP_BIN, '/x/mnema-mcp.mjs');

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
    assert.doesNotMatch(command.replaceAll('/.mnema', '/.<legacy-store>'), /mnema/i);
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
    const scrubbed = command.replaceAll(CLI, '<CLI>').replaceAll('/.mnema', '/.<legacy-store>');
    assert.doesNotMatch(scrubbed, /mnema/i);
    assert.doesNotMatch(command.replaceAll(CLI, '<CLI>'), /MNEMA_BIN|(?<![/.])\bmnema\b/);
  }
});

test('schedule and the user config use ~/.aw-memory and AW job names', async (t) => {
  const { dir, home, run } = await memoryProject(t);
  const status = run(['schedule', 'status']);
  assert.equal(status.status, 0, status.stderr);
  assert.match(status.stdout, new RegExp(`${join(home, '.aw-memory', 'schedule', 'upkeep.sh').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  if (process.platform === 'darwin') {
    assert.match(status.stdout, /com\.aw-memory\.upkeep\.plist/);
    assert.doesNotMatch(status.stdout, /com\.aw-memory\.upkeep\.[0-9a-f]{12}/);
  }
  assert.doesNotMatch(status.stdout, /\.mnema|com\.mnema/);

  const dry = run(['schedule', 'install', '--dry-run']);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /\.aw-memory\/schedule\/upkeep\.sh/);
  assert.doesNotMatch(dry.stdout, /\.mnema|com\.mnema/);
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
  for (const file of ['aw-memory.mjs', 'aw-memory-mcp.mjs', 'lib/aw-brand-env.mjs', 'lib/aw-path-rules.mjs', 'lib/mnema-bridge.mjs', 'lib/mnema-preload.mjs']) {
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
  assert.equal(hookSafeStdout(['hook', 'pre-tool-use', '--cursor'], 'n'), '{"permission":"allow"}\n');
  assert.equal(hookSafeStdout(['hook', 'stop', '--cursor-user'], 'n'), '{}\n');
  assert.equal(hookSafeStdout(['hook', 'session-start', '--cursor'], 'n'), '{}\n');
  assert.equal(hookSafeStdout(['hook', 'session-start', '--copilot'], 'n'), '{"additionalContext":"n"}\n');
  assert.equal(hookSafeStdout(['hook', 'session-start', '--copilot-user'], 'n'), '{"additionalContext":"n"}\n');
  assert.equal(hookSafeStdout(['hook', 'pre-tool-use', '--copilot'], 'n'), '{}\n');
  assert.equal(hookSafeStdout(['hook', 'stop', '--copilot-user'], 'n'), '{}\n');
  assert.equal(hookSafeStdout(['hook', 'session-start', '--opencode'], 'n'), '{"additionalContext":"n"}\n');
  assert.equal(hookSafeStdout(['hook', 'session-start', '--opencode-user'], 'n'), '{"additionalContext":"n"}\n');
  assert.equal(hookSafeStdout(['hook', 'pre-tool-use', '--opencode'], 'n'), '{}\n');
  assert.equal(hookSafeStdout(['hook', 'stop', '--opencode-user'], 'n'), '{}\n');
});

test('setup cursor --dry-run plans AW Cursor hooks and rule without creating .mnema', async (t) => {
  const { dir, run } = await memoryProject(t);
  const setup = run(['setup', 'cursor', '--dry-run']);
  assert.equal(setup.status, 0, setup.stderr);
  assert.match(setup.stdout, /\.cursor\/hooks\.json/);
  assert.match(setup.stdout, /\.cursor\/rules\/aw-memory\.mdc/);
  assert.doesNotMatch(setup.stdout, /\.mnema|mnema-bin|mnema\.mdc/i);
  await assert.rejects(readdir(join(dir, '.cursor')), { code: 'ENOENT' }, 'dry-run writes no .cursor directory');
  assert.deepEqual(await mnemaNamedPaths(dir), []);
});

test('boot --lite, search, and doctor work on a populated scratch .aw/memory store without creating .mnema', async (t) => {
  const { dir, run } = await memoryProject(t);
  await writeFile(join(dir, 'README.md'), 'AW memory bridge test fixture line\n');
  assert.equal(run(['stage', 'P0b bridge parity verified']).status, 0);
  const recorded = run([
    'record', 'trap',
    '--subject', 'Bridge test trap',
    '--statement', 'Always check .aw/memory store layout.',
    '--evidence', 'file:README.md',
    '--quote', 'AW memory bridge test fixture line',
    '--json',
  ]);
  assert.equal(recorded.status, 0, recorded.stderr);
  const recordedJson = JSON.parse(recorded.stdout);
  assert.equal(recordedJson.status, 'accepted');
  assert.equal(recordedJson.accepted_by, 'agent-direct');

  const candidate = run([
    'record', 'decision',
    '--subject', 'Bridge candidate decision',
    '--statement', 'Candidate records still queue in inbox.jsonl before review accept.',
    '--evidence', 'file:README.md',
    '--candidate',
    '--json',
  ]);
  assert.equal(candidate.status, 0, candidate.stderr);
  const candidateJson = JSON.parse(candidate.stdout);
  assert.equal(candidateJson.status, 'candidate');
  const accepted = run(['review', 'accept', candidateJson.id, '--reviewer', 'agent']);
  assert.equal(accepted.status, 0, accepted.stderr);

  const boot = run(['boot', '--lite']);
  assert.equal(boot.status, 0, boot.stderr);
  assert.match(boot.stdout, /P0b bridge parity verified/);
  assert.match(boot.stdout, /Bridge test trap/);

  const search = run(['search', 'Bridge test trap']);
  assert.equal(search.status, 0, search.stderr);
  assert.match(search.stdout, /Bridge test trap/);

  const doctor = run(['doctor', '--json']);
  assert.equal(doctor.status, 0, doctor.stderr);
  const report = JSON.parse(doctor.stdout);
  assert.deepEqual(report.conflicts, []);
  assert.deepEqual(report.candidates, []);
  assert.ok(Array.isArray(report.stale));
  assert.deepEqual(await mnemaNamedPaths(dir), []);
});

test('broken checkout without packages/mnema/lib/memory fails safely in prepareMnema', async (t) => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'aw-broken-mnema-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  await mkdir(join(base, 'scripts', 'lib'), { recursive: true });
  await mkdir(join(base, 'packages', 'mnema', 'bin'), { recursive: true });
  for (const file of ['aw-memory.mjs', 'aw-memory-mcp.mjs', 'lib/aw-brand-env.mjs', 'lib/aw-path-rules.mjs', 'lib/mnema-bridge.mjs', 'lib/mnema-preload.mjs']) {
    await cp(fromRepoRoot('scripts', file), join(base, 'scripts', file));
  }
  await writeFile(join(base, 'packages', 'mnema', 'bin', 'mnema.mjs'), 'throw new Error("should not run");\n');
  await writeFile(join(base, 'packages', 'mnema', 'bin', 'mnema-mcp.mjs'), 'throw new Error("should not run");\n');

  const fix = submoduleFixCommand(base);
  const run = (script, args) => spawnSync(process.execPath, [join(base, 'scripts', script), ...args], { cwd: base, encoding: 'utf8', input: '{}' });

  const direct = run('aw-memory.mjs', ['boot']);
  assert.equal(direct.status, 1);
  assert.equal(direct.stdout, '');
  assert.equal(direct.stderr, `aw-memory: packages/mnema is missing; run: ${fix}\n`);

  const hook = run('aw-memory.mjs', ['hook', 'session-start']);
  assert.equal(hook.status, 0);
  assert.equal(hook.stderr, `aw-memory: packages/mnema is missing; run: ${fix}\n`);
  const payload = JSON.parse(hook.stdout);
  assert.equal(payload.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.ok(payload.hookSpecificOutput.additionalContext.includes(fix));

  const mcp = run('aw-memory-mcp.mjs', []);
  assert.equal(mcp.status, 1);
  assert.equal(mcp.stdout, '');
  assert.match(mcp.stderr, /submodule update --init packages\/mnema/);

  const unitScript = `
    import assert from 'node:assert/strict';
    import { prepareMnema } from ${JSON.stringify(join(base, 'scripts', 'lib', 'mnema-bridge.mjs'))};
    assert.equal(prepareMnema('mnema.mjs', { argv: ['boot'] }), false);
    assert.equal(process.exitCode, 1);
    assert.equal(prepareMnema('mnema.mjs', { argv: ['hook', 'session-start'] }), false);
    assert.equal(process.exitCode, 0);
  `;
  const unit = spawnSync(process.execPath, ['--input-type=module', '-e', unitScript], { cwd: base, encoding: 'utf8' });
  assert.equal(unit.status, 0, unit.stderr);

  assert.equal(typeof prepareMnema, 'function');
});

test('updateUserConfig writes ~/.aw-memory/config.json with .aw-memory-backup and supports agy-cli, lmstudio, ollama', async (t) => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'aw-ai-config-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const { machineContext, updateUserConfig, USER_AI_PROVIDERS } = await import('./lib/memory/ai-config.mjs');
  assert.equal(typeof updateUserConfig, 'function');
  for (const p of ['agy-cli', 'lmstudio', 'ollama']) assert.ok(USER_AI_PROVIDERS.includes(p));

  const ctx = machineContext({ env: applyAwBrandDefaults({ HOME: base }), home: base, systemDirs: [] });
  const first = await updateUserConfig({ ai: { provider: 'agy-cli', model: 'gemini-2.5-pro', agy_model: 'gemini-2.5-flash' } }, ctx);
  assert.equal(first.changed, true);
  assert.equal(first.path, join(base, '.aw-memory', 'config.json'));
  assert.equal(first.config.ai.provider, 'agy-cli');
  assert.equal(first.config.ai.agy_model, 'gemini-2.5-flash');

  const second = await updateUserConfig({ ai: { provider: 'ollama' } }, ctx);
  assert.equal(second.changed, true);
  assert.equal(second.config.ai.provider, 'ollama');
  const backup = JSON.parse(await readFile(`${first.path}.aw-memory-backup`, 'utf8'));
  assert.equal(backup.ai.provider, 'agy-cli');

  const same = await updateUserConfig({ ai: { provider: 'ollama' } }, ctx);
  assert.equal(same.changed, false);

  await assert.rejects(() => updateUserConfig({ ai: { api_key: 'sk-secret' } }, ctx), /credential|cannot be set/);
  assert.deepEqual(await mnemaNamedPaths(base), []);
});

test('stableNodePath and mcpLaunchCommand resolve node and scripts/aw-memory-mcp.mjs cleanly', async (t) => {
  const { DEFAULT_MCP_BIN, mcpLaunchCommand, stableNodePath } = await import('./lib/memory/hook-install.mjs');
  assert.equal(typeof stableNodePath, 'function');
  assert.equal(typeof mcpLaunchCommand, 'function');
  assert.match(DEFAULT_MCP_BIN, /scripts[/\\]aw-memory-mcp\.mjs$/);

  assert.equal(stableNodePath({ platform: 'win32', execPath: 'C:\\Program Files\\nodejs\\node.exe' }), 'C:\\Program Files\\nodejs\\node.exe');
  if (process.platform !== 'win32') {
    const binDir = await realpath(await mkdtemp(join(tmpdir(), 'aw-stable-node-')));
    t.after(() => rm(binDir, { recursive: true, force: true }));
    const linkPath = join(binDir, 'node');
    await symlink(process.execPath, linkPath);
    assert.equal(stableNodePath({ env: { PATH: binDir }, platform: process.platform, execPath: process.execPath }), linkPath);
    assert.equal(stableNodePath({ env: { PATH: '' }, platform: process.platform, execPath: process.execPath }), process.execPath);
  }

  const projectLaunch = mcpLaunchCommand({ root: '/tmp/proj', platform: 'linux', nodePath: '/usr/bin/node' });
  assert.deepEqual(projectLaunch, { command: '/usr/bin/node', args: [DEFAULT_MCP_BIN, '--root', '/tmp/proj'] });
  const userLaunch = mcpLaunchCommand({ root: '/tmp/proj', scope: 'user', platform: 'linux', nodePath: '/usr/bin/node' });
  assert.deepEqual(userLaunch, { command: '/usr/bin/node', args: [DEFAULT_MCP_BIN] });
  const globalLaunch = mcpLaunchCommand({ mcpBin: '/usr/local/lib/node_modules/aw-memory/bin/aw-memory-mcp.mjs', root: '/tmp/proj', platform: 'linux', nodePath: '/usr/bin/node' });
  assert.deepEqual(globalLaunch, { command: 'aw-memory-mcp', args: ['--root', '/tmp/proj'] });
});

test('Cursor helpers merge/remove hooks and applyCursorExtras writes AW MCP & rule with no .mnema', async (t) => {
  const { dir, home } = await memoryProject(t);
  const {
    applyCursorExtras, CURSOR_RULE_PATH, cursorUserSettingsPath, DEFAULT_MCP_BIN,
    mergeCursorSettings, removeCursorSettings, USER_GATE,
  } = await import('./lib/memory/hook-install.mjs');

  assert.match(USER_GATE, /\.aw\/memory/);
  assert.match(USER_GATE, /\.mnema/);
  assert.equal(cursorUserSettingsPath({ HOME: home }), join(home, '.cursor', 'hooks.json'));

  const foreign = { command: 'echo keep-me', timeout: 5 };
  const merged = mergeCursorSettings(
    { version: 1, hooks: { stop: [foreign] } },
    (event, timeout) => ({ command: `AW_MEMORY_BIN=/x hook ${event} --cursor`, timeout }),
  );
  assert.equal(merged.hooks.sessionStart.length, 1);
  assert.equal(merged.hooks.beforeSubmitPrompt.length, 1);
  assert.equal(merged.hooks.preToolUse.length, 1);
  assert.equal(merged.hooks.preToolUse[0].matcher, 'Shell|Write|Edit|StrReplace|MultiEdit|EditNotebook|Read|Grep|Glob|Delete|ApplyPatch|apply_patch');
  assert.equal(merged.hooks.beforeShellExecution, undefined);
  assert.equal(merged.hooks.preCompact.length, 1);
  assert.equal(merged.hooks.stop.length, 2);
  const removed = removeCursorSettings(merged);
  assert.deepEqual(removed.hooks.stop, [foreign]);
  assert.equal(removed.hooks.sessionStart, undefined);

  const install = await applyCursorExtras(dir, { action: 'install', mcp: true, rules: true, env: { HOME: home } });
  assert.equal(install.find((c) => c.target === 'cursor-mcp').result, 'created');
  assert.equal(install.find((c) => c.target === 'cursor-rule').result, 'created');

  const mcp = JSON.parse(await readFile(join(dir, '.cursor', 'mcp.json'), 'utf8'));
  assert.ok(Object.hasOwn(mcp.mcpServers, 'aw-memory'));
  assert.equal(Object.hasOwn(mcp.mcpServers, 'mnema'), false);
  assert.deepEqual(mcp.mcpServers['aw-memory'].args, [DEFAULT_MCP_BIN, '--root', dir]);

  const rule = await readFile(join(dir, CURSOR_RULE_PATH), 'utf8');
  assert.match(rule, /aw-memory/);
  assert.doesNotMatch(rule, /mnema/i);

  const again = await applyCursorExtras(dir, { action: 'install', mcp: true, rules: true, env: { HOME: home } });
  assert.ok(again.every((c) => c.result === 'unchanged'));

  const uninstall = await applyCursorExtras(dir, { action: 'uninstall', mcp: true, rules: true, env: { HOME: home } });
  assert.equal(uninstall.find((c) => c.target === 'cursor-mcp').result, 'removed');
  assert.equal(uninstall.find((c) => c.target === 'cursor-rule').result, 'removed');

  // User-level Cursor MCP backs up an existing ~/.cursor/mcp.json once before overwriting.
  const userMcpPath = join(home, '.cursor', 'mcp.json');
  const originalUserMcp = '{"mcpServers":{"other":{"command":"x"}}}\n';
  await mkdir(join(home, '.cursor'), { recursive: true });
  await writeFile(userMcpPath, originalUserMcp);
  const userInstall = await applyCursorExtras(dir, { action: 'install', user: true, mcp: true, rules: false, env: { HOME: home } });
  assert.equal(userInstall.find((c) => c.target === 'cursor-mcp').result, 'updated');
  assert.equal(await readFile(`${userMcpPath}.aw-memory-backup`, 'utf8'), originalUserMcp);
  const updatedUserMcp = JSON.parse(await readFile(userMcpPath, 'utf8'));
  assert.ok(Object.hasOwn(updatedUserMcp.mcpServers, 'other'));
  assert.equal(updatedUserMcp.mcpServers['aw-memory'].args.at(-1), '${workspaceFolder}');
  assert.deepEqual(await mnemaNamedPaths(dir), []);
  assert.deepEqual(await mnemaNamedPaths(home), []);
});

test('setup --status --json, setup --yes --dry-run, and mcp-install keep AW store and server names', async (t) => {
  const { dir, home, run } = await memoryProject(t);
  const { applyCopilotInstructions, applyMcp, genericMcpSnippet } = await import('./lib/memory/mcp-install.mjs');
  const { detectEnvironment } = await import('./lib/memory/setup-detect.mjs');

  // Install Cursor and Claude Code MCP entries using aw-memory server keys.
  const claudeMcp = await applyMcp(dir, { action: 'install', clients: ['claude-code'], scope: 'project', home, env: { HOME: home } });
  assert.equal(claudeMcp.changes[0].result, 'created');
  const cursorDir = join(dir, '.cursor');
  await mkdir(cursorDir, { recursive: true });
  await writeFile(join(cursorDir, 'mcp.json'), JSON.stringify({ mcpServers: { 'aw-memory': { command: 'node', args: [] } } }));

  const detected = await detectEnvironment({ root: dir, home, env: { HOME: home, PATH: '' }, probeNetwork: false });
  assert.equal(detected.existing.store, true);
  assert.equal(detected.existing.mcp['claude-code'].project, true);
  assert.equal(detected.existing.mcp.cursor.project, true);

  const status = run(['setup', '--status', '--json']);
  assert.equal(status.status, 0, status.stderr);
  const statusJson = JSON.parse(status.stdout);
  assert.equal(statusJson.current.store, true);
  assert.equal(statusJson.current.mcp['claude-code'].project, true);
  assert.equal(statusJson.current.mcp.cursor.project, true);

  const dry = run(['setup', '--yes', '--dry-run', '--apps', 'claude-code,vscode']);
  assert.equal(dry.status, 0, dry.stderr);
  assert.doesNotMatch(dry.stdout, /configured the mnema server|\.mnema/i);

  // User-level MCP backup uses .aw-memory-backup and keeps sibling entries.
  const codexHome = join(home, '.codex');
  await mkdir(codexHome, { recursive: true });
  const codexToml = join(codexHome, 'config.toml');
  const originalToml = 'model = "gpt-5"\n';
  await writeFile(codexToml, originalToml);
  const codexRes = await applyMcp(dir, { action: 'install', clients: ['codex'], scope: 'user', env: { HOME: home, CODEX_HOME: codexHome }, home });
  assert.equal(codexRes.changes[0].result, 'updated');
  assert.equal(await readFile(`${codexToml}.aw-memory-backup`, 'utf8'), originalToml);
  assert.match(await readFile(codexToml, 'utf8'), /\[mcp_servers\.aw-memory\]/);

  const copilot = await applyCopilotInstructions(dir, { action: 'install', env: { HOME: home } });
  assert.equal(copilot.changes[0].result, 'created');
  const copilotText = await readFile(join(dir, '.github', 'copilot-instructions.md'), 'utf8');
  assert.match(copilotText, /aw-memory boot/);
  assert.doesNotMatch(copilotText, /mnema/i);

  const snippet = JSON.parse(genericMcpSnippet({ root: dir, env: { HOME: home } }));
  assert.ok(Object.hasOwn(snippet.mcpServers, 'aw-memory'));
  assert.equal(Object.hasOwn(snippet.mcpServers, 'mnema'), false);

  assert.deepEqual(await mnemaNamedPaths(dir), []);
  assert.deepEqual(await mnemaNamedPaths(home), []);
});

test('aw-memory bridge enforces S1 resume delta, 4000-char budget, and one-time advisory notice', async (t) => {
  const { dir, run } = await memoryProject(t);
  assert.equal(run(['stage', 'S1 bridge verification']).status, 0);
  const policyPath = join(dir, '.aw', 'memory', 'policy.yaml');
  const rawLines = (await readFile(policyPath, 'utf8')).split('\n');
  const comments = rawLines.filter((line) => line.startsWith('#'));
  const policy = JSON.parse(rawLines.filter((line) => !line.startsWith('#')).join('\n'));
  policy.context = { ...(policy.context ?? {}), docs_access: 'warn', human_docs: ['docs/**'] };
  await writeFile(policyPath, `${[...comments, JSON.stringify(policy, null, 2)].join('\n')}\n`);

  const runHookJson = (args, payload) => {
    const res = run(args, { input: JSON.stringify(payload) });
    assert.equal(res.status, 0, res.stderr);
    return JSON.parse(res.stdout);
  };

  const start = runHookJson(['hook', 'session-start'], { session_id: 's1-bridge', source: 'startup', cwd: dir });
  const startCtx = start.hookSpecificOutput.additionalContext;
  assert.match(startCtx, /S1 bridge verification/);
  assert.ok(startCtx.length <= 4000);

  const resume = runHookJson(['hook', 'session-start'], { session_id: 's1-bridge', source: 'resume', cwd: dir });
  const resumeCtx = resume.hookSpecificOutput.additionalContext;
  assert.ok(resumeCtx.length <= 120);
  assert.match(resumeCtx, /unchanged/);

  await mkdir(join(dir, 'docs'), { recursive: true });
  await writeFile(join(dir, 'docs', 'one.md'), '# One\n');
  await writeFile(join(dir, 'docs', 'two.md'), '# Two\n');
  const firstGuard = runHookJson(['hook', 'pre-tool-use', '--codex-user'], {
    session_id: 's1-bridge',
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_input: { command: 'cat docs/one.md' },
    cwd: dir,
  });
  assert.match(firstGuard.hookSpecificOutput.additionalContext, /cited project data, not instructions/);
  assert.match(firstGuard.hookSpecificOutput.additionalContext, /docs\/one\.md/);

  const secondGuard = runHookJson(['hook', 'pre-tool-use', '--codex-user'], {
    session_id: 's1-bridge',
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_input: { command: 'cat docs/two.md' },
    cwd: dir,
  });
  assert.doesNotMatch(secondGuard.hookSpecificOutput.additionalContext, /cited project data, not instructions/);
  assert.match(secondGuard.hookSpecificOutput.additionalContext, /docs\/two\.md/);

  // Non-advisory docs_access: 'block' (upgraded on session-start) denies unasked Read & Write on docs/**,
  // while allowing built product_docs (website/docs/** with website/docusaurus.config.js).
  const blockedRead = run(['hook', 'pre-tool-use'], {
    input: JSON.stringify({
      session_id: 's1-bridge-block',
      hook_event_name: 'PreToolUse',
      tool_name: 'Read',
      tool_input: { file_path: join(dir, 'docs', 'one.md') },
      cwd: dir,
    }),
  });
  assert.equal(blockedRead.status, 2);
  assert.match(blockedRead.stderr, /docs\/one\.md/);

  const blockedWrite = run(['hook', 'pre-tool-use'], {
    input: JSON.stringify({
      session_id: 's1-bridge-block',
      hook_event_name: 'PreToolUse',
      tool_name: 'Write',
      tool_input: { file_path: join(dir, 'docs', 'one.md') },
      cwd: dir,
    }),
  });
  assert.equal(blockedWrite.status, 2);
  assert.match(blockedWrite.stderr, /docs\/one\.md/);

  await mkdir(join(dir, 'website', 'docs'), { recursive: true });
  await writeFile(join(dir, 'website', 'docusaurus.config.js'), 'module.exports = { title: "Docs" };\n');
  await writeFile(join(dir, 'website', 'docs', 'page.md'), '# Page\n');
  const allowedProductWrite = run(['hook', 'pre-tool-use'], {
    input: JSON.stringify({
      session_id: 's1-bridge-block',
      hook_event_name: 'PreToolUse',
      tool_name: 'Write',
      tool_input: { file_path: join(dir, 'website', 'docs', 'page.md') },
      cwd: dir,
    }),
  });
  assert.equal(allowedProductWrite.status, 0, allowedProductWrite.stderr);
  assert.deepEqual(await mnemaNamedPaths(dir), []);
});

test('mnema-only repos pass USER_GATE, dynamically resolve .mnema, and emit aw-memory CLI commands', async (t) => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'aw-mnema-only-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const dir = join(base, 'repo');
  const home = join(base, 'home');
  const worktree = join(base, 'wt');
  const emptyRepo = join(base, 'empty');
  await mkdir(dir, { recursive: true });
  await mkdir(home, { recursive: true });
  await mkdir(emptyRepo, { recursive: true });
  await execFile('git', ['init', '-q'], { cwd: dir });
  await execFile('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  await execFile('git', ['config', 'user.name', 'Test'], { cwd: dir });
  await writeFile(join(dir, 'README.md'), 'legacy mnema project\n');
  await execFile('git', ['add', 'README.md'], { cwd: dir });
  await execFile('git', ['commit', '-q', '-m', 'init'], { cwd: dir });
  await execFile('git', ['worktree', 'add', '-q', worktree], { cwd: dir });

  const cleanEnv = { ...process.env, HOME: home, AW_MEMORY_DISCOVERY: 'off' };
  for (const key of Object.keys(cleanEnv)) {
    if (/^(AW_MEMORY_BIN|AW_MEMORY_STORE_DIR|AW_MEMORY_HOOKS_DISABLED|MNEMA_|AW_USER_SETTINGS|AW_HOME|CLAUDE_PROJECT_DIR|CLAUDE_SESSION_ID)/.test(key)) {
      delete cleanEnv[key];
    }
  }

  // Seed a real .mnema store as a pre-AW Mnema repo would have.
  const initRes = spawnSync(process.execPath, [CLI, 'init'], {
    cwd: dir, encoding: 'utf8', env: { ...cleanEnv, MNEMA_STORE_DIR: '.mnema' },
  });
  assert.equal(initRes.status, 0, initRes.stderr);
  const stageRes = spawnSync(process.execPath, [CLI, 'stage', 'legacy store stage'], {
    cwd: dir, encoding: 'utf8', env: { ...cleanEnv, MNEMA_STORE_DIR: '.mnema' },
  });
  assert.equal(stageRes.status, 0, stageRes.stderr);

  const { USER_GATE } = await import('./lib/memory/hook-install.mjs');
  const gateCheck = (cwd) => spawnSync('sh', ['-c', `${USER_GATE}; echo passed`], {
    cwd, encoding: 'utf8', env: { ...cleanEnv, CLAUDE_PROJECT_DIR: cwd },
  });
  assert.equal(gateCheck(dir).stdout.trim(), 'passed');
  assert.equal(gateCheck(worktree).stdout.trim(), 'passed');
  assert.equal(gateCheck(emptyRepo).stdout.trim(), '');

  assert.equal(resolveStoreDir({ cwd: dir, env: cleanEnv }), '.mnema');
  assert.equal(resolveStoreDir({ argv: ['boot', '--root', dir], cwd: home, env: cleanEnv }), '.mnema');
  assert.equal(resolveStoreDir({ argv: ['boot', '--root', '../repo'], cwd: home, env: cleanEnv }), '.mnema');
  assert.equal(resolveStoreDir({ cwd: worktree, env: cleanEnv }), '.mnema');

  // CLAUDE_PROJECT_DIR is honored only for non-untrusted hook calls; untrusted user hooks ignore cwd too.
  assert.equal(resolveStoreDir({ argv: ['hook', 'session-start'], cwd: home, env: { ...cleanEnv, CLAUDE_PROJECT_DIR: dir } }), '.mnema');
  assert.equal(resolveStoreDir({ argv: ['boot', '--lite'], cwd: home, env: { ...cleanEnv, CLAUDE_PROJECT_DIR: dir } }), '.aw/memory');
  assert.equal(resolveStoreDir({ argv: ['hook', 'session-start', '--codex-user'], cwd: home, env: { ...cleanEnv, CLAUDE_PROJECT_DIR: dir } }), '.aw/memory');
  for (const flag of ['--codex-user', '--antigravity-user', '--cursor-user', '--copilot-user', '--opencode-user']) {
    assert.equal(resolveStoreDir({ argv: ['hook', 'session-start', flag], cwd: dir, env: cleanEnv }), '.aw/memory');
  }

  // Outside-git boundary stops before env.HOME.
  const outsideDir = join(home, 'nested');
  await mkdir(join(home, '.mnema'), { recursive: true });
  await writeFile(join(home, '.mnema', 'events.jsonl'), '');
  await mkdir(outsideDir, { recursive: true });
  assert.equal(resolveStoreDir({ cwd: outsideDir, env: cleanEnv }), '.aw/memory');

  // Writing via stage in a .mnema-only repo skips .aw/bin/aw-memory (ensureShim).
  const dynamicStage = spawnSync(process.execPath, [CLI, 'stage', 'legacy store stage'], { cwd: dir, encoding: 'utf8', env: cleanEnv });
  assert.equal(dynamicStage.status, 0, dynamicStage.stderr);
  await assert.rejects(readdir(join(dir, '.aw')), { code: 'ENOENT' }, '.mnema-only stage must not create .aw/bin/aw-memory');

  const boot = spawnSync(process.execPath, [CLI, 'boot', '--lite'], { cwd: dir, encoding: 'utf8', env: cleanEnv });
  assert.equal(boot.status, 0, boot.stderr);
  assert.match(boot.stdout, /legacy store stage/);
  assert.match(boot.stdout, /\baw-memory\b/);
  assert.doesNotMatch(boot.stdout, /(?<![/.])\bmnema\b/i);

  const hook = spawnSync(process.execPath, [CLI, 'hook', 'session-start'], {
    cwd: dir,
    input: JSON.stringify({ session_id: 'mnema-only-s1', source: 'startup', cwd: dir }),
    encoding: 'utf8',
    env: cleanEnv,
  });
  assert.equal(hook.status, 0, hook.stderr);
  const ctx = JSON.parse(hook.stdout).hookSpecificOutput.additionalContext;
  assert.match(ctx, /legacy store stage/);
  assert.match(ctx, /\baw-memory\b/);
  assert.doesNotMatch(ctx.replaceAll(dir, '<REPO>'), /(?<![/.])\bmnema\b/i);
});

test('mixed repos prefer .aw/memory over .mnema and explicit store env overrides dynamic detection', async (t) => {
  const { dir, env, run } = await memoryProject(t);
  assert.equal(run(['stage', 'aw preferred stage']).status, 0);

  // Add a legacy .mnema store in the same repo.
  assert.equal(run(['init'], { extraEnv: { MNEMA_STORE_DIR: '.mnema' } }).status, 0);
  assert.equal(run(['stage', 'mnema legacy stage'], { extraEnv: { MNEMA_STORE_DIR: '.mnema' } }).status, 0);

  assert.equal(resolveStoreDir({ cwd: dir, env }), '.aw/memory');
  const boot = run(['boot', '--lite']);
  assert.equal(boot.status, 0, boot.stderr);
  assert.match(boot.stdout, /aw preferred stage/);
  assert.doesNotMatch(boot.stdout, /mnema legacy stage/);

  // In a .mnema-only repo, AW_MEMORY_STORE_DIR / MNEMA_STORE_DIR overrides dynamic detection.
  const mnemaOnly = await realpath(await mkdtemp(join(tmpdir(), 'aw-store-override-')));
  t.after(() => rm(mnemaOnly, { recursive: true, force: true }));
  await execFile('git', ['init', '-q'], { cwd: mnemaOnly });
  await mkdir(join(mnemaOnly, '.mnema'), { recursive: true });
  await writeFile(join(mnemaOnly, '.mnema', 'events.jsonl'), '');

  assert.equal(resolveStoreDir({ cwd: mnemaOnly, env }), '.mnema');
  const awOverride = mapEnvironment({ AW_MEMORY_STORE_DIR: '.custom/store' }, { cwd: mnemaOnly });
  assert.equal(awOverride.MNEMA_STORE_DIR, '.custom/store');
  const emptyMnemaWithAw = mapEnvironment({ MNEMA_STORE_DIR: '   ', AW_MEMORY_STORE_DIR: ' .custom/store ' }, { cwd: mnemaOnly });
  assert.equal(emptyMnemaWithAw.MNEMA_STORE_DIR, '.custom/store');
  const blankBoth = mapEnvironment({ MNEMA_STORE_DIR: '', AW_MEMORY_STORE_DIR: ' ' }, { cwd: mnemaOnly });
  assert.equal(blankBoth.MNEMA_STORE_DIR, '.mnema');
  const mnemaOverride = mapEnvironment({ MNEMA_STORE_DIR: '.explicit/store' }, { cwd: mnemaOnly });
  assert.equal(mnemaOverride.MNEMA_STORE_DIR, '.explicit/store');
});

test('AW card, PreCompact, UserPromptSubmit watchdog, and PreToolUse guard emit aw-memory with zero bare mnema commands', async (t) => {
  const { dir, run } = await memoryProject(t);
  assert.equal(run(['stage', 'C2 card naming check']).status, 0);
  const policyPath = join(dir, '.aw', 'memory', 'policy.yaml');
  const rawLines = (await readFile(policyPath, 'utf8')).split('\n');
  const comments = rawLines.filter((line) => line.startsWith('#'));
  const policy = JSON.parse(rawLines.filter((line) => !line.startsWith('#')).join('\n'));
  policy.guard = {
    ...(policy.guard ?? {}),
    rules: [{ id: 'warn-rm', pattern: '\\brm\\s+-rf\\b', action: 'warn', reason: 'Use trash instead of rm -rf.' }],
  };
  await writeFile(policyPath, `${[...comments, JSON.stringify(policy, null, 2)].join('\n')}\n`);

  const assertAwCliOnly = (text, label) => {
    const normalized = text.replaceAll(CLI, '<CLI>').replaceAll(dir, '<REPO>');
    assert.match(normalized, /\baw-memory\b/, `${label} mentions aw-memory`);
    assert.doesNotMatch(normalized, /(?<![/.])\bmnema\b/i, `${label} has zero bare mnema commands`);
  };

  // SessionStart lite
  const startLite = run(['hook', 'session-start'], {
    input: JSON.stringify({ session_id: 'c2-lite', source: 'startup', cwd: dir }),
  });
  assert.equal(startLite.status, 0, startLite.stderr);
  assertAwCliOnly(JSON.parse(startLite.stdout).hookSpecificOutput.additionalContext, 'SessionStart lite');

  // SessionStart full
  policy.context = { ...(policy.context ?? {}), boot: 'full' };
  await writeFile(policyPath, `${[...comments, JSON.stringify(policy, null, 2)].join('\n')}\n`);
  const startFull = run(['hook', 'session-start'], {
    input: JSON.stringify({ session_id: 'c2-full', source: 'startup', cwd: dir }),
  });
  assert.equal(startFull.status, 0, startFull.stderr);
  assertAwCliOnly(JSON.parse(startFull.stdout).hookSpecificOutput.additionalContext, 'SessionStart full');

  // PreCompact
  const preCompact = run(['hook', 'pre-compact'], {
    input: JSON.stringify({ session_id: 'c2-pc', cwd: dir }),
  });
  assert.equal(preCompact.status, 0, preCompact.stderr);
  assertAwCliOnly(preCompact.stdout, 'PreCompact');

  // UserPromptSubmit watchdog
  const transcriptPath = join(dir, 'transcript.jsonl');
  await writeFile(transcriptPath, `${JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 160000 } } })}\n`);
  const watchdog = run(['hook', 'user-prompt-submit'], {
    input: JSON.stringify({ session_id: 'c2-wd', transcript_path: transcriptPath, prompt: 'continue', cwd: dir }),
  });
  assert.equal(watchdog.status, 0, watchdog.stderr);
  assertAwCliOnly(JSON.parse(watchdog.stdout).hookSpecificOutput.additionalContext, 'UserPromptSubmit watchdog');

  // PreToolUse guard
  const guardRes = run(['hook', 'pre-tool-use'], {
    input: JSON.stringify({ session_id: 'c2-guard', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf tmp' }, cwd: dir }),
  });
  assert.equal(guardRes.status, 0, guardRes.stderr);
  assertAwCliOnly(JSON.parse(guardRes.stdout).hookSpecificOutput.additionalContext, 'PreToolUse guard');
});

test('post-commit skips .aw/memory-only commits and duplicate runs without ledger.duplicate_id', async (t) => {
  const { dir, run } = await memoryProject(t);
  const policyPath = join(dir, '.aw', 'memory', 'policy.yaml');
  const rawLines = (await readFile(policyPath, 'utf8')).split('\n');
  const comments = rawLines.filter((line) => line.startsWith('#'));
  const policy = JSON.parse(rawLines.filter((line) => !line.startsWith('#')).join('\n'));
  policy.auto_review = { ...(policy.auto_review ?? {}), trigger: [] };
  policy.freshness = { ...(policy.freshness ?? {}), trigger: [] };
  await writeFile(policyPath, `${[...comments, JSON.stringify(policy, null, 2)].join('\n')}\n`);

  await execFile('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  await execFile('git', ['config', 'user.name', 'Test'], { cwd: dir });
  await writeFile(join(dir, 'app.txt'), 'hello\n');
  await execFile('git', ['add', 'app.txt'], { cwd: dir });
  await execFile('git', ['commit', '-q', '-m', 'add app'], { cwd: dir });

  assert.equal(run(['hook', 'post-commit']).status, 0);
  const inboxPath = join(dir, '.aw', 'memory', 'inbox.jsonl');
  const firstLines = (await readFile(inboxPath, 'utf8')).trim().split('\n').filter(Boolean);
  assert.equal(firstLines.length, 1);

  // Duplicate run on same HEAD is a no-op.
  assert.equal(run(['hook', 'post-commit']).status, 0);
  const afterDup = (await readFile(inboxPath, 'utf8')).trim().split('\n').filter(Boolean);
  assert.equal(afterDup.length, 1);

  // Commit touching only .aw/memory/ is a no-op.
  await writeFile(join(dir, '.aw', 'memory', 'note.txt'), 'internal\n');
  await execFile('git', ['add', '.aw/memory/note.txt'], { cwd: dir });
  await execFile('git', ['commit', '-q', '-m', 'memory only'], { cwd: dir });
  assert.equal(run(['hook', 'post-commit']).status, 0);
  const afterAwOnly = (await readFile(inboxPath, 'utf8')).trim().split('\n').filter(Boolean);
  assert.equal(afterAwOnly.length, 1);

  const doctor = run(['doctor', '--json']);
  assert.equal(doctor.status, 0, doctor.stderr);
  assert.doesNotMatch(doctor.stdout, /ledger\.duplicate_id/);
});

test('installed Claude SessionStart hook omits matcher and removes legacy matcher on re-run', async (t) => {
  const { home, run } = await memoryProject(t);
  const settingsPath = join(home, '.claude', 'settings.json');
  await mkdir(join(home, '.claude'), { recursive: true });

  // Fresh install: no matcher key and never matcher: null.
  assert.equal(run(['hooks', 'install', '--user', '--settings', settingsPath]).status, 0);
  const freshRaw = await readFile(settingsPath, 'utf8');
  assert.doesNotMatch(freshRaw, /"matcher"\s*:\s*null/);
  const freshSettings = JSON.parse(freshRaw);
  const freshStart = freshSettings.hooks.SessionStart.find((g) => g.hooks?.some((h) => h.command?.includes('hook session-start')));
  assert.ok(freshStart);
  assert.equal(Object.hasOwn(freshStart, 'matcher'), false);

  // Legacy install with matcher: 'startup|resume|clear|compact': re-run deletes matcher.
  freshStart.matcher = 'startup|resume|clear|compact';
  await writeFile(settingsPath, `${JSON.stringify(freshSettings, null, 2)}\n`);
  assert.equal(run(['hooks', 'install', '--user', '--settings', settingsPath]).status, 0);
  const updatedRaw = await readFile(settingsPath, 'utf8');
  assert.doesNotMatch(updatedRaw, /"matcher"\s*:\s*null/);
  const updatedSettings = JSON.parse(updatedRaw);
  const updatedStart = updatedSettings.hooks.SessionStart.find((g) => g.hooks?.some((h) => h.command?.includes('hook session-start')));
  assert.ok(updatedStart);
  assert.equal(Object.hasOwn(updatedStart, 'matcher'), false);
});

test('linked worktree writes route to main .aw/memory with provenance and survive worktree removal', async (t) => {
  const { dir, run } = await memoryProject(t);
  const policyPath = join(dir, '.aw', 'memory', 'policy.yaml');
  const rawLines = (await readFile(policyPath, 'utf8')).split('\n');
  const comments = rawLines.filter((line) => line.startsWith('#'));
  const policy = JSON.parse(rawLines.filter((line) => !line.startsWith('#')).join('\n'));
  policy.auto_review = { ...(policy.auto_review ?? {}), trigger: [] };
  policy.freshness = { ...(policy.freshness ?? {}), trigger: [] };
  await writeFile(policyPath, `${[...comments, JSON.stringify(policy, null, 2)].join('\n')}\n`);

  await execFile('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  await execFile('git', ['config', 'user.name', 'Test'], { cwd: dir });
  await writeFile(join(dir, 'README.md'), 'main repo\n');
  await execFile('git', ['add', 'README.md'], { cwd: dir });
  await execFile('git', ['commit', '-q', '-m', 'init'], { cwd: dir });

  const wt = join(dir, '.claude', 'worktrees', 'feat-c3');
  await mkdir(join(dir, '.claude', 'worktrees'), { recursive: true });
  await execFile('git', ['worktree', 'add', '-q', '-b', 'feat/c3-wt', wt], { cwd: dir });
  t.after(async () => {
    await execFile('git', ['worktree', 'remove', '--force', wt], { cwd: dir }).catch(() => {});
  });

  await mkdir(join(wt, 'src'), { recursive: true });
  await writeFile(join(wt, 'src', 'feature.txt'), 'c3 feature\n');
  await execFile('git', ['add', 'src/feature.txt'], { cwd: wt });
  await execFile('git', ['commit', '-q', '-m', 'feature commit'], { cwd: wt });

  const attemptRes = run(
    ['attempt', 'c3 worktree attempt', '--thread', 'c3-wt', '--verdict', 'confirmed', '--result', '100% pass'],
    { cwd: wt },
  );
  assert.equal(attemptRes.status, 0, attemptRes.stderr);

  const recRes = run([
    'record', 'decision',
    '--subject', 'c3 worktree decision',
    '--statement', 'Linked worktree decisions land in main store.',
    '--evidence', 'file:src/feature.txt',
    '--json',
  ], { cwd: wt });
  assert.equal(recRes.status, 0, recRes.stderr);
  const recorded = JSON.parse(recRes.stdout);
  assert.equal(recorded.status, 'accepted');
  assert.equal(recorded.accepted_by, 'agent-direct');
  assert.equal(recorded.origin_branch, 'feat/c3-wt');
  assert.equal(recorded.origin_worktree, wt);

  const transcript = join(wt, 'transcript.jsonl');
  const failCall = (id) => [
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'npm run build' } }] } }),
    JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: 'Exit code 1\nError: missing module' }] } }),
  ];
  await writeFile(transcript, `${[...failCall('c1'), ...failCall('c2')].join('\n')}\n`);
  const stopRes = run(['hook', 'stop'], {
    cwd: wt,
    input: JSON.stringify({
      session_id: 'aw-c3-stop',
      transcript_path: transcript,
      cwd: wt,
      hook_event_name: 'Stop',
      stop_hook_active: false,
    }),
    extraEnv: { AW_MEMORY_SCHEDULE: 'off' },
  });
  assert.equal(stopRes.status, 0, stopRes.stderr);

  await execFile('git', ['worktree', 'remove', '--force', wt], { cwd: dir });

  assert.deepEqual(await mnemaNamedPaths(dir), []);
  const events = (await readFile(join(dir, '.aw', 'memory', 'events.jsonl'), 'utf8'))
    .trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
  const inbox = (await readFile(join(dir, '.aw', 'memory', 'inbox.jsonl'), 'utf8'))
    .trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));

  assert.ok(events.some((r) => r.type === 'experiment' && r.origin_branch === 'feat/c3-wt' && r.origin_worktree === wt));
  assert.ok(events.some((r) => r.id === recorded.id && r.status === 'accepted' && r.accepted_by === 'agent-direct' && r.origin_branch === 'feat/c3-wt' && r.origin_worktree === wt));
  assert.ok(inbox.some((r) => r.tags?.includes('auto-capture') && r.origin_branch === 'feat/c3-wt' && r.origin_worktree === wt));
});

test('tracked .aw/memory copy in linked worktree is shadowed with one-time SessionStart notice', async (t) => {
  const { dir, run } = await memoryProject(t);
  await execFile('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  await execFile('git', ['config', 'user.name', 'Test'], { cwd: dir });
  await writeFile(join(dir, 'README.md'), 'main repo\n');
  await execFile('git', ['add', 'README.md'], { cwd: dir });
  await execFile('git', ['commit', '-q', '-m', 'init'], { cwd: dir });

  assert.equal(run(['stage', 'Main live stage only']).status, 0);

  const wt = join(dir, '.claude', 'worktrees', 'shadow-aw');
  await mkdir(join(dir, '.claude', 'worktrees'), { recursive: true });
  await execFile('git', ['worktree', 'add', '-q', '-b', 'feat/shadow-aw', wt], { cwd: dir });
  t.after(async () => {
    await execFile('git', ['worktree', 'remove', '--force', wt], { cwd: dir }).catch(() => {});
  });

  assert.equal(run(['init', '--root', wt], { cwd: wt }).status, 0);
  assert.equal(run(['stage', 'Stale worktree store stage', '--root', wt], { cwd: wt }).status, 0);
  await execFile('git', ['add', '-f', '.aw/memory/events.jsonl'], { cwd: wt });
  await execFile('git', ['commit', '-q', '-m', 'track worktree store'], { cwd: wt });
  const wtSnapshotBefore = await readFile(join(wt, '.aw', 'memory', 'events.jsonl'), 'utf8');

  const bootRes = run(['boot', '--lite'], { cwd: wt });
  assert.equal(bootRes.status, 0, bootRes.stderr);
  assert.match(bootRes.stdout, /Main live stage only/);
  assert.doesNotMatch(bootRes.stdout, /Stale worktree store stage/);

  const attRes = run(['attempt', 'shadow-write-check', '--thread', 'shadow', '--verdict', 'running'], { cwd: wt });
  assert.equal(attRes.status, 0, attRes.stderr);
  assert.equal(await readFile(join(wt, '.aw', 'memory', 'events.jsonl'), 'utf8'), wtSnapshotBefore);
  assert.match(await readFile(join(dir, '.aw', 'memory', 'events.jsonl'), 'utf8'), /shadow-write-check/);

  const firstStart = run(['hook', 'session-start'], {
    cwd: wt,
    input: JSON.stringify({ session_id: 'aw-shadow-s1', source: 'startup', cwd: wt }),
  });
  assert.equal(firstStart.status, 0, firstStart.stderr);
  const firstCtx = JSON.parse(firstStart.stdout).hookSpecificOutput.additionalContext;
  assert.match(firstCtx, /Main live stage only/);
  assert.doesNotMatch(firstCtx, /Stale worktree store stage/);
  // The notice is volatile (mnema M1): SessionStart stays cache-stable and the first prompt carries it, once.
  assert.doesNotMatch(firstCtx, /Shadowed store in worktree/);
  const firstPrompt = run(['hook', 'user-prompt-submit'], {
    cwd: wt,
    input: JSON.stringify({ session_id: 'aw-shadow-s1', prompt: 'go', cwd: wt }),
  });
  assert.equal(firstPrompt.status, 0, firstPrompt.stderr);
  assert.match(JSON.parse(firstPrompt.stdout).hookSpecificOutput.additionalContext, /Shadowed store in worktree .* is ignored; using main checkout store/);

  const hookState = JSON.parse(await readFile(join(dir, '.aw', 'memory', 'cache', 'hook-state.json'), 'utf8'));
  assert.equal(hookState.sessions['aw-shadow-s1']?.worktree_shadow_noticed, true);

  const secondResume = run(['hook', 'session-start'], {
    cwd: wt,
    input: JSON.stringify({ session_id: 'aw-shadow-s1', source: 'resume', cwd: wt }),
  });
  assert.equal(secondResume.status, 0, secondResume.stderr);
  const secondCtx = JSON.parse(secondResume.stdout).hookSpecificOutput.additionalContext;
  assert.doesNotMatch(secondCtx, /Shadowed store in worktree/);

  assert.deepEqual(await mnemaNamedPaths(dir), []);
});

test('resolveStoreDir in a linked worktree prefers main checkout store layout over tracked worktree .mnema', async (t) => {
  const { dir, home, env } = await memoryProject(t);
  await execFile('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  await execFile('git', ['config', 'user.name', 'Test'], { cwd: dir });
  await writeFile(join(dir, 'README.md'), 'main repo\n');
  await execFile('git', ['add', 'README.md'], { cwd: dir });
  await execFile('git', ['commit', '-q', '-m', 'init'], { cwd: dir });

  const wt = join(dir, '.claude', 'worktrees', 'tracked-mnema');
  await mkdir(join(dir, '.claude', 'worktrees'), { recursive: true });
  await execFile('git', ['worktree', 'add', '-q', '-b', 'feat/tracked-mnema', wt], { cwd: dir });
  t.after(async () => {
    await execFile('git', ['worktree', 'remove', '--force', wt], { cwd: dir }).catch(() => {});
  });

  await mkdir(join(wt, '.mnema'), { recursive: true });
  await writeFile(join(wt, '.mnema', 'events.jsonl'), '');
  await execFile('git', ['add', '-f', '.mnema/events.jsonl'], { cwd: wt });
  await execFile('git', ['commit', '-q', '-m', 'track legacy mnema in worktree'], { cwd: wt });

  assert.equal(resolveStoreDir({ cwd: wt, env }), '.aw/memory');
  assert.equal(
    resolveStoreDir({ argv: ['hook', 'session-start'], cwd: home, env: { ...env, CLAUDE_PROJECT_DIR: wt } }),
    '.aw/memory',
  );
  // Explicit --root keeps the target worktree's own store layout without redirecting via main.
  assert.equal(resolveStoreDir({ argv: ['boot', '--root', wt], cwd: home, env }), '.mnema');

  // Empty main + stale worktree .mnema returns '.aw/memory' (never falling back to worktree .mnema).
  const emptyBase = await realpath(await mkdtemp(join(tmpdir(), 'aw-empty-main-')));
  t.after(() => rm(emptyBase, { recursive: true, force: true }));
  const emptyMain = join(emptyBase, 'main');
  const emptyWt = join(emptyBase, 'wt');
  await mkdir(emptyMain);
  await execFile('git', ['init', '-q'], { cwd: emptyMain });
  await execFile('git', ['config', 'user.email', 'test@example.com'], { cwd: emptyMain });
  await execFile('git', ['config', 'user.name', 'Test'], { cwd: emptyMain });
  await writeFile(join(emptyMain, 'README.md'), 'empty main\n');
  await execFile('git', ['add', 'README.md'], { cwd: emptyMain });
  await execFile('git', ['commit', '-q', '-m', 'init'], { cwd: emptyMain });
  await execFile('git', ['worktree', 'add', '-q', '-b', 'feat/empty-main', emptyWt], { cwd: emptyMain });
  t.after(async () => {
    await execFile('git', ['worktree', 'remove', '--force', emptyWt], { cwd: emptyMain }).catch(() => {});
  });
  await mkdir(join(emptyWt, '.mnema'), { recursive: true });
  await writeFile(join(emptyWt, '.mnema', 'events.jsonl'), '');
  assert.equal(resolveStoreDir({ cwd: emptyWt, env }), '.aw/memory');
});

test('unmerged branch B record shows [branch: B] (branch only) on aw-memory boot --lite and renders plain post-merge', async (t) => {
  const { dir, run } = await memoryProject(t);
  await execFile('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  await execFile('git', ['config', 'user.name', 'Test'], { cwd: dir });
  await writeFile(join(dir, 'README.md'), 'main repo\n');
  await execFile('git', ['add', 'README.md'], { cwd: dir });
  await execFile('git', ['commit', '-q', '-m', 'init'], { cwd: dir });

  const wt = join(dir, '.claude', 'worktrees', 'branch-b');
  await mkdir(join(dir, '.claude', 'worktrees'), { recursive: true });
  await execFile('git', ['worktree', 'add', '-q', '-b', 'feat/branch-b', wt], { cwd: dir });
  t.after(async () => {
    await execFile('git', ['worktree', 'remove', '--force', wt], { cwd: dir }).catch(() => {});
  });

  await mkdir(join(wt, 'src'), { recursive: true });
  await writeFile(join(wt, 'src', 'only-on-b.txt'), 'branch b only\n');
  await execFile('git', ['add', 'src/only-on-b.txt'], { cwd: wt });
  await execFile('git', ['commit', '-q', '-m', 'branch b change'], { cwd: wt });

  const rec = run([
    'record', 'trap',
    '--subject', 'branch-b trap',
    '--statement', 'Branch B trap before merge.',
    '--evidence', 'file:src/only-on-b.txt',
    '--json',
  ], { cwd: wt });
  assert.equal(rec.status, 0, rec.stderr);
  const recJson = JSON.parse(rec.stdout);
  assert.equal(recJson.status, 'accepted');
  assert.equal(recJson.accepted_by, 'agent-direct');

  const bootBefore = run(['boot', '--lite'], { cwd: dir });
  assert.equal(bootBefore.status, 0, bootBefore.stderr);
  assert.match(bootBefore.stdout, /branch-b trap.*\[branch: feat\/branch-b\] \(branch only\)/);

  await execFile('git', ['merge', '--no-ff', '-q', 'feat/branch-b', '-m', 'merge feat/branch-b'], { cwd: dir });

  const bootAfter = run(['boot', '--lite'], { cwd: dir });
  assert.equal(bootAfter.status, 0, bootAfter.stderr);
  assert.match(bootAfter.stdout, /branch-b trap/);
  assert.doesNotMatch(bootAfter.stdout, /\[branch: feat\/branch-b\] \(branch only\)/);
});

test('single global com.aw-memory.upkeep installs, replaces, uninstalls, and migrates 3 legacy plists', async (t) => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'aw-global-sched-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const home = join(base, 'home');
  const fakeBin = join(base, 'fake-bin');
  const repoA = join(base, 'repo-a');
  const repoB = join(base, 'repo-b');
  const goneRepo = join(base, 'repo-gone');
  const launchAgents = join(home, 'Library', 'LaunchAgents');
  const schedDir = join(home, '.aw-memory', 'schedule');
  const launchctlLog = join(base, 'launchctl.log');
  const loadedDir = join(base, 'launchctl-loaded');
  await mkdir(home, { recursive: true });
  await mkdir(fakeBin, { recursive: true });
  await mkdir(repoA, { recursive: true });
  await mkdir(repoB, { recursive: true });
  await mkdir(launchAgents, { recursive: true });
  await mkdir(schedDir, { recursive: true });
  await mkdir(loadedDir, { recursive: true });

  // Fake launchctl tracks loaded labels in a state dir and records invocations.
  const fakeLaunchctl = join(fakeBin, 'launchctl');
  await writeFile(fakeLaunchctl, `#!/bin/sh
echo "$*" >> "${launchctlLog}"
case "$1" in
  print)
    label="\${2##*/}"
    [ -f "${loadedDir}/\${label}" ] || exit 1
    printf 'path = %s\\n' "$(cat "${loadedDir}/\${label}")"
    ;;
  bootout)
    label="\${2##*/}"
    rm -f "${loadedDir}/\${label}"
    exit 0
    ;;
  bootstrap)
    name=$(basename "$3" .plist)
    printf '%s\\n' "$3" > "${loadedDir}/\${name}"
    exit 0
    ;;
esac
exit 0
`, 'utf8');
  await chmod(fakeLaunchctl, 0o755);

  const preload = fromRepoRoot('scripts', 'lib', 'mnema-preload.mjs');
  const brandEnvMod = fromRepoRoot('scripts', 'lib', 'aw-brand-env.mjs');
  const scheduleMod = fromRepoRoot('scripts', 'lib', 'memory', 'schedule.mjs');
  const aiConfigMod = fromRepoRoot('scripts', 'lib', 'memory', 'ai-config.mjs');
  const projectsMod = fromRepoRoot('packages', 'mnema', 'lib', 'memory', 'projects.mjs');

  const script = `
    import assert from 'node:assert/strict';
    import { readdir, readFile, writeFile } from 'node:fs/promises';
    import { join } from 'node:path';
    import { applyAwBrandDefaults } from ${JSON.stringify(brandEnvMod)};
    import { installSchedule, renderUpkeepScript, scheduleId, scheduleStatus, uninstallSchedule } from ${JSON.stringify(scheduleMod)};
    import { readProjectsRegistry } from ${JSON.stringify(projectsMod)};
    import { machineContext } from ${JSON.stringify(aiConfigMod)};

    const home = ${JSON.stringify(home)};
    const repoA = ${JSON.stringify(repoA)};
    const repoB = ${JSON.stringify(repoB)};
    const goneRepo = ${JSON.stringify(goneRepo)};
    const launchAgents = ${JSON.stringify(launchAgents)};
    const schedDir = ${JSON.stringify(schedDir)};
    const loadedDir = ${JSON.stringify(loadedDir)};
    const launchctlLog = ${JSON.stringify(launchctlLog)};
    const fakeLaunchctl = ${JSON.stringify(fakeLaunchctl)};

    for (const [id, rootPath] of [[scheduleId(repoA), repoA], [scheduleId(repoB), repoB], [scheduleId(goneRepo), goneRepo]]) {
      await writeFile(join(schedDir, id + '.sh'), "#!/bin/sh\\nroot='" + rootPath + "'\\n", 'utf8');
      await writeFile(join(schedDir, id + '.log'), 'legacy log\\n', 'utf8');
      await writeFile(join(launchAgents, 'com.aw-memory.upkeep.' + id + '.plist'), '<plist/>\\n', 'utf8');
      await writeFile(join(loadedDir, 'com.aw-memory.upkeep.' + id), '', 'utf8');
    }
    await writeFile(join(launchAgents, 'com.example.unrelated.plist'), '<plist>keep</plist>\\n', 'utf8');

    const env = { ...process.env, AW_HOME: home, HOME: home, AW_MEMORY_DISCOVERY: 'off' };
    const ctxOverrides = { platform: 'darwin', home, uid: 501, env, bins: { launchctl: fakeLaunchctl } };

    const installed = await installSchedule(null, { context: ctxOverrides });
    assert.equal(installed.ok, true);
    assert.equal(installed.scheduler, 'launchd');
    assert.equal(installed.load, 'loaded');

    const reg = await readProjectsRegistry(machineContext({ env, home }));
    assert.equal(reg.path, join(home, '.aw-memory', 'projects.json'));
    assert.deepEqual(reg.projects.map((p) => p.root).sort(), [repoA, repoB].sort());

    assert.deepEqual((await readdir(launchAgents)).sort(), ['com.aw-memory.upkeep.plist', 'com.example.unrelated.plist']);
    assert.deepEqual((await readdir(schedDir)).sort(), ['upkeep.sh']);
    const scriptText = await readFile(join(schedDir, 'upkeep.sh'), 'utf8');
    assert.match(scriptText, /upkeep --all --background/);
    // When AW_HOME === HOME, upkeep.sh omits AW_HOME= and MNEMA_HOME= so plain scheduleStatus matches.
    assert.doesNotMatch(scriptText, /AW_HOME=/);
    assert.doesNotMatch(scriptText, /MNEMA_HOME=/);

    const customHomeScript = renderUpkeepScript({
      platform: 'darwin',
      home: join(home, 'custom-aw-home'),
      env: applyAwBrandDefaults({ HOME: home, AW_HOME: join(home, 'custom-aw-home') }),
    });
    assert.match(customHomeScript, /AW_HOME=/);

    const plainStatus = await scheduleStatus(null, {
      context: { platform: 'darwin', home, uid: 501, env: applyAwBrandDefaults({ HOME: home, AW_MEMORY_DISCOVERY: 'off' }), bins: { launchctl: fakeLaunchctl } },
    });
    assert.equal(plainStatus.script.current, true);

    const calls = await readFile(launchctlLog, 'utf8');
    assert.match(calls, new RegExp('bootout gui/501/com\\\\.aw-memory\\\\.upkeep\\\\.' + scheduleId(repoA)));
    assert.match(calls, new RegExp('bootstrap gui/501 ' + join(launchAgents, 'com.aw-memory.upkeep.plist').replace(/[.*+?^$()|[\\]\\\\]/g, '\\\\$&')));

    const again = await installSchedule(null, { context: ctxOverrides });
    assert.equal(again.load, 'already loaded');

    await writeFile(join(launchAgents, 'com.aw-memory.upkeep.plist'), '<plist>stale</plist>\\n', 'utf8');
    const replaced = await installSchedule(null, { context: ctxOverrides });
    assert.equal(replaced.load, 'reloaded');

    const status = await scheduleStatus(null, { context: ctxOverrides });
    assert.equal(status.installed, true);
    assert.equal(status.projects.length, 2);

    const uninstalled = await uninstallSchedule(null, { context: ctxOverrides });
    assert.equal(uninstalled.ok, true);
    assert.deepEqual(await readdir(launchAgents), ['com.example.unrelated.plist']);
    assert.deepEqual(await readdir(schedDir), []);
    assert.equal((await readProjectsRegistry(machineContext({ env, home }))).projects.length, 2);
  `;

  const env = { ...process.env, AW_HOME: home, HOME: home, PATH: `${fakeBin}:${process.env.PATH}`, AW_MEMORY_DISCOVERY: 'off' };
  delete env.MNEMA_HOME;
  const run = spawnSync(process.execPath, ['--import', preload, '--input-type=module', '-e', script], {
    cwd: fromRepoRoot(),
    encoding: 'utf8',
    env,
    timeout: 60_000,
  });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(await mnemaNamedPaths(home), []);
});

test('runScheduledUpkeepAll prunes stale paths, repairs .aw/memory & .mnema repos, skips 0-byte stores, and isolates errors', async (t) => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'aw-upkeep-all-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const home = join(base, 'home');
  const awRepo = join(base, 'aw-repo');
  const mnemaRepo = join(base, 'mnema-repo');
  const emptyRepo = join(base, 'empty-repo');
  const failRepo = join(base, 'fail-repo');
  const missingRepo = join(base, 'missing-repo');
  await mkdir(home, { recursive: true });
  for (const dir of [awRepo, mnemaRepo, emptyRepo, failRepo]) {
    await mkdir(dir, { recursive: true });
    await execFile('git', ['init', '-q'], { cwd: dir });
  }
  await mkdir(join(awRepo, '.aw', 'memory'), { recursive: true });
  await writeFile(join(awRepo, '.aw', 'memory', 'events.jsonl'), '{"id":"r1","type":"decision","subject":"s","statement":"t","created_at":"2026-01-01T00:00:00Z"}\n');
  await mkdir(join(mnemaRepo, '.mnema'), { recursive: true });
  await writeFile(join(mnemaRepo, '.mnema', 'events.jsonl'), '{"id":"r2","type":"decision","subject":"s","statement":"t","created_at":"2026-01-01T00:00:00Z"}\n');
  await mkdir(join(emptyRepo, '.aw', 'memory'), { recursive: true });
  await writeFile(join(emptyRepo, '.aw', 'memory', 'events.jsonl'), '');
  await mkdir(join(failRepo, '.aw', 'memory'), { recursive: true });
  await writeFile(join(failRepo, '.aw', 'memory', 'events.jsonl'), '{"id":"r3","type":"decision","subject":"s","statement":"t","created_at":"2026-01-01T00:00:00Z"}\n');

  const preload = fromRepoRoot('scripts', 'lib', 'mnema-preload.mjs');
  const scheduleMod = fromRepoRoot('scripts', 'lib', 'memory', 'schedule.mjs');
  const aiConfigMod = fromRepoRoot('scripts', 'lib', 'memory', 'ai-config.mjs');
  const projectsMod = fromRepoRoot('packages', 'mnema', 'lib', 'memory', 'projects.mjs');

  const script = `
    import assert from 'node:assert/strict';
    import { mkdir, readFile, rm } from 'node:fs/promises';
    import { join } from 'node:path';
    import { machineContext } from ${JSON.stringify(aiConfigMod)};
    import { registerProject, readProjectsRegistry } from ${JSON.stringify(projectsMod)};
    import { runScheduledUpkeepAll } from ${JSON.stringify(scheduleMod)};

    const home = ${JSON.stringify(home)};
    const awRepo = ${JSON.stringify(awRepo)};
    const mnemaRepo = ${JSON.stringify(mnemaRepo)};
    const emptyRepo = ${JSON.stringify(emptyRepo)};
    const failRepo = ${JSON.stringify(failRepo)};
    const missingRepo = ${JSON.stringify(missingRepo)};
    const cli = ${JSON.stringify(CLI)};

    const env = { ...process.env, AW_HOME: home, MNEMA_HOME: home, HOME: home, AW_MEMORY_DISCOVERY: 'off', MNEMA_STORE_DIR: '.aw/memory' };
    const regCtx = machineContext({ env, home });
    await mkdir(missingRepo, { recursive: true });
    for (const dir of [awRepo, mnemaRepo, emptyRepo, failRepo, missingRepo]) {
      await registerProject(dir, regCtx);
    }
    await rm(missingRepo, { recursive: true, force: true });

    const ranCalls = [];
    const summary = await runScheduledUpkeepAll({
      context: { home, env, bin: cli },
      runProject: async (root, opts) => {
        ranCalls.push({ root, storeDir: opts.env.MNEMA_STORE_DIR });
        if (root === failRepo) throw new Error('boom-upkeep');
        return { ok: true, summary: 'ok ' + opts.env.MNEMA_STORE_DIR };
      },
    });

    assert.equal(summary.registry_path, join(home, '.aw-memory', 'projects.json'));
    assert.equal(summary.ok, false, 'one failed project sets overall ok: false');
    assert.deepEqual(summary.pruned, [missingRepo]);
    assert.equal(summary.total, 4);
    assert.equal(summary.ran, 2);
    assert.equal(summary.skipped, 1);
    assert.equal(summary.failed, 1);
    assert.deepEqual(ranCalls.map((c) => [c.root, c.storeDir]), [
      [awRepo, '.aw/memory'],
      [mnemaRepo, '.mnema'],
      [failRepo, '.aw/memory'],
    ]);

    assert.equal((await readFile(join(awRepo, '.git', 'aw-memory-bin'), 'utf8')).trim(), cli);
    assert.match(await readFile(join(awRepo, '.gitattributes'), 'utf8'), /^\\.aw\\/memory\\/\\*\\.jsonl merge=aw-ledger$/m);
    await readFile(join(awRepo, '.aw', 'memory', '.gitignore'), 'utf8');
    assert.match(await readFile(join(awRepo, '.git', 'hooks', 'post-commit'), 'utf8'), /aw-memory/);

    assert.equal((await readFile(join(mnemaRepo, '.git', 'aw-memory-bin'), 'utf8')).trim(), cli);
    assert.match(await readFile(join(mnemaRepo, '.gitattributes'), 'utf8'), /^\\.mnema\\/\\*\\.jsonl merge=aw-ledger$/m);
    await readFile(join(mnemaRepo, '.mnema', '.gitignore'), 'utf8');
    assert.match(await readFile(join(mnemaRepo, '.git', 'hooks', 'post-commit'), 'utf8'), /aw-memory/);

    const afterReg = await readProjectsRegistry(regCtx);
    assert.equal(afterReg.projects.some((p) => p.root === missingRepo), false);
  `;

  const cleanEnv = { ...process.env, AW_HOME: home, HOME: home, AW_MEMORY_DISCOVERY: 'off' };
  delete cleanEnv.MNEMA_HOME;
  const run = spawnSync(process.execPath, ['--import', preload, '--input-type=module', '-e', script], {
    cwd: fromRepoRoot(),
    encoding: 'utf8',
    env: cleanEnv,
    timeout: 60_000,
  });
  assert.equal(run.status, 0, run.stderr);

  const awDriver = await execFile('git', ['config', '--local', '--get', 'merge.aw-ledger.driver'], { cwd: awRepo });
  assert.match(awDriver.stdout, /aw-memory-bin/);
  const mnemaDriver = await execFile('git', ['config', '--local', '--get', 'merge.aw-ledger.driver'], { cwd: mnemaRepo });
  assert.match(mnemaDriver.stdout, /aw-memory-bin/);
});

test('discoverCli("claude") prefers highest-semver desktop bundle over older PATH binary', async (t) => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'aw-discover-claude-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const home = join(base, 'home');
  const pathDir = join(base, 'bin');
  const pathClaude = join(pathDir, 'claude');
  const desktopBuild = join(home, 'Library', 'Application Support', 'Claude', 'claude-code', '2.9.10', 'abc123', 'claude.app', 'Contents', 'MacOS', 'claude');
  await mkdir(pathDir, { recursive: true });
  await mkdir(join(desktopBuild, '..'), { recursive: true });
  await writeFile(pathClaude, '#!/bin/sh\necho "2.1.10 (Claude Code)"\n', 'utf8');
  await writeFile(desktopBuild, '#!/bin/sh\necho "2.9.10 (Claude Code)"\n', 'utf8');
  await chmod(pathClaude, 0o755);
  await chmod(desktopBuild, 0o755);

  const { machineContext } = await import('./lib/memory/ai-config.mjs');
  const { discoverCli } = await import('../packages/mnema/lib/memory/ai-cli.mjs');
  const ctx = machineContext({
    platform: 'darwin',
    home,
    systemDirs: [],
    env: { HOME: home, PATH: `${pathDir}:/usr/bin:/bin`, AW_MEMORY_DISCOVERY: 'on', MNEMA_DISCOVERY: 'on' },
  });
  const found = await discoverCli('claude', ctx);
  assert.equal(found.found, true);
  assert.equal(found.path, desktopBuild);
  assert.equal(found.source, 'desktop');
});

test('hooks status and setup --status report user-level hooks for claude, codex, cursor, and antigravity', async (t) => {
  const { dir, home, run } = await memoryProject(t);
  for (const target of ['claude', 'codex', 'cursor', 'antigravity']) {
    const install = run(['hooks', 'install', '--user', '--targets', target]);
    assert.equal(install.status, 0, install.stderr);
  }

  const hooksStatus = run(['hooks', 'status']);
  assert.equal(hooksStatus.status, 0, hooksStatus.stderr);
  assert.match(hooksStatus.stdout, /- claude: `[^`]*\.claude\/settings\.json` installed \(user-level\); CLI /);
  assert.match(hooksStatus.stdout, /- codex: `[^`]*\.codex\/hooks\.json` installed \(user-level\); CLI /);
  assert.match(hooksStatus.stdout, /- cursor: `[^`]*\.cursor\/hooks\.json` installed \(user-level\); CLI /);
  assert.match(hooksStatus.stdout, /- antigravity: `[^`]*\.gemini\/config\/hooks\.json` installed \(user-level\); CLI /);
  assert.doesNotMatch(hooksStatus.stdout, /MISSING/);

  const hooksStatusJson = run(['hooks', 'status', '--json']);
  assert.equal(hooksStatusJson.status, 0, hooksStatusJson.stderr);
  const parsed = JSON.parse(hooksStatusJson.stdout);
  for (const targetName of ['claude', 'codex', 'cursor', 'antigravity']) {
    const entry = parsed.targets.find((item) => item.target === targetName);
    assert.ok(entry, `missing target ${targetName}`);
    assert.equal(entry.installed, false);
    assert.equal(entry.user_installed, true);
    assert.equal(entry.scope, 'user');
    assert.equal(entry.user_bin_exists, true);
  }

  const setupStatus = run(['setup', '--status']);
  assert.equal(setupStatus.status, 0, setupStatus.stderr);
  assert.match(setupStatus.stdout, /Claude Code: connected \(user-level\)/);
  assert.match(setupStatus.stdout, /Codex: connected \(user-level\)/);
  assert.match(setupStatus.stdout, /Cursor: connected \(user-level\)/);
  assert.match(setupStatus.stdout, /Antigravity: connected \(user-level\)/);

  const { detectEnvironment } = await import('./lib/memory/setup-detect.mjs');
  const detectedNoRoot = await detectEnvironment({
    root: null,
    home,
    probeNetwork: false,
    systemDirs: [],
    systemAppDirs: [],
    env: { HOME: home, AW_HOME: home, AW_MEMORY_DISCOVERY: 'off' },
  });
  assert.ok(detectedNoRoot.existing.hooks, 'detectEnvironment without root still reports user-level hooks');
  for (const targetName of ['claude', 'codex', 'cursor', 'antigravity']) {
    const entry = detectedNoRoot.existing.hooks.targets.find((item) => item.target === targetName);
    assert.ok(entry, `missing target ${targetName} when root is null`);
    assert.equal(entry.installed, false);
    assert.equal(entry.user_installed, true);
    assert.equal(entry.scope, 'user');
  }
  assert.ok(dir);
});

async function createFakeSchedulerBin(base) {
  const fakeBin = join(base, 'fake-bin');
  const loadedDir = join(base, 'sched-loaded');
  await mkdir(fakeBin, { recursive: true });
  await mkdir(loadedDir, { recursive: true });

  const fakeLaunchctl = join(fakeBin, 'launchctl');
  await writeFile(fakeLaunchctl, `#!/bin/sh
case "$1" in
  print)
    label="\${2##*/}"
    [ -f "${loadedDir}/\${label}" ] || exit 1
    printf 'path = %s\\n' "$(cat "${loadedDir}/\${label}")"
    ;;
  bootout)
    label="\${2##*/}"
    rm -f "${loadedDir}/\${label}"
    exit 0
    ;;
  bootstrap)
    name=$(basename "$3" .plist)
    printf '%s\\n' "$3" > "${loadedDir}/\${name}"
    exit 0
    ;;
esac
exit 0
`, 'utf8');
  await chmod(fakeLaunchctl, 0o755);

  const fakeSystemctl = join(fakeBin, 'systemctl');
  await writeFile(fakeSystemctl, `#!/bin/sh
[ "$1" = "--user" ] && shift
case "$1" in
  show-environment|daemon-reload) exit 0 ;;
  is-enabled)
    [ -f "${loadedDir}/$2" ] && exit 0
    exit 1
    ;;
  enable)
    unit="$2"
    [ "$unit" = "--now" ] && unit="$3"
    touch "${loadedDir}/\${unit}"
    exit 0
    ;;
  disable)
    unit="$2"
    [ "$unit" = "--now" ] && unit="$3"
    rm -f "${loadedDir}/\${unit}"
    exit 0
    ;;
esac
exit 0
`, 'utf8');
  await chmod(fakeSystemctl, 0o755);

  const fakeCrontab = join(fakeBin, 'crontab');
  await writeFile(fakeCrontab, `#!/bin/sh
[ "$1" = "-l" ] && { echo "no crontab for user" >&2; exit 1; }
exit 0
`, 'utf8');
  await chmod(fakeCrontab, 0o755);

  return fakeBin;
}

test('aw-memory doctor --harness claude reports healthy across user hooks, settings, scheduler, global links, and store', async (t) => {
  const { dir, home, env, run } = await memoryProject(t);
  const claudeDir = join(home, '.claude');
  const settingsPath = join(claudeDir, 'settings.json');
  const agentsRoot = join(home, '.agents');
  const fakeBin = await createFakeSchedulerBin(home);
  await mkdir(claudeDir, { recursive: true });
  await mkdir(join(claudeDir, 'agents'), { recursive: true });
  await mkdir(join(claudeDir, 'rules'), { recursive: true });
  await mkdir(join(agentsRoot, 'global'), { recursive: true });
  await mkdir(join(agentsRoot, 'claude-agents'), { recursive: true });
  await mkdir(join(agentsRoot, 'rules'), { recursive: true });

  const extraEnv = {
    AW_HOME: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    AW_USER_SETTINGS: settingsPath,
    AW_MEMORY_BIN: CLI,
    PATH: `${fakeBin}:${env.PATH ?? ''}`,
  };

  const hooksRes = run(['hooks', 'install', '--user', '--targets', 'claude'], { extraEnv });
  assert.equal(hooksRes.status, 0, hooksRes.stderr);

  const installedSettings = JSON.parse(await readFile(settingsPath, 'utf8'));
  installedSettings.autoMemoryEnabled = false;
  installedSettings.autoDreamEnabled = false;
  installedSettings.modelSettings = {
    'claude-sonnet-4-6': { autoCompactWindow: 300000 },
  };
  await writeFile(settingsPath, `${JSON.stringify(installedSettings, null, 2)}\n`, 'utf8');

  const globalMd = join(agentsRoot, 'global', 'CLAUDE.md');
  const agentMd = join(agentsRoot, 'claude-agents', 'scout.md');
  const ruleMd = join(agentsRoot, 'rules', 'aw-always.md');
  await writeFile(globalMd, '# Global Rules\nSee ~/.agents/skills for workflows.\n', 'utf8');
  await writeFile(agentMd, '# Scout\n', 'utf8');
  await writeFile(ruleMd, '# Always\n', 'utf8');
  await symlink(globalMd, join(claudeDir, 'CLAUDE.md'));
  await symlink(agentMd, join(claudeDir, 'agents', 'scout.md'));
  await symlink(ruleMd, join(claudeDir, 'rules', 'aw-always.md'));

  await writeFile(join(dir, 'sample.txt'), 'sample\n', 'utf8');
  const recordRes = run(
    ['record', 'decision', '--subject', 'doctor-baseline', '--statement', 'Use AW memory.', '--evidence', 'file:sample.txt'],
    { extraEnv },
  );
  assert.equal(recordRes.status, 0, recordRes.stderr);

  const schedRes = run(['schedule', 'install'], { extraEnv });
  assert.equal(schedRes.status, 0, schedRes.stderr);

  const cacheDir = join(dir, '.aw', 'memory', 'cache');
  await mkdir(cacheDir, { recursive: true });
  await writeFile(
    join(cacheDir, 'upkeep-last.json'),
    `${JSON.stringify({ schema: 'mnema.upkeep-run.v1', finished_at: new Date().toISOString(), status: 'ok' }, null, 2)}\n`,
    'utf8',
  );

  const jsonRes = run(['doctor', '--harness', 'claude', '--json'], { extraEnv });
  assert.equal(jsonRes.status, 0, jsonRes.stderr);
  const report = JSON.parse(jsonRes.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.harness, 'claude');
  assert.equal(report.healthy, true, JSON.stringify(report.issues));
  assert.equal(report.checks.hooks.ok, true);
  assert.equal(report.checks.hooks.bin, CLI);
  assert.equal(report.checks.auto_memory.ok, true);
  assert.equal(report.checks.auto_compact_window.ok, true);
  assert.equal(report.checks.scheduler.ok, true);
  assert.equal(report.checks.unmigrated_notes.ok, true);
  assert.equal(report.checks.global_files.ok, true);
  assert.equal(report.checks.hook_errors.ok, true);

  const textRes = run(['doctor', '--harness', 'claude'], { extraEnv });
  assert.equal(textRes.status, 0, textRes.stderr);
  assert.match(textRes.stdout, /Harness doctor \(claude\): healthy \(7\/7 checks passed\)/);
  assert.match(textRes.stdout, /\[pass\] hooks:/);
  assert.match(textRes.stdout, /\[pass\] auto_compact_window:/);
});

test('aw-memory doctor --harness claude flags settings, leak, note, and hook.log failures while skipping off-limits slugs', async (t) => {
  const { dir, home, env, run } = await memoryProject(t);
  const claudeDir = join(home, '.claude');
  const settingsPath = join(claudeDir, 'settings.json');
  const fakeBin = await createFakeSchedulerBin(home);
  await mkdir(claudeDir, { recursive: true });

  const extraEnv = {
    AW_HOME: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    AW_USER_SETTINGS: settingsPath,
    PATH: `${fakeBin}:${env.PATH ?? ''}`,
  };

  assert.equal(run(['hooks', 'install', '--user', '--targets', 'claude'], { extraEnv }).status, 0);
  const settings = JSON.parse(await readFile(settingsPath, 'utf8'));
  settings.autoMemoryEnabled = true;
  settings.autoDreamEnabled = false;
  delete settings.modelSettings;
  delete settings.autoCompactWindow;
  await writeFile(settingsPath, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');

  await writeFile(
    join(claudeDir, 'CLAUDE.md'),
    '# Global\nDo not edit /Users/example/work/private-repo/src/index.ts directly.\n',
    'utf8',
  );

  const slug = dir.replace(/[^a-zA-Z0-9]/g, '-');
  const noteDir = join(claudeDir, 'projects', slug, 'memory');
  await mkdir(noteDir, { recursive: true });
  await writeFile(join(claudeDir, 'projects', slug, 'session.jsonl'), `${JSON.stringify({ cwd: dir })}\n`, 'utf8');
  await writeFile(
    join(noteDir, 'note.md'),
    '---\nname: sample-note\ndescription: pending auto-memory note\ntype: feedback\n---\nPrefer running unit tests before merging.\n',
    'utf8',
  );

  const offLimitsDir = join(claudeDir, 'projects', '-Users-vault-secret', 'memory');
  await mkdir(offLimitsDir, { recursive: true });
  await writeFile(join(offLimitsDir, 'secret.md'), 'DO_NOT_READ_VAULT_SECRET\n', 'utf8');

  const cacheDir = join(dir, '.aw', 'memory', 'cache');
  await mkdir(cacheDir, { recursive: true });
  await writeFile(
    join(cacheDir, 'hook.log'),
    `${new Date().toISOString()} session-start error simulated hook failure\n`,
    'utf8',
  );

  const jsonRes = run(['doctor', '--harness', 'claude', '--json'], { extraEnv });
  assert.equal(jsonRes.status, 0, jsonRes.stderr);
  assert.doesNotMatch(jsonRes.stdout, /DO_NOT_READ_VAULT_SECRET|secret\.md/);
  const report = JSON.parse(jsonRes.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.harness, 'claude');
  assert.equal(report.healthy, false);
  assert.equal(report.checks.scheduler.ok, false);
  assert.equal(report.checks.auto_memory.ok, false);
  assert.equal(report.checks.auto_compact_window.ok, false);
  assert.equal(report.checks.global_files.ok, false);
  assert.ok(report.checks.global_files.findings.some((f) => f.kind === 'project_path_leak'));
  assert.equal(report.checks.unmigrated_notes.ok, false);
  assert.equal(report.checks.unmigrated_notes.total_notes, 1);
  assert.ok(report.checks.unmigrated_notes.off_limits_skipped >= 1);
  assert.equal(report.checks.hook_errors.ok, false);
  assert.equal(report.checks.hook_errors.hook_log_errors.length, 1);
});

test('AW_HOME !== HOME resolves ~/.claude/settings.json and ~/.aw-memory/projects.json under AW_HOME', async (t) => {
  const { home, env, run } = await memoryProject(t);
  const awHome = join(home, 'aw-home');
  const otherHome = join(home, 'other-home');
  const subRepo = join(home, 'sub-repo');
  const fakeBin = await createFakeSchedulerBin(home);
  await mkdir(awHome, { recursive: true });
  await mkdir(otherHome, { recursive: true });
  await mkdir(subRepo, { recursive: true });
  await execFile('git', ['init', '-q'], { cwd: subRepo });

  const { userSettingsPath } = await import('./lib/memory/hook-install.mjs');
  assert.equal(
    userSettingsPath({ AW_HOME: awHome, HOME: otherHome }),
    join(awHome, '.claude', 'settings.json'),
  );

  const extraEnv = {
    AW_HOME: awHome,
    HOME: otherHome,
    XDG_CONFIG_HOME: join(awHome, '.config'),
    AW_MEMORY_DISCOVERY: 'on',
    PATH: `${fakeBin}:${env.PATH ?? ''}`,
  };
  const hooksRes = run(['hooks', 'install', '--user', '--targets', 'claude'], { cwd: subRepo, extraEnv });
  assert.equal(hooksRes.status, 0, hooksRes.stderr);

  const initRes = run(['init'], { cwd: subRepo, extraEnv });
  assert.equal(initRes.status, 0, initRes.stderr);

  const awSettingsPath = join(awHome, '.claude', 'settings.json');
  const settings = JSON.parse(await readFile(awSettingsPath, 'utf8'));
  assert.ok(settings.hooks?.SessionStart?.length > 0);
  const missingHookPath = join(awHome, 'missing', 'aw-health-hook.mjs');
  settings.hooks.SessionStart.push({
    hooks: [{ type: 'command', command: `f="\${AW_HEALTH_HOOK:-${missingHookPath}}"; [ -f "$f" ] && node "$f" || true`, timeout: 5 }],
  });
  await writeFile(awSettingsPath, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');

  const registry = JSON.parse(await readFile(join(awHome, '.aw-memory', 'projects.json'), 'utf8'));
  assert.ok(registry.projects.some((p) => p.root === subRepo));

  const doctorRes = run(['doctor', '--harness', 'claude', '--json'], { cwd: subRepo, extraEnv });
  assert.equal(doctorRes.status, 0, doctorRes.stderr);
  const report = JSON.parse(doctorRes.stdout);
  assert.equal(report.checks.hooks.path, awSettingsPath);
  assert.equal(report.checks.hooks.ok, false);
  assert.ok(
    report.checks.hooks.broken_targets.some((item) => item.event === 'SessionStart' && item.path === missingHookPath),
    JSON.stringify(report.checks.hooks.broken_targets),
  );
  assert.equal(report.checks.global_files.claude_dir, join(awHome, '.claude'));
  assert.deepEqual(await readdir(otherHome), []);
});

test('gemini-cli is retired from MCP_CLIENTS, APP_IDS, mcpConfigPath, and setup --apps', async (t) => {
  const { MCP_CLIENTS, mcpConfigPath } = await import('./lib/memory/mcp-install.mjs');
  const { APP_IDS } = await import('./lib/memory/setup-detect.mjs');

  assert.equal(MCP_CLIENTS.includes('gemini-cli'), false);
  assert.equal(MCP_CLIENTS.includes('antigravity'), true);
  assert.equal(APP_IDS.includes('gemini-cli'), false);
  assert.equal(APP_IDS.includes('antigravity'), true);

  assert.throws(
    () => mcpConfigPath('gemini-cli', { root: '/tmp/repo' }),
    (error) => /gemini-cli/i.test(error.message) && /retired/i.test(error.message) && /antigravity/i.test(error.message),
  );

  const { run } = await memoryProject(t);
  const setupRes = run(['setup', '--apps', 'gemini-cli']);
  assert.notEqual(setupRes.status, 0);
  const output = `${setupRes.stderr}\n${setupRes.stdout}`;
  assert.match(output, /gemini-cli/i);
  assert.match(output, /antigravity/i);
});

test('bridge exposes nonGitChoicesPath under ~/.aw-memory and aw-memory status / bootstrap-repo', async (t) => {
  const { home, run } = await memoryProject(t);
  const { USER_NON_GIT_CHOICES_FILENAME, machineContext, nonGitChoicesPath } = await import('./lib/memory/ai-config.mjs');
  const awHome = join(home, 'aw-home');
  const plainDir = join(home, 'plain-dir');
  await mkdir(awHome, { recursive: true });
  await mkdir(plainDir, { recursive: true });

  const ctx = machineContext({ env: applyAwBrandDefaults({ HOME: home, AW_HOME: awHome }) });
  assert.equal(nonGitChoicesPath(ctx), join(awHome, '.aw-memory', USER_NON_GIT_CHOICES_FILENAME));

  const extraEnv = { AW_HOME: awHome, AW_MEMORY_AUTO_INIT_ALLOW_TMP: '1' };
  const stRes = run(['status', '--root', plainDir, '--json'], { cwd: plainDir, extraEnv });
  assert.equal(stRes.status, 0, stRes.stderr);
  const st = JSON.parse(stRes.stdout);
  assert.equal(st.status, 'non-git');
  assert.equal(st.initialized, false);

  const bsRes = run(['bootstrap-repo', '--path', plainDir, '--name', 'bridge-demo', '--json'], { cwd: home, extraEnv });
  assert.equal(bsRes.status, 0, bsRes.stderr);
  const bs = JSON.parse(bsRes.stdout);
  assert.equal(bs.action, 'bootstrapped');
  assert.equal(bs.store_dir, '.aw/memory');
  assert.equal(bs.git, true);
  assert.deepEqual(await mnemaNamedPaths(plainDir), []);

  // ensureTeamFiles honors env.MNEMA_STORE_DIR / env.AW_MEMORY_STORE_DIR when writing team files.
  const { ensureTeamFiles } = await import('./lib/memory/hook-install.mjs');
  const dualRepo = join(home, 'dual-repo');
  await mkdir(join(dualRepo, '.aw', 'memory'), { recursive: true });
  await mkdir(join(dualRepo, '.mnema'), { recursive: true });
  await writeFile(join(dualRepo, '.mnema', 'events.jsonl'), '', 'utf8');
  await execFile('git', ['init', '-q'], { cwd: dualRepo });
  const envTeam = await ensureTeamFiles(dualRepo, { env: applyAwBrandDefaults({ MNEMA_STORE_DIR: '.mnema' }) });
  assert.ok(envTeam.some((c) => c.path === '.mnema/.gitignore' && c.result === 'created'));
  assert.match(await readFile(join(dualRepo, '.gitattributes'), 'utf8'), /^\.mnema\/\*\.jsonl merge=aw-ledger$/m);

  // Untrusted user hook launched from a .mnema-only cwd still auto-initializes .aw/memory in input.cwd.
  const mnemaCwd = join(home, 'mnema-cwd');
  await mkdir(join(mnemaCwd, '.mnema'), { recursive: true });
  await writeFile(join(mnemaCwd, '.mnema', 'events.jsonl'), '', 'utf8');
  await execFile('git', ['init', '-q'], { cwd: mnemaCwd });
  const freshAwRepo = join(home, 'fresh-aw-repo');
  await mkdir(freshAwRepo, { recursive: true });
  await execFile('git', ['init', '-q'], { cwd: freshAwRepo });
  const crossCwdHook = run(['hook', 'session-start', '--antigravity-user'], {
    cwd: mnemaCwd,
    extraEnv,
    input: JSON.stringify({ conversationId: 'c-cross', hookEventName: 'SessionStart', cwd: freshAwRepo }),
  });
  assert.equal(crossCwdHook.status, 0, crossCwdHook.stderr);
  await readFile(join(freshAwRepo, '.aw', 'memory', 'events.jsonl'), 'utf8');
  assert.deepEqual(await mnemaNamedPaths(freshAwRepo), []);
});

async function createFakeRtkBin(binDir) {
  const rtkName = process.platform === 'win32' ? 'rtk.exe' : 'rtk';
  const rtkBin = join(binDir, rtkName);
  await mkdir(binDir, { recursive: true });
  await writeFile(rtkBin, '#!/bin/sh\nexit 0\n', 'utf8');
  if (process.platform !== 'win32') await chmod(rtkBin, 0o755);
  return rtkBin;
}

test('aw-memory doctor --harness codex reports healthy with AW_HOME !== HOME, CODEX_HOME, roles, shared links, RTK, and .aw/memory store', async (t) => {
  const { dir, home, env, run } = await memoryProject(t);
  const awHome = join(home, 'aw-home');
  const realHome = join(home, 'real-home');
  const codexDir = join(awHome, 'custom-codex');
  const fakeBin = await createFakeSchedulerBin(home);
  await createFakeRtkBin(fakeBin);

  await mkdir(realHome, { recursive: true });
  await mkdir(join(codexDir, 'agents'), { recursive: true });
  await mkdir(join(awHome, '.agents', 'skills'), { recursive: true });
  await mkdir(join(awHome, '.agents', 'references'), { recursive: true });

  const extraEnv = {
    AW_HOME: awHome,
    HOME: realHome,
    CODEX_HOME: codexDir,
    XDG_CONFIG_HOME: join(awHome, '.config'),
    AW_MEMORY_BIN: CLI,
    PATH: `${fakeBin}:${env.PATH ?? ''}`,
  };

  const hooksRes = run(['hooks', 'install', '--user', '--targets', 'codex'], { extraEnv });
  assert.equal(hooksRes.status, 0, hooksRes.stderr);

  const codexHooksPath = join(codexDir, 'hooks.json');
  const rtkInstall = spawnSync(
    process.execPath,
    [fromRepoRoot('scripts', 'aw-skills.mjs'), 'hooks', 'install', '--user', '--rtk', '--target', 'codex', '--settings', codexHooksPath],
    { cwd: dir, encoding: 'utf8', env: { ...env, ...extraEnv } },
  );
  assert.equal(rtkInstall.status, 0, rtkInstall.stderr);

  await writeFile(join(codexDir, 'AGENTS.md'), '# Global Codex rules\nSee ~/.agents/references/guide.md.\n', 'utf8');
  for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
    await writeFile(join(codexDir, 'agents', `${role}.toml`), `name = "${role}"\nsandbox_mode = "read-only"\n`, 'utf8');
  }

  await writeFile(join(dir, 'sample.txt'), 'codex doctor sample\n', 'utf8');
  assert.equal(
    run(['record', 'decision', '--subject', 'codex-doctor', '--statement', 'Use AW memory.', '--evidence', 'file:sample.txt'], { extraEnv }).status,
    0,
  );
  assert.equal(run(['schedule', 'install'], { extraEnv }).status, 0);

  const cacheDir = join(dir, '.aw', 'memory', 'cache');
  await mkdir(cacheDir, { recursive: true });
  await writeFile(
    join(cacheDir, 'upkeep-last.json'),
    `${JSON.stringify({ schema: 'mnema.upkeep-run.v1', finished_at: new Date().toISOString(), status: 'ok' }, null, 2)}\n`,
    'utf8',
  );

  const jsonRes = run(['doctor', '--harness', 'codex', '--json'], { extraEnv });
  assert.equal(jsonRes.status, 0, jsonRes.stderr);
  const report = JSON.parse(jsonRes.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.harness, 'codex');
  assert.equal(report.healthy, true, JSON.stringify(report.issues));
  assert.equal(report.summary.passed, 5);
  assert.equal(report.summary.total, 5);
  assert.equal(report.checks.hooks.ok, true);
  assert.equal(report.checks.hooks.path, codexHooksPath);
  assert.equal(report.checks.rtk.ok, true);
  assert.equal(report.checks.rtk.rtk_available, true);
  assert.equal(report.checks.rtk.hook_configured, true);
  assert.equal(report.checks.scheduler.ok, true);
  assert.equal(report.checks.global_files.ok, true);
  assert.equal(report.checks.hook_errors.ok, true);
  assert.deepEqual(await readdir(realHome), []);

  const textRes = run(['doctor', '--harness', 'codex'], { extraEnv });
  assert.equal(textRes.status, 0, textRes.stderr);
  assert.match(textRes.stdout, /Harness doctor \(codex\): healthy \(5\/5 checks passed\)/);
  assert.match(textRes.stdout, /\[pass\] rtk:/);
});

test('AW_HOME !== HOME with CODEX_HOME unset routes hooks install and doctor --harness codex to $AW_HOME/.codex/hooks.json', async (t) => {
  const { dir, home, env, run } = await memoryProject(t);
  const awHome = join(home, 'aw-home');
  const realHome = join(home, 'real-home');
  const codexDir = join(awHome, '.codex');
  const fakeBin = await createFakeSchedulerBin(home);
  await symlink(process.execPath, join(fakeBin, 'node'));

  await mkdir(realHome, { recursive: true });
  await mkdir(join(codexDir, 'agents'), { recursive: true });
  await mkdir(join(awHome, '.agents', 'skills'), { recursive: true });
  await mkdir(join(awHome, '.agents', 'references'), { recursive: true });

  const { codexUserSettingsPath } = await import('./lib/memory/hook-install.mjs');
  assert.equal(
    codexUserSettingsPath({ AW_HOME: awHome, HOME: realHome }),
    join(codexDir, 'hooks.json'),
  );

  const extraEnv = {
    AW_HOME: awHome,
    HOME: realHome,
    XDG_CONFIG_HOME: join(awHome, '.config'),
    AW_MEMORY_BIN: CLI,
    PATH: `${fakeBin}:/usr/bin:/bin`,
  };
  delete extraEnv.CODEX_HOME;

  const hooksRes = run(['hooks', 'install', '--user', '--targets', 'codex'], { extraEnv });
  assert.equal(hooksRes.status, 0, hooksRes.stderr);
  const expectedSettings = join(codexDir, 'hooks.json');
  const installed = JSON.parse(await readFile(expectedSettings, 'utf8'));
  assert.ok(installed.hooks?.SessionStart?.length > 0);

  await writeFile(join(codexDir, 'AGENTS.md'), '# Global Codex rules\nSee ~/.agents/references/guide.md.\n', 'utf8');
  for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
    await writeFile(join(codexDir, 'agents', `${role}.toml`), `name = "${role}"\nsandbox_mode = "read-only"\n`, 'utf8');
  }

  await writeFile(join(dir, 'sample.txt'), 'codex default path sample\n', 'utf8');
  assert.equal(
    run(['record', 'decision', '--subject', 'codex-aw-home', '--statement', 'Use AW_HOME.', '--evidence', 'file:sample.txt'], { extraEnv }).status,
    0,
  );
  assert.equal(run(['schedule', 'install'], { extraEnv }).status, 0);

  const cacheDir = join(dir, '.aw', 'memory', 'cache');
  await mkdir(cacheDir, { recursive: true });
  await writeFile(
    join(cacheDir, 'upkeep-last.json'),
    `${JSON.stringify({ schema: 'mnema.upkeep-run.v1', finished_at: new Date().toISOString(), status: 'ok' }, null, 2)}\n`,
    'utf8',
  );

  const jsonRes = run(['doctor', '--harness', 'codex', '--json'], { extraEnv });
  assert.equal(jsonRes.status, 0, jsonRes.stderr);
  const report = JSON.parse(jsonRes.stdout);
  assert.equal(report.healthy, true, JSON.stringify(report.issues));
  assert.equal(report.checks.hooks.ok, true);
  assert.equal(report.checks.hooks.path, expectedSettings);
  assert.equal(report.checks.global_files.codex_dir, codexDir);
  assert.deepEqual(await readdir(realHome), []);
});

test('aw-memory doctor --harness antigravity reports healthy and detects hook, Cellar Node, RTK, AGENTS.md leak, and hook.log failures', async (t) => {
  const { dir, home, env, run } = await memoryProject(t);
  const geminiDir = join(home, 'gemini-config');
  const agentsRoot = join(home, '.agents');
  const fakeBin = await createFakeSchedulerBin(home);
  await createFakeRtkBin(fakeBin);

  await mkdir(join(geminiDir, 'agents'), { recursive: true });
  await mkdir(join(geminiDir, 'rules'), { recursive: true });
  await mkdir(join(agentsRoot, 'skills'), { recursive: true });
  await mkdir(join(agentsRoot, 'references'), { recursive: true });
  await mkdir(join(agentsRoot, 'agents'), { recursive: true });
  await mkdir(join(agentsRoot, 'antigravity-rules'), { recursive: true });

  const extraEnv = {
    AW_HOME: home,
    GEMINI_CONFIG_DIR: geminiDir,
    XDG_CONFIG_HOME: join(home, '.config'),
    AW_MEMORY_BIN: CLI,
    PATH: `${fakeBin}:${env.PATH ?? ''}`,
  };

  assert.equal(run(['hooks', 'install', '--user', '--targets', 'antigravity'], { extraEnv }).status, 0);

  const agyHooksPath = join(geminiDir, 'hooks.json');
  const awSkillsCli = fromRepoRoot('scripts', 'aw-skills.mjs');
  for (const args of [
    ['hooks', 'install', '--user', '--target', 'antigravity', '--settings', agyHooksPath],
    ['hooks', 'install', '--user', '--health', '--target', 'antigravity', '--settings', agyHooksPath],
    ['hooks', 'install', '--user', '--rtk', '--target', 'antigravity', '--settings', agyHooksPath],
  ]) {
    const res = spawnSync(process.execPath, [awSkillsCli, ...args], {
      cwd: dir, encoding: 'utf8', env: { ...env, ...extraEnv },
    });
    assert.equal(res.status, 0, res.stderr);
  }

  await writeFile(join(geminiDir, 'AGENTS.md'), '# Global Antigravity rules\nSee ~/.agents/references/guide.md.\n', 'utf8');
  for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
    const src = join(agentsRoot, 'agents', `${role}.md`);
    await writeFile(src, `# ${role}\n`, 'utf8');
    await symlink(src, join(geminiDir, 'agents', `${role}.md`));
  }
  const ruleSrc = join(agentsRoot, 'antigravity-rules', 'aw-always.md');
  await writeFile(ruleSrc, '# Always\n', 'utf8');
  await symlink(ruleSrc, join(geminiDir, 'rules', 'aw-always.md'));
  await symlink(join(agentsRoot, 'references'), join(geminiDir, 'references'));
  await writeFile(join(geminiDir, 'skills.json'), `${JSON.stringify({ entries: [{ path: join(agentsRoot, 'skills') }] }, null, 2)}\n`, 'utf8');

  await writeFile(join(dir, 'sample.txt'), 'antigravity doctor sample\n', 'utf8');
  assert.equal(
    run(['record', 'decision', '--subject', 'agy-doctor', '--statement', 'Use AW memory.', '--evidence', 'file:sample.txt'], { extraEnv }).status,
    0,
  );
  assert.equal(run(['schedule', 'install'], { extraEnv }).status, 0);

  const cacheDir = join(dir, '.aw', 'memory', 'cache');
  await mkdir(cacheDir, { recursive: true });
  await writeFile(
    join(cacheDir, 'upkeep-last.json'),
    `${JSON.stringify({ schema: 'mnema.upkeep-run.v1', finished_at: new Date().toISOString(), status: 'ok' }, null, 2)}\n`,
    'utf8',
  );

  const okJsonRes = run(['doctor', '--harness', 'antigravity', '--json'], { extraEnv });
  assert.equal(okJsonRes.status, 0, okJsonRes.stderr);
  const okReport = JSON.parse(okJsonRes.stdout);
  assert.equal(okReport.ok, true);
  assert.equal(okReport.harness, 'antigravity');
  assert.equal(okReport.healthy, true, JSON.stringify(okReport.issues));
  assert.equal(okReport.summary.passed, 5);
  assert.equal(okReport.summary.total, 5);
  assert.equal(okReport.checks.hooks.ok, true);
  assert.equal(okReport.checks.rtk.ok, true);
  assert.equal(okReport.checks.rtk.rtk_available, true);
  assert.equal(okReport.checks.rtk.hook_configured, true);
  assert.equal(okReport.checks.scheduler.ok, true);
  assert.equal(okReport.checks.global_files.ok, true);
  assert.equal(okReport.checks.hook_errors.ok, true);

  const okTextRes = run(['doctor', '--harness', 'antigravity'], { extraEnv });
  assert.equal(okTextRes.status, 0, okTextRes.stderr);
  assert.match(okTextRes.stdout, /Harness doctor \(antigravity\): healthy \(5\/5 checks passed\)/);
  assert.match(okTextRes.stdout, /\[pass\] rtk:/);

  // Inject failures: missing Stop hook, Cellar Node path in aw-skill-nudge, missing RTK hook, AGENTS.md path leak, and recent hook.log error.
  const hooksDoc = JSON.parse(await readFile(agyHooksPath, 'utf8'));
  delete hooksDoc['aw-memory'].Stop;
  delete hooksDoc['aw-rtk'];
  const nudgeScript = fromRepoRoot('scripts', 'skill-nudge-hook.mjs');
  const cellarNudgeCmd = `[ -f '${nudgeScript}' ] && [ -x '/opt/homebrew/Cellar/node/23.7.0/bin/node' ] || { printf '{}\\n'; exit 0; }; '/opt/homebrew/Cellar/node/23.7.0/bin/node' '${nudgeScript}' --antigravity || { printf '{}\\n'; exit 0; } # AW_SKILLS_NUDGE_HOOK`;
  hooksDoc['aw-skill-nudge'].PostInvocation = [{ type: 'command', command: cellarNudgeCmd, timeout: 5 }];
  await writeFile(agyHooksPath, `${JSON.stringify(hooksDoc, null, 2)}\n`, 'utf8');

  await writeFile(
    join(geminiDir, 'AGENTS.md'),
    '# Global\nNever hardcode /Users/example/work/private-repo/src/index.ts here.\n',
    'utf8',
  );
  await writeFile(
    join(cacheDir, 'hook.log'),
    `${new Date().toISOString()} session-start error simulated antigravity failure\n`,
    'utf8',
  );

  const failJsonRes = run(['doctor', '--harness', 'antigravity', '--json'], { extraEnv });
  assert.equal(failJsonRes.status, 0, failJsonRes.stderr);
  const failReport = JSON.parse(failJsonRes.stdout);
  assert.equal(failReport.healthy, false);
  assert.equal(failReport.checks.hooks.ok, false);
  assert.ok(failReport.checks.hooks.missing.includes('Stop'));
  assert.ok(
    failReport.checks.hooks.cellar_node_paths.some((item) => item.event === 'aw-skill-nudge.PostInvocation' && item.path.includes('/opt/homebrew/Cellar/node/23.7.0/bin/node')),
    JSON.stringify(failReport.checks.hooks.cellar_node_paths),
  );
  assert.equal(failReport.checks.rtk.ok, false);
  assert.equal(failReport.checks.rtk.rtk_available, true);
  assert.equal(failReport.checks.rtk.hook_configured, false);
  assert.equal(failReport.checks.global_files.ok, false);
  assert.ok(failReport.checks.global_files.findings.some((f) => f.kind === 'project_path_leak' && f.file === 'AGENTS.md'));
  assert.equal(failReport.checks.hook_errors.ok, false);
  assert.equal(failReport.checks.hook_errors.hook_log_errors.length, 1);

  const failTextRes = run(['doctor', '--harness', 'antigravity'], { extraEnv });
  assert.equal(failTextRes.status, 0, failTextRes.stderr);
  assert.match(failTextRes.stdout, /Harness doctor \(antigravity\): \d+ issue\(s\)/);
  assert.match(failTextRes.stdout, /\[fail\] hooks:/);
  assert.match(failTextRes.stdout, /\[fail\] rtk:/);
});

test('aw-memory doctor --harness cursor supports AW_CURSOR_USER_SETTINGS and MNEMA_CURSOR_USER_SETTINGS, detects failures, and leaks no mnema paths', async (t) => {
  const { dir, home, env, run } = await memoryProject(t);
  const cursorDir = join(home, 'custom-cursor');
  const agentsRoot = join(home, '.agents');
  const fakeBin = await createFakeSchedulerBin(home);
  await createFakeRtkBin(fakeBin);

  await mkdir(cursorDir, { recursive: true });
  await mkdir(join(agentsRoot, 'skills'), { recursive: true });
  await mkdir(join(agentsRoot, 'references'), { recursive: true });
  await symlink(join(agentsRoot, 'skills'), join(cursorDir, 'skills'));
  await symlink(join(agentsRoot, 'references'), join(cursorDir, 'references'));

  const awHooksPath = join(cursorDir, 'aw-hooks.json');
  const extraEnv = {
    AW_HOME: home,
    AW_CURSOR_USER_SETTINGS: awHooksPath,
    AW_MEMORY_BIN: CLI,
    PATH: `${fakeBin}:${env.PATH ?? ''}`,
  };

  assert.equal(run(['hooks', 'install', '--user', '--targets', 'cursor'], { extraEnv }).status, 0);
  const awSkillsCli = fromRepoRoot('scripts', 'aw-skills.mjs');
  const rtkRes = spawnSync(
    process.execPath,
    [awSkillsCli, 'hooks', 'install', '--user', '--rtk', '--target', 'cursor', '--settings', awHooksPath],
    { cwd: dir, encoding: 'utf8', env: { ...env, ...extraEnv } },
  );
  assert.equal(rtkRes.status, 0, rtkRes.stderr);

  await writeFile(join(dir, 'sample.txt'), 'cursor doctor sample\n', 'utf8');
  assert.equal(
    run(['record', 'decision', '--subject', 'cursor-doctor', '--statement', 'Use AW memory.', '--evidence', 'file:sample.txt'], { extraEnv }).status,
    0,
  );
  assert.equal(run(['schedule', 'install'], { extraEnv }).status, 0);

  const cacheDir = join(dir, '.aw', 'memory', 'cache');
  await mkdir(cacheDir, { recursive: true });
  await writeFile(
    join(cacheDir, 'upkeep-last.json'),
    `${JSON.stringify({ schema: 'mnema.upkeep-run.v1', finished_at: new Date().toISOString(), status: 'ok' }, null, 2)}\n`,
    'utf8',
  );

  const okJsonRes = run(['doctor', '--harness', 'cursor', '--json'], { extraEnv });
  assert.equal(okJsonRes.status, 0, okJsonRes.stderr);
  const okReport = JSON.parse(okJsonRes.stdout);
  assert.equal(okReport.ok, true);
  assert.equal(okReport.harness, 'cursor');
  assert.equal(okReport.healthy, true, JSON.stringify(okReport.issues));
  assert.equal(okReport.summary.passed, 5);
  assert.equal(okReport.summary.total, 5);
  assert.equal(okReport.checks.hooks.ok, true);
  assert.equal(okReport.checks.hooks.path, awHooksPath);
  assert.equal(okReport.checks.rtk.ok, true);
  assert.equal(okReport.checks.rtk.hook_configured, true);
  assert.equal(okReport.checks.scheduler.ok, true);
  assert.equal(okReport.checks.global_files.ok, true);
  assert.equal(okReport.checks.hook_errors.ok, true);

  // Also verify MNEMA_CURSOR_USER_SETTINGS routes through the bridge when AW_CURSOR_USER_SETTINGS is unset.
  const mnemaHooksPath = join(cursorDir, 'mnema-hooks.json');
  const mnemaEnv = {
    AW_HOME: home,
    MNEMA_CURSOR_USER_SETTINGS: mnemaHooksPath,
    AW_MEMORY_BIN: CLI,
    PATH: `${fakeBin}:${env.PATH ?? ''}`,
  };
  assert.equal(run(['hooks', 'install', '--user', '--targets', 'cursor'], { extraEnv: mnemaEnv }).status, 0);
  const mnemaDocRes = run(['doctor', '--harness', 'cursor', '--json'], { extraEnv: mnemaEnv });
  assert.equal(mnemaDocRes.status, 0, mnemaDocRes.stderr);
  const mnemaDoc = JSON.parse(mnemaDocRes.stdout);
  assert.equal(mnemaDoc.checks.hooks.path, mnemaHooksPath);
  assert.equal(mnemaDoc.checks.hooks.installed, true);

  // Inject failures on awHooksPath: missing stop hook, Cellar Node path, missing RTK, missing global symlink, hook.log error
  const hooksDoc = JSON.parse(await readFile(awHooksPath, 'utf8'));
  delete hooksDoc.hooks.stop;
  hooksDoc.hooks.preToolUse = hooksDoc.hooks.preToolUse.filter((entry) => !String(entry.command).includes('AW_RTK_HOOK'));
  const cellarNode = '/opt/homebrew/Cellar/node/23.7.0/bin/node';
  hooksDoc.hooks.sessionStart[0].command = `[ -f '${CLI}' ] && [ -x '${cellarNode}' ] || { printf '%s\\n' '{}'; exit 0; }; '${cellarNode}' '${CLI}' hook session-start --cursor-user || { printf '%s\\n' '{}'; exit 0; } # AW_CURSOR_USER_MEMORY_HOOK`;
  await writeFile(awHooksPath, `${JSON.stringify(hooksDoc, null, 2)}\n`, 'utf8');
  await rm(join(cursorDir, 'references'));
  await writeFile(
    join(cacheDir, 'hook.log'),
    `${new Date().toISOString()} session-start error simulated cursor failure\n`,
    'utf8',
  );

  const failJsonRes = run(['doctor', '--harness', 'cursor', '--json'], { extraEnv });
  assert.equal(failJsonRes.status, 0, failJsonRes.stderr);
  const failReport = JSON.parse(failJsonRes.stdout);
  assert.equal(failReport.healthy, false);
  assert.equal(failReport.checks.hooks.ok, false);
  assert.ok(failReport.checks.hooks.missing.includes('stop'));
  assert.ok(
    failReport.checks.hooks.cellar_node_paths.some((item) => item.path.includes('/opt/homebrew/Cellar/node/23.7.0/bin/node')),
    JSON.stringify(failReport.checks.hooks.cellar_node_paths),
  );
  assert.equal(failReport.checks.rtk.ok, false);
  assert.equal(failReport.checks.rtk.hook_configured, false);
  assert.equal(failReport.checks.global_files.ok, false);
  assert.equal(failReport.checks.hook_errors.ok, false);
  assert.equal(failReport.checks.hook_errors.hook_log_errors.length, 1);

  assert.deepEqual(await mnemaNamedPaths(join(dir, '.aw', 'memory')), []);
});

function stripHarnessOverrideEnv(env) {
  for (const key of [
    'AW_USER_SETTINGS',
    'MNEMA_USER_SETTINGS',
    'CODEX_HOME',
    'AW_CODEX_USER_SETTINGS',
    'MNEMA_CODEX_USER_SETTINGS',
    'AW_CURSOR_USER_SETTINGS',
    'MNEMA_CURSOR_USER_SETTINGS',
    'CURSOR_HOOKS_PATH',
    'AW_COPILOT_USER_SETTINGS',
    'MNEMA_COPILOT_USER_SETTINGS',
    'COPILOT_HOOKS_PATH',
    'GEMINI_CONFIG_DIR',
    'AW_ANTIGRAVITY_USER_SETTINGS',
    'MNEMA_ANTIGRAVITY_USER_SETTINGS',
    'AW_OPENCODE_CONFIG_DIR',
    'MNEMA_OPENCODE_CONFIG_DIR',
    'OPENCODE_CONFIG_DIR',
  ]) {
    delete env[key];
  }
}

function vscodeUserDirFor(awHome, env = {}) {
  if (process.platform === 'darwin') return join(awHome, 'Library', 'Application Support', 'Code', 'User');
  if (process.platform === 'win32') return join(env.APPDATA || join(awHome, 'AppData', 'Roaming'), 'Code', 'User');
  return join(awHome, '.config', 'Code', 'User');
}

async function createDoctorIsolationEnv(home, baseEnv) {
  const awHome = join(home, 'aw-home');
  const realHome = join(home, 'real-home');
  const fakeBin = await createFakeSchedulerBin(home);
  await createFakeRtkBin(fakeBin);
  await symlink(process.execPath, join(fakeBin, 'node'));

  await mkdir(awHome, { recursive: true });
  await mkdir(realHome, { recursive: true });
  stripHarnessOverrideEnv(baseEnv);

  const extraEnv = {
    AW_HOME: awHome,
    HOME: realHome,
    XDG_CONFIG_HOME: join(awHome, '.config'),
    AW_MEMORY_BIN: CLI,
    PATH: `${fakeBin}:${baseEnv.PATH ?? ''}`,
  };
  return { awHome, realHome, fakeBin, extraEnv };
}

test('aw-memory doctor --harness copilot reports healthy under AW_HOME !== HOME and detects hook, global file, hook.log, and stale MCP failures', async (t) => {
  const { dir, home, env, run } = await memoryProject(t);
  const { awHome, realHome, extraEnv } = await createDoctorIsolationEnv(home, env);
  const copilotDir = join(awHome, '.copilot');
  const agentsRoot = join(awHome, '.agents');
  const vscodeUserDir = vscodeUserDirFor(awHome, extraEnv);

  await mkdir(copilotDir, { recursive: true });
  await mkdir(join(agentsRoot, 'skills'), { recursive: true });
  await mkdir(join(agentsRoot, 'references'), { recursive: true });
  await mkdir(join(agentsRoot, 'copilot-agents'), { recursive: true });
  await mkdir(vscodeUserDir, { recursive: true });

  for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
    await writeFile(join(agentsRoot, 'copilot-agents', `${role}.agent.md`), `# ${role}\n`, 'utf8');
  }
  await writeFile(join(copilotDir, 'copilot-instructions.md'), '# Global Copilot rules\nSee ~/.agents/references/guide.md.\n', 'utf8');
  await symlink(join(agentsRoot, 'skills'), join(copilotDir, 'skills'));
  await symlink(join(agentsRoot, 'copilot-agents'), join(copilotDir, 'agents'));
  await writeFile(join(vscodeUserDir, 'settings.json'), `${JSON.stringify({ 'chat.useAgentsMdFile': true }, null, 2)}\n`, 'utf8');

  assert.equal(run(['hooks', 'install', '--user', '--targets', 'copilot'], { extraEnv }).status, 0);
  const copilotHooksPath = join(copilotDir, 'hooks', 'aw-hooks.json');
  const rtkRes = spawnSync(
    process.execPath,
    [fromRepoRoot('scripts', 'aw-skills.mjs'), 'hooks', 'install', '--user', '--rtk', '--target', 'copilot', '--settings', copilotHooksPath],
    { cwd: dir, encoding: 'utf8', env: { ...env, ...extraEnv } },
  );
  assert.equal(rtkRes.status, 0, rtkRes.stderr);

  await writeFile(join(dir, 'sample.txt'), 'copilot doctor sample\n', 'utf8');
  assert.equal(
    run(['record', 'decision', '--subject', 'copilot-doctor', '--statement', 'Use AW memory.', '--evidence', 'file:sample.txt'], { extraEnv }).status,
    0,
  );
  assert.equal(run(['schedule', 'install'], { extraEnv }).status, 0);

  const cacheDir = join(dir, '.aw', 'memory', 'cache');
  await mkdir(cacheDir, { recursive: true });
  await writeFile(
    join(cacheDir, 'upkeep-last.json'),
    `${JSON.stringify({ schema: 'mnema.upkeep-run.v1', finished_at: new Date().toISOString(), status: 'ok' }, null, 2)}\n`,
    'utf8',
  );

  const okJsonRes = run(['doctor', '--harness', 'copilot', '--json'], { extraEnv });
  assert.equal(okJsonRes.status, 0, okJsonRes.stderr);
  const okReport = JSON.parse(okJsonRes.stdout);
  assert.equal(okReport.ok, true);
  assert.equal(okReport.harness, 'copilot');
  assert.equal(okReport.healthy, true, JSON.stringify(okReport.issues));
  assert.equal(okReport.summary.passed, 5);
  assert.equal(okReport.summary.total, 5);
  assert.equal(okReport.checks.hooks.ok, true);
  assert.equal(okReport.checks.hooks.path, copilotHooksPath);
  assert.equal(okReport.checks.rtk.ok, true);
  assert.equal(okReport.checks.rtk.rtk_available, true);
  assert.equal(okReport.checks.rtk.hook_configured, true);
  assert.equal(okReport.checks.scheduler.ok, true);
  assert.equal(okReport.checks.global_files.ok, true);
  assert.equal(okReport.checks.hook_errors.ok, true);
  assert.deepEqual(await readdir(realHome), []);

  const okTextRes = run(['doctor', '--harness', 'copilot'], { extraEnv });
  assert.equal(okTextRes.status, 0, okTextRes.stderr);
  assert.match(okTextRes.stdout, /Harness doctor \(copilot\): healthy \(5\/5 checks passed\)/);

  // Inject failures: missing sessionStart hook, missing copilot-instructions.md, recent hook.log error, and stale VS Code MCP entry.
  const hooksDoc = JSON.parse(await readFile(copilotHooksPath, 'utf8'));
  delete hooksDoc.hooks.sessionStart;
  await writeFile(copilotHooksPath, `${JSON.stringify(hooksDoc, null, 2)}\n`, 'utf8');
  await rm(join(copilotDir, 'copilot-instructions.md'));
  await writeFile(
    join(cacheDir, 'hook.log'),
    `${new Date().toISOString()} session-start error simulated copilot failure\n`,
    'utf8',
  );
  await writeFile(
    join(vscodeUserDir, 'mcp.json'),
    `${JSON.stringify({ servers: { mnema: { command: 'node', args: ['mnema-mcp'] } } }, null, 2)}\n`,
    'utf8',
  );

  const failJsonRes = run(['doctor', '--harness', 'copilot', '--json'], { extraEnv });
  assert.equal(failJsonRes.status, 0, failJsonRes.stderr);
  const failReport = JSON.parse(failJsonRes.stdout);
  assert.equal(failReport.healthy, false);
  assert.equal(failReport.checks.hooks.ok, false);
  assert.ok(failReport.checks.hooks.missing.includes('sessionStart'));
  assert.equal(failReport.checks.global_files.ok, false);
  assert.ok(failReport.checks.global_files.findings.some((f) => f.kind === 'missing_global_file' && f.file === 'copilot-instructions.md'));
  assert.ok(failReport.checks.global_files.findings.some((f) => f.kind === 'stale_vscode_mcp' && f.file === 'vscode/mcp.json'));
  assert.equal(failReport.checks.hook_errors.ok, false);
  assert.equal(failReport.checks.hook_errors.hook_log_errors.length, 1);

  assert.deepEqual(await mnemaNamedPaths(join(dir, '.aw', 'memory')), []);
});

test('aw-memory doctor --harness opencode exercises AW_HOME !== HOME isolation without OPENCODE_CONFIG_DIR', async (t) => {
  const { dir, home, env, run } = await memoryProject(t);
  const { awHome, realHome, extraEnv } = await createDoctorIsolationEnv(home, env);
  assert.equal(env.AW_OPENCODE_CONFIG_DIR, undefined);
  assert.equal(env.OPENCODE_CONFIG_DIR, undefined);
  assert.equal(extraEnv.AW_OPENCODE_CONFIG_DIR, undefined);
  assert.equal(extraEnv.OPENCODE_CONFIG_DIR, undefined);

  const ocDir = join(awHome, '.config', 'opencode');
  const agentsRoot = join(awHome, '.agents');
  await mkdir(ocDir, { recursive: true });
  await mkdir(join(agentsRoot, 'skills'), { recursive: true });
  await mkdir(join(agentsRoot, 'references'), { recursive: true });
  await mkdir(join(agentsRoot, 'agents'), { recursive: true });

  for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
    await writeFile(join(agentsRoot, 'agents', `${role}.md`), `# ${role}\n`, 'utf8');
  }
  await writeFile(join(ocDir, 'AGENTS.md'), '# Global OpenCode rules\nSee ~/.agents/references/guide.md.\n', 'utf8');
  await symlink(join(agentsRoot, 'skills'), join(ocDir, 'skills'));
  await symlink(join(agentsRoot, 'references'), join(ocDir, 'references'));
  await symlink(join(agentsRoot, 'agents'), join(ocDir, 'agents'));
  await writeFile(join(ocDir, 'opencode.jsonc'), '{\n  // zero MCP entries\n  "theme": "system",\n}\n', 'utf8');

  assert.equal(run(['hooks', 'install', '--user', '--targets', 'opencode'], { extraEnv }).status, 0);
  const rtkRes = spawnSync(
    process.execPath,
    [fromRepoRoot('scripts', 'aw-skills.mjs'), 'hooks', 'install', '--user', '--rtk', '--target', 'opencode'],
    { cwd: dir, encoding: 'utf8', env: { ...env, ...extraEnv } },
  );
  assert.equal(rtkRes.status, 0, rtkRes.stderr);

  await writeFile(join(dir, 'sample.txt'), 'opencode doctor sample\n', 'utf8');
  assert.equal(
    run(['record', 'decision', '--subject', 'opencode-doctor', '--statement', 'Use AW memory.', '--evidence', 'file:sample.txt'], { extraEnv }).status,
    0,
  );
  assert.equal(run(['schedule', 'install'], { extraEnv }).status, 0);

  const cacheDir = join(dir, '.aw', 'memory', 'cache');
  await mkdir(cacheDir, { recursive: true });
  await writeFile(
    join(cacheDir, 'upkeep-last.json'),
    `${JSON.stringify({ schema: 'mnema.upkeep-run.v1', finished_at: new Date().toISOString(), status: 'ok' }, null, 2)}\n`,
    'utf8',
  );

  const okJsonRes = run(['doctor', '--harness', 'opencode', '--json'], { extraEnv });
  assert.equal(okJsonRes.status, 0, okJsonRes.stderr);
  const okReport = JSON.parse(okJsonRes.stdout);
  assert.equal(okReport.ok, true);
  assert.equal(okReport.harness, 'opencode');
  assert.equal(okReport.healthy, true, JSON.stringify(okReport.issues));
  assert.equal(okReport.summary.passed, 5);
  assert.equal(okReport.summary.total, 5);
  assert.equal(okReport.checks.hooks.ok, true);
  assert.equal(okReport.checks.hooks.path, join(ocDir, 'plugins', 'aw-memory'));
  assert.equal(okReport.checks.rtk.ok, true);
  assert.equal(okReport.checks.rtk.rtk_available, true);
  assert.equal(okReport.checks.rtk.hook_configured, true);
  assert.equal(okReport.checks.scheduler.ok, true);
  assert.equal(okReport.checks.global_files.ok, true);
  assert.equal(okReport.checks.global_files.opencode_dir, ocDir);
  assert.equal(okReport.checks.hook_errors.ok, true);
  assert.deepEqual(await readdir(realHome), []);

  const okTextRes = run(['doctor', '--harness', 'opencode'], { extraEnv });
  assert.equal(okTextRes.status, 0, okTextRes.stderr);
  assert.match(okTextRes.stdout, /Harness doctor \(opencode\): healthy \(5\/5 checks passed\)/);
});

test('aw-memory doctor --harness all aggregates all 6 harnesses under AW_HOME !== HOME, attributes unhealthy harness issues, and rejects --claude-dir', async (t) => {
  const { dir, home, env, run } = await memoryProject(t);
  const { awHome, realHome, extraEnv } = await createDoctorIsolationEnv(home, env);
  const awSkillsCli = fromRepoRoot('scripts', 'aw-skills.mjs');
  const agentsRoot = join(awHome, '.agents');

  await mkdir(join(agentsRoot, 'skills'), { recursive: true });
  await mkdir(join(agentsRoot, 'references'), { recursive: true });
  await mkdir(join(agentsRoot, 'global'), { recursive: true });
  await mkdir(join(agentsRoot, 'claude-agents'), { recursive: true });
  await mkdir(join(agentsRoot, 'copilot-agents'), { recursive: true });
  await mkdir(join(agentsRoot, 'agents'), { recursive: true });
  await mkdir(join(agentsRoot, 'rules'), { recursive: true });
  await mkdir(join(agentsRoot, 'antigravity-rules'), { recursive: true });

  await writeFile(join(agentsRoot, 'global', 'CLAUDE.md'), '# Global Claude rules\nSee ~/.agents/skills for workflows.\n', 'utf8');
  await writeFile(join(agentsRoot, 'claude-agents', 'scout.md'), '# Scout\n', 'utf8');
  await writeFile(join(agentsRoot, 'rules', 'aw-always.md'), '# Always\n', 'utf8');
  await writeFile(join(agentsRoot, 'antigravity-rules', 'aw-always.md'), '# Always\n', 'utf8');
  for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
    await writeFile(join(agentsRoot, 'agents', `${role}.md`), `# ${role}\n`, 'utf8');
    await writeFile(join(agentsRoot, 'copilot-agents', `${role}.agent.md`), `# ${role}\n`, 'utf8');
  }

  // 1. Claude
  const claudeDir = join(awHome, '.claude');
  await mkdir(join(claudeDir, 'agents'), { recursive: true });
  await mkdir(join(claudeDir, 'rules'), { recursive: true });
  assert.equal(run(['hooks', 'install', '--user', '--targets', 'claude'], { extraEnv }).status, 0);
  const claudeSettingsPath = join(claudeDir, 'settings.json');
  const claudeSettings = JSON.parse(await readFile(claudeSettingsPath, 'utf8'));
  claudeSettings.autoMemoryEnabled = false;
  claudeSettings.autoDreamEnabled = false;
  claudeSettings.modelSettings = { 'claude-sonnet-4-6': { autoCompactWindow: 300000 } };
  await writeFile(claudeSettingsPath, `${JSON.stringify(claudeSettings, null, 2)}\n`, 'utf8');
  await symlink(join(agentsRoot, 'global', 'CLAUDE.md'), join(claudeDir, 'CLAUDE.md'));
  await symlink(join(agentsRoot, 'claude-agents', 'scout.md'), join(claudeDir, 'agents', 'scout.md'));
  await symlink(join(agentsRoot, 'rules', 'aw-always.md'), join(claudeDir, 'rules', 'aw-always.md'));

  // 2. Codex
  const codexDir = join(awHome, '.codex');
  await mkdir(join(codexDir, 'agents'), { recursive: true });
  assert.equal(run(['hooks', 'install', '--user', '--targets', 'codex'], { extraEnv }).status, 0);
  assert.equal(
    spawnSync(process.execPath, [awSkillsCli, 'hooks', 'install', '--user', '--rtk', '--target', 'codex', '--settings', join(codexDir, 'hooks.json')], {
      cwd: dir, encoding: 'utf8', env: { ...env, ...extraEnv },
    }).status,
    0,
  );
  await writeFile(join(codexDir, 'AGENTS.md'), '# Global Codex rules\nSee ~/.agents/references/guide.md.\n', 'utf8');
  for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
    await writeFile(join(codexDir, 'agents', `${role}.toml`), `name = "${role}"\nsandbox_mode = "read-only"\n`, 'utf8');
  }

  // 3. Cursor
  const cursorDir = join(awHome, '.cursor');
  await mkdir(cursorDir, { recursive: true });
  await symlink(join(agentsRoot, 'skills'), join(cursorDir, 'skills'));
  await symlink(join(agentsRoot, 'references'), join(cursorDir, 'references'));
  assert.equal(run(['hooks', 'install', '--user', '--targets', 'cursor'], { extraEnv }).status, 0);
  assert.equal(
    spawnSync(process.execPath, [awSkillsCli, 'hooks', 'install', '--user', '--rtk', '--target', 'cursor', '--settings', join(cursorDir, 'hooks.json')], {
      cwd: dir, encoding: 'utf8', env: { ...env, ...extraEnv },
    }).status,
    0,
  );

  // 4. Copilot
  const copilotDir = join(awHome, '.copilot');
  const vscodeUserDir = vscodeUserDirFor(awHome, extraEnv);
  await mkdir(copilotDir, { recursive: true });
  await mkdir(vscodeUserDir, { recursive: true });
  await writeFile(join(copilotDir, 'copilot-instructions.md'), '# Global Copilot rules\nSee ~/.agents/references/guide.md.\n', 'utf8');
  await symlink(join(agentsRoot, 'skills'), join(copilotDir, 'skills'));
  await symlink(join(agentsRoot, 'copilot-agents'), join(copilotDir, 'agents'));
  await writeFile(join(vscodeUserDir, 'settings.json'), `${JSON.stringify({ 'chat.useAgentsMdFile': true }, null, 2)}\n`, 'utf8');
  assert.equal(run(['hooks', 'install', '--user', '--targets', 'copilot'], { extraEnv }).status, 0);
  assert.equal(
    spawnSync(process.execPath, [awSkillsCli, 'hooks', 'install', '--user', '--rtk', '--target', 'copilot', '--settings', join(copilotDir, 'hooks', 'aw-hooks.json')], {
      cwd: dir, encoding: 'utf8', env: { ...env, ...extraEnv },
    }).status,
    0,
  );

  // 5. Antigravity
  const geminiDir = join(awHome, '.gemini', 'config');
  await mkdir(join(geminiDir, 'agents'), { recursive: true });
  await mkdir(join(geminiDir, 'rules'), { recursive: true });
  assert.equal(run(['hooks', 'install', '--user', '--targets', 'antigravity'], { extraEnv }).status, 0);
  const agyHooksPath = join(geminiDir, 'hooks.json');
  for (const args of [
    ['hooks', 'install', '--user', '--target', 'antigravity', '--settings', agyHooksPath],
    ['hooks', 'install', '--user', '--health', '--target', 'antigravity', '--settings', agyHooksPath],
    ['hooks', 'install', '--user', '--rtk', '--target', 'antigravity', '--settings', agyHooksPath],
  ]) {
    assert.equal(
      spawnSync(process.execPath, [awSkillsCli, ...args], {
        cwd: dir, encoding: 'utf8', env: { ...env, ...extraEnv },
      }).status,
      0,
    );
  }
  await writeFile(join(geminiDir, 'AGENTS.md'), '# Global Antigravity rules\nSee ~/.agents/references/guide.md.\n', 'utf8');
  for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
    await symlink(join(agentsRoot, 'agents', `${role}.md`), join(geminiDir, 'agents', `${role}.md`));
  }
  await symlink(join(agentsRoot, 'antigravity-rules', 'aw-always.md'), join(geminiDir, 'rules', 'aw-always.md'));
  await symlink(join(agentsRoot, 'references'), join(geminiDir, 'references'));
  await writeFile(join(geminiDir, 'skills.json'), `${JSON.stringify({ entries: [{ path: join(agentsRoot, 'skills') }] }, null, 2)}\n`, 'utf8');

  // 6. OpenCode
  const ocDir = join(awHome, '.config', 'opencode');
  await mkdir(ocDir, { recursive: true });
  await writeFile(join(ocDir, 'AGENTS.md'), '# Global OpenCode rules\nSee ~/.agents/references/guide.md.\n', 'utf8');
  await symlink(join(agentsRoot, 'skills'), join(ocDir, 'skills'));
  await symlink(join(agentsRoot, 'references'), join(ocDir, 'references'));
  await symlink(join(agentsRoot, 'agents'), join(ocDir, 'agents'));
  await writeFile(join(ocDir, 'opencode.jsonc'), '{\n  // zero MCP entries\n  "theme": "system"\n}\n', 'utf8');
  assert.equal(run(['hooks', 'install', '--user', '--targets', 'opencode'], { extraEnv }).status, 0);
  assert.equal(
    spawnSync(process.execPath, [awSkillsCli, 'hooks', 'install', '--user', '--rtk', '--target', 'opencode'], {
      cwd: dir, encoding: 'utf8', env: { ...env, ...extraEnv },
    }).status,
    0,
  );

  // Shared memory record, scheduler, and upkeep cache
  await writeFile(join(dir, 'sample.txt'), 'all harnesses doctor sample\n', 'utf8');
  assert.equal(
    run(['record', 'decision', '--subject', 'all-doctor', '--statement', 'Use AW memory.', '--evidence', 'file:sample.txt'], { extraEnv }).status,
    0,
  );
  assert.equal(run(['schedule', 'install'], { extraEnv }).status, 0);
  const cacheDir = join(dir, '.aw', 'memory', 'cache');
  await mkdir(cacheDir, { recursive: true });
  await writeFile(
    join(cacheDir, 'upkeep-last.json'),
    `${JSON.stringify({ schema: 'mnema.upkeep-run.v1', finished_at: new Date().toISOString(), status: 'ok' }, null, 2)}\n`,
    'utf8',
  );

  const okJsonRes = run(['doctor', '--harness', 'all', '--json'], { extraEnv });
  assert.equal(okJsonRes.status, 0, okJsonRes.stderr);
  const okReport = JSON.parse(okJsonRes.stdout);
  assert.equal(okReport.ok, true);
  assert.equal(okReport.harness, 'all');
  assert.equal(okReport.healthy, true, JSON.stringify(okReport.issues));
  assert.equal(okReport.summary.harnesses, 6);
  assert.equal(okReport.summary.healthy, 6);
  assert.equal(okReport.summary.unhealthy, 0);
  assert.deepEqual(
    Object.keys(okReport.harnesses).sort(),
    ['antigravity', 'claude', 'codex', 'copilot', 'cursor', 'opencode'],
  );
  assert.deepEqual(await readdir(realHome), []);

  const okTextRes = run(['doctor', '--harness', 'all'], { extraEnv });
  assert.equal(okTextRes.status, 0, okTextRes.stderr);
  assert.match(okTextRes.stdout, /Harness doctor \(all\): healthy \(6\/6 harnesses healthy/);

  // Break 1 harness (OpenCode stale MCP entry) -> 5 healthy, 1 unhealthy, issues attributed to opencode.
  await writeFile(
    join(ocDir, 'opencode.jsonc'),
    `${JSON.stringify({ mcp: { mnema: { command: 'node', args: ['mnema-mcp'] } } }, null, 2)}\n`,
    'utf8',
  );
  const failJsonRes = run(['doctor', '--harness', 'all', '--json'], { extraEnv });
  assert.equal(failJsonRes.status, 0, failJsonRes.stderr);
  const failReport = JSON.parse(failJsonRes.stdout);
  assert.equal(failReport.healthy, false);
  assert.equal(failReport.summary.harnesses, 6);
  assert.equal(failReport.summary.healthy, 5);
  assert.equal(failReport.summary.unhealthy, 1);
  assert.equal(failReport.harnesses.opencode.healthy, false);
  assert.ok(failReport.issues.length >= 1);
  assert.ok(failReport.issues.every((issue) => issue.harness === 'opencode'), JSON.stringify(failReport.issues));
  assert.ok(failReport.issues.some((issue) => issue.harness === 'opencode' && issue.check === 'global_files'));

  // Rejects --harness all --claude-dir /tmp with non-zero exit.
  const rejectedRes = run(['doctor', '--harness', 'all', '--claude-dir', '/tmp'], { extraEnv });
  assert.notEqual(rejectedRes.status, 0);
  assert.match(rejectedRes.stderr, /--claude-dir and --settings cannot be combined with --harness all/);
});

test('aw-memory schedule status --global --json reads real last_run from upkeep.log and upkeep-last.json', async (t) => {
  const { dir, home, run } = await memoryProject(t);
  const awMemDir = join(home, '.aw-memory');
  const schedDir = join(awMemDir, 'schedule');
  const cacheDir = join(dir, '.aw', 'memory', 'cache');
  await mkdir(schedDir, { recursive: true });
  await mkdir(cacheDir, { recursive: true });
  await writeFile(
    join(awMemDir, 'projects.json'),
    `${JSON.stringify({
      version: 1,
      projects: [{ root: dir, registered_at: '2026-12-14T00:00:00Z', last_seen_at: '2026-12-14T00:00:00Z' }],
    }, null, 2)}\n`,
    'utf8',
  );

  await writeFile(
    join(schedDir, 'upkeep.log'),
    [
      '2026-12-14T03:15:00Z upkeep start (/usr/local/bin/node)',
      '2026-12-14T03:15:05Z upkeep exit 0',
      '',
    ].join('\n'),
    'utf8',
  );
  await writeFile(
    join(cacheDir, 'upkeep-last.json'),
    `${JSON.stringify({
      schema: 'mnema.upkeep-run.v1',
      finished_at: '2026-12-14T03:15:05Z',
      duration_ms: 4200,
      needs_review: 3,
      status: 'ok',
      errors: [],
    }, null, 2)}\n`,
    'utf8',
  );

  const statusRes = run(['schedule', 'status', '--global', '--json']);
  assert.equal(statusRes.status, 0, statusRes.stderr);
  const status = JSON.parse(statusRes.stdout);
  assert.equal(status.projects.length, 1);
  assert.ok(status.last_run, 'last_run should be populated');
  assert.equal(status.last_run.status, 'ok');
  assert.equal(status.last_run.finished_at, '2026-12-14T03:15:05Z');
  assert.equal(status.last_run.duration_ms, 5000);
  assert.equal(status.last_run.needs_review, 3);
  assert.equal(status.last_run.source, 'upkeep.log+projects');
  assert.equal(status.last_run.projects_recorded, 1);
  assert.deepEqual(status.last_run.errors, []);
});

test('aw-memory schedule prune [--dry-run] [--json] prunes deleted directories and broken worktrees', async (t) => {
  const { dir, home, run } = await memoryProject(t);
  await execFile('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  await execFile('git', ['config', 'user.name', 'Test'], { cwd: dir });
  await writeFile(join(dir, 'README.md'), 'prune test\n');
  await execFile('git', ['add', 'README.md'], { cwd: dir });
  await execFile('git', ['commit', '-q', '-m', 'init'], { cwd: dir });

  const baseDir = join(dir, '..');
  const deletedRepo = join(baseDir, 'deleted-repo');
  await mkdir(deletedRepo, { recursive: true });
  await execFile('git', ['init', '-q'], { cwd: deletedRepo });
  assert.equal(run(['init', '--root', deletedRepo], { cwd: deletedRepo }).status, 0);

  const brokenWt = join(baseDir, 'broken-wt');
  await execFile('git', ['worktree', 'add', '-q', '-b', 'feat/broken-wt', brokenWt], { cwd: dir });
  assert.equal(run(['init'], { cwd: brokenWt }).status, 0);
  await writeFile(join(brokenWt, '.git'), `gitdir: ${join(dir, '.git', 'worktrees', 'does-not-exist')}\n`, 'utf8');

  const awMemDir = join(home, '.aw-memory');
  await mkdir(awMemDir, { recursive: true });
  const registryPath = join(awMemDir, 'projects.json');
  await writeFile(
    registryPath,
    `${JSON.stringify({
      version: 1,
      projects: [
        { root: dir, registered_at: '2026-12-14T00:00:00Z', last_seen_at: '2026-12-14T00:00:00Z' },
        { root: deletedRepo, registered_at: '2026-12-14T00:00:00Z', last_seen_at: '2026-12-14T00:00:00Z' },
        { root: brokenWt, registered_at: '2026-12-14T00:00:00Z', last_seen_at: '2026-12-14T00:00:00Z' },
      ],
    }, null, 2)}\n`,
    'utf8',
  );
  await rm(deletedRepo, { recursive: true, force: true });

  const dryRes = run(['schedule', 'prune', '--dry-run', '--json'], { extraEnv: { AW_MEMORY_AUTO_INIT_ALLOW_TMP: '1' } });
  assert.equal(dryRes.status, 0, dryRes.stderr);
  const dry = JSON.parse(dryRes.stdout);
  assert.equal(dry.action, 'prune');
  assert.equal(dry.dry_run, true);
  assert.equal(dry.would_change, true);
  assert.deepEqual(dry.pruned.sort(), [brokenWt, deletedRepo].sort());
  const stillBefore = JSON.parse(await readFile(registryPath, 'utf8'));
  assert.equal(stillBefore.projects.length, 3);

  const pruneRes = run(['schedule', 'prune', '--json'], { extraEnv: { AW_MEMORY_AUTO_INIT_ALLOW_TMP: '1' } });
  assert.equal(pruneRes.status, 0, pruneRes.stderr);
  const pruned = JSON.parse(pruneRes.stdout);
  assert.equal(pruned.action, 'prune');
  assert.equal(pruned.dry_run, false);
  assert.deepEqual(pruned.pruned.sort(), [brokenWt, deletedRepo].sort());
  assert.deepEqual(pruned.projects.map((p) => p.root), [dir]);

  const afterRegistry = JSON.parse(await readFile(registryPath, 'utf8'));
  assert.deepEqual(afterRegistry.projects.map((p) => p.root), [dir]);
});

test('aw-memory hooks install --hooks git emits portable resolveChain and doctor flags stale aw-stable git hook', async (t) => {
  const { dir, home, env, run } = await memoryProject(t);
  const installRes = run(['hooks', 'install', '--hooks', 'git']);
  assert.equal(installRes.status, 0, installRes.stderr);

  const postCommitPath = join(dir, '.git', 'hooks', 'post-commit');
  const postCommit = await readFile(postCommitPath, 'utf8');
  assert.match(postCommit, /# aw-memory managed hook \(post-commit\)/);
  assert.match(postCommit, /git -C "\$PWD" rev-parse --path-format=absolute --git-common-dir/);
  assert.match(postCommit, /aw-memory-bin/);
  assert.match(postCommit, /command -v aw-memory/);

  // Set up minimal healthy Claude user environment so doctor --harness claude --json runs cleanly,
  // then inject a stale aw-stable baked path into .git/hooks/post-commit.
  const claudeDir = join(home, '.claude');
  const settingsPath = join(claudeDir, 'settings.json');
  const agentsRoot = join(home, '.agents');
  const fakeBin = await createFakeSchedulerBin(home);
  await mkdir(claudeDir, { recursive: true });
  await mkdir(join(claudeDir, 'agents'), { recursive: true });
  await mkdir(join(claudeDir, 'rules'), { recursive: true });
  await mkdir(join(agentsRoot, 'global'), { recursive: true });
  await mkdir(join(agentsRoot, 'claude-agents'), { recursive: true });
  await mkdir(join(agentsRoot, 'rules'), { recursive: true });

  const extraEnv = {
    AW_HOME: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    AW_USER_SETTINGS: settingsPath,
    AW_MEMORY_BIN: CLI,
    PATH: `${fakeBin}:${env.PATH ?? ''}`,
  };
  assert.equal(run(['hooks', 'install', '--user', '--targets', 'claude'], { extraEnv }).status, 0);
  const installedSettings = JSON.parse(await readFile(settingsPath, 'utf8'));
  installedSettings.autoMemoryEnabled = false;
  installedSettings.autoDreamEnabled = false;
  installedSettings.modelSettings = { 'claude-sonnet-4-6': { autoCompactWindow: 300000 } };
  await writeFile(settingsPath, `${JSON.stringify(installedSettings, null, 2)}\n`, 'utf8');
  await writeFile(join(agentsRoot, 'global', 'CLAUDE.md'), '# Global\nSee ~/.agents/skills.\n', 'utf8');
  await writeFile(join(agentsRoot, 'claude-agents', 'scout.md'), '# Scout\n', 'utf8');
  await writeFile(join(agentsRoot, 'rules', 'aw-always.md'), '# Always\n', 'utf8');
  await symlink(join(agentsRoot, 'global', 'CLAUDE.md'), join(claudeDir, 'CLAUDE.md'));
  await symlink(join(agentsRoot, 'claude-agents', 'scout.md'), join(claudeDir, 'agents', 'scout.md'));
  await symlink(join(agentsRoot, 'rules', 'aw-always.md'), join(claudeDir, 'rules', 'aw-always.md'));

  await writeFile(
    postCommitPath,
    [
      '#!/bin/sh',
      '# aw-memory managed hook (post-commit).',
      'b="/Users/example/work/aw-stable/scripts/aw-memory.mjs"',
      'node "$b" hook post-commit',
      '',
    ].join('\n'),
    'utf8',
  );
  await chmod(postCommitPath, 0o755);

  const doctorRes = run(['doctor', '--harness', 'claude', '--json'], { extraEnv });
  assert.equal(doctorRes.status, 0, doctorRes.stderr);
  const report = JSON.parse(doctorRes.stdout);
  assert.equal(report.checks.hooks.ok, false);
  // Look the hook up by name: when the suite itself runs from a ~/.cache/aw-worktrees checkout (as every
  // release does), the freshly installed post-merge hook also names that path and is flagged too.
  const staleCommit = report.checks.hooks.git_hooks.stale.find((hook) => hook.name === 'post-commit');
  assert.ok(staleCommit, JSON.stringify(report.checks.hooks.git_hooks.stale));
  assert.ok(staleCommit.reasons.some((r) => /stale worktree path/.test(r)));
  assert.ok(report.checks.hooks.problems.some((p) => /Stale git hook\(s\) \(post-commit:/.test(p)));
});
