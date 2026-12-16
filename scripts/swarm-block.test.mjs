import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runHookHealth } from './lib/hook-health.mjs';
import { stableNodePath } from './lib/memory/hook-install.mjs';
import { mergeNudgeHook, nudgeCommand, removeNudgeHook } from './lib/skill-nudge-install.mjs';
import {
  ALLOW_NATIVE_ENV,
  ALLOW_NATIVE_FILE,
  decide,
  nativeSwarmAllowed,
  swarmVerdict,
  toolNameOf,
} from './lib/swarm-block.mjs';
import {
  OPENCODE_BLOCK_PLUGIN_DIR,
  SWARM_BLOCK_HOOK_PATH,
  mergeSwarmBlock,
  openCodeBlockPluginDir,
  removeSwarmBlock,
  renderOpenCodeBlockPlugin,
  swarmBlockCommand,
  swarmBlockInstalled,
} from './lib/swarm-block-install.mjs';
import { mergeVmGuardGroups, removeVmGuardGroups, vmGuardInstalled } from './lib/vm-guard-install.mjs';

const cli = fileURLToPath(new URL('./aw-skills.mjs', import.meta.url));
const hook = fileURLToPath(new URL('./swarm-block-hook.mjs', import.meta.url));
const APPS = ['claude', 'codex', 'cursor', 'copilot', 'antigravity'];
const unixOnly = { skip: process.platform === 'win32' };
const cleanEnv = (extra = {}) => ({ ...process.env, [ALLOW_NATIVE_ENV]: '', ...extra });

async function tmp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'aw-swarm-block-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

// The payload each app sends for its native spawn tool (live captures, mem_record_4a54edd11613).
const SPAWN_PAYLOAD = {
  claude: { session_id: 's', hook_event_name: 'PreToolUse', tool_name: 'Workflow', tool_input: {} },
  codex: { session_id: 's', hook_event_name: 'PreToolUse', tool_name: 'collaborationspawn_agent', tool_input: { task_name: 't' } },
  cursor: { conversation_id: 'c', hook_event_name: 'preToolUse', tool_name: 'Task', tool_input: { subagent_type: 'generalPurpose' } },
  copilot: { sessionId: 's', toolName: 'task', toolArgs: { description: 'd', prompt: 'p' } },
  antigravity: { conversationId: 'c', hookEventName: 'PreToolUse', toolCall: { id: '1', name: 'invoke_subagent', args: {} } },
};
const OTHER_PAYLOAD = {
  claude: { session_id: 's', tool_name: 'Task', tool_input: {} },
  codex: { session_id: 's', tool_name: 'Bash', tool_input: { command: 'ls' } },
  cursor: { tool_name: 'Shell', tool_input: { command: 'ls' } },
  copilot: { toolName: 'bash', toolArgs: { command: 'ls' } },
  antigravity: { conversationId: 'c', hookEventName: 'PreToolUse', toolCall: { name: 'run_command', args: {} } },
};

function runHook(app, payload, env = cleanEnv(), raw = JSON.stringify(payload)) {
  return spawnSync(process.execPath, [hook, '--app', app], { input: raw, encoding: 'utf8', env });
}

test('swarmVerdict names the native spawn tool of each app and nothing else', () => {
  assert.equal(swarmVerdict('claude', 'Workflow'), 'deny');
  assert.equal(swarmVerdict('claude', 'Task'), null, 'a single Claude sub-agent is not a swarm');
  for (const name of ['collaborationspawn_agent', 'spawn_agent']) assert.equal(swarmVerdict('codex', name), 'deny');
  for (const name of ['collaborationwait_agent', 'collaborationlist_agents', 'spawn_agents_on_csv_no', 'respawn_agent', 'Bash']) assert.equal(swarmVerdict('codex', name), null);
  assert.equal(swarmVerdict('cursor', 'Task'), 'deny');
  assert.equal(swarmVerdict('cursor', 'task'), null);
  assert.equal(swarmVerdict('copilot', 'task'), 'deny');
  assert.equal(swarmVerdict('copilot', 'Task'), null);
  assert.equal(swarmVerdict('opencode', 'subagent'), 'deny');
  assert.equal(swarmVerdict('opencode', 'read'), null);
  assert.equal(swarmVerdict('antigravity', 'invoke_subagent'), 'deny');
  // Declared parallel-worker tools whose spawning was not seen live are left to the global rule.
  for (const name of ['swarm', 'run_workflow', 'define_subagent', 'swarm_wait', 'manage_subagents', 'send_message']) assert.equal(swarmVerdict('antigravity', name), null, name);
  assert.equal(swarmVerdict('antigravity', 'run_command'), null);
  assert.equal(swarmVerdict('nope', 'Workflow'), null);
  assert.equal(swarmVerdict('claude', undefined), null);
});

test('a spawn that names a workspace role (scout, runner, implementer, advisor) is one bounded helper, not a swarm', () => {
  const withRole = {
    codex: (role) => ({ ...SPAWN_PAYLOAD.codex, tool_input: { agent_type: role, task_name: 't' } }),
    cursor: (role) => ({ ...SPAWN_PAYLOAD.cursor, tool_input: { subagent_type: role } }),
    copilot: (role) => ({ toolName: 'task', toolArgs: { agent_type: role, prompt: 'p' } }),
    antigravity: (role) => ({ toolCall: { name: 'invoke_subagent', args: { TypeName: role, Role: role, Prompt: 'p' } } }),
  };
  for (const [app, build] of Object.entries(withRole)) {
    for (const role of ['scout', 'runner', 'implementer', 'advisor', 'Scout']) assert.equal(JSON.stringify(decide(app, build(role), {})?.stdout ?? null).includes('deny'), false, `${app} ${role}`);
    assert.ok(decide(app, build('generalPurpose'), {}), `${app} other roles are still blocked`);
    assert.ok(decide(app, build(undefined), {}), `${app} no role is blocked`);
  }
  assert.equal(decide('codex', withRole.codex('scout'), {}), null);
  // Claude's Workflow has no single-helper form: a role field never opens it.
  assert.ok(decide('claude', { tool_name: 'Workflow', tool_input: { agent_type: 'scout' } }, {}));
  // Copilot may send toolArgs as a JSON string.
  assert.equal(decide('copilot', { toolName: 'task', toolArgs: '{"agent_type":"runner"}' }, {}), null);
});

test('toolNameOf reads each app payload shape and tolerates garbage', () => {
  for (const app of APPS) assert.ok(toolNameOf(app, SPAWN_PAYLOAD[app]), app);
  assert.equal(toolNameOf('copilot', { toolName: 'task' }), 'task');
  assert.equal(toolNameOf('antigravity', { toolCall: { name: 'swarm' } }), 'swarm');
  for (const bad of [null, 'x', [], 5]) assert.equal(toolNameOf('claude', bad), null);
});

test('decide: the deny format each app accepts, and the escape hatch', async (t) => {
  const claude = decide('claude', SPAWN_PAYLOAD.claude, {});
  const body = JSON.parse(claude.stdout);
  assert.equal(body.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(body.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(body.hookSpecificOutput.permissionDecisionReason, /aw-memory swarm run --plan/);
  assert.match(body.hookSpecificOutput.permissionDecisionReason, /AW_SWARM_ALLOW_NATIVE/);
  assert.equal(claude.exitCode, 0);

  const codex = decide('codex', SPAWN_PAYLOAD.codex, {});
  assert.equal(codex.exitCode, 2);
  assert.match(codex.stderr, /aw-memory swarm run --plan/);
  assert.equal(codex.stdout, undefined);

  const cursor = JSON.parse(decide('cursor', SPAWN_PAYLOAD.cursor, {}).stdout);
  assert.equal(cursor.permission, 'deny');
  assert.match(cursor.user_message, /aw-memory swarm run/);
  assert.match(cursor.agent_message, /aw-memory swarm run/);

  const copilot = JSON.parse(decide('copilot', SPAWN_PAYLOAD.copilot, {}).stdout);
  assert.equal(copilot.permissionDecision, 'deny');
  assert.match(copilot.permissionDecisionReason, /aw-memory swarm run/);

  const deny = JSON.parse(decide('antigravity', SPAWN_PAYLOAD.antigravity, {}).stdout);
  assert.deepEqual(Object.keys(deny).sort(), ['decision', 'reason']);
  assert.equal(deny.decision, 'deny');

  assert.deepEqual(JSON.parse(decide('antigravity', OTHER_PAYLOAD.antigravity, {}).stdout), { decision: 'allow' });
  for (const app of ['claude', 'codex', 'cursor', 'copilot']) assert.equal(decide(app, OTHER_PAYLOAD[app], {}), null, app);

  // Escape hatch: env var, every spelling, then the marker file.
  for (const value of ['1', 'true', 'YES']) {
    assert.equal(decide('codex', SPAWN_PAYLOAD.codex, { [ALLOW_NATIVE_ENV]: value }), null, value);
  }
  assert.equal(nativeSwarmAllowed({ [ALLOW_NATIVE_ENV]: '0', HOME: '/nonexistent-aw-home' }), false);
  const home = await tmp(t);
  assert.equal(nativeSwarmAllowed({ HOME: home }), false);
  await mkdir(join(home, '.cache', 'aw-skills'), { recursive: true });
  await writeFile(join(home, ALLOW_NATIVE_FILE), '');
  assert.equal(nativeSwarmAllowed({ HOME: home }), true);
  assert.deepEqual(JSON.parse(decide('antigravity', SPAWN_PAYLOAD.antigravity, { HOME: home }).stdout), { decision: 'allow' });
});

test('hook script: blocks the spawn tool of every app, allows everything else, fails open', unixOnly, () => {
  for (const app of APPS) {
    const blocked = runHook(app, SPAWN_PAYLOAD[app]);
    assert.match(blocked.stdout + blocked.stderr, /aw-memory swarm run --plan/, app);
    assert.equal(blocked.status, app === 'codex' ? 2 : 0, app);
    const other = runHook(app, OTHER_PAYLOAD[app]);
    assert.equal(other.status, 0, app);
    assert.doesNotMatch(other.stdout + other.stderr, /Blocked by aw-skills/, app);
    const allowed = runHook(app, SPAWN_PAYLOAD[app], cleanEnv({ [ALLOW_NATIVE_ENV]: '1' }));
    assert.equal(allowed.status, 0, app);
    assert.doesNotMatch(allowed.stdout + allowed.stderr, /Blocked by aw-skills/, app);
    // Fail open on garbage and empty stdin (Antigravity still needs valid JSON on stdout).
    for (const raw of ['', 'not json', 'null']) {
      const run = runHook(app, null, cleanEnv(), raw);
      assert.equal(run.status, 0, `${app} ${JSON.stringify(raw)}`);
      if (app === 'antigravity') assert.deepEqual(JSON.parse(run.stdout), { decision: 'allow' });
      else assert.equal(run.stdout + run.stderr, '');
    }
  }
});

test('the installed command keeps Codex exit 2, allows on a missing script, and never errors', unixOnly, async (t) => {
  const dir = await tmp(t);
  const runtime = stableNodePath();
  const run = (app, path, payload) => spawnSync('sh', ['-c', swarmBlockCommand(app, path, { runtime })], { input: JSON.stringify(payload), encoding: 'utf8', env: cleanEnv() });

  const codex = run('codex', SWARM_BLOCK_HOOK_PATH, SPAWN_PAYLOAD.codex);
  assert.equal(codex.status, 2);
  assert.match(codex.stderr, /aw-memory swarm run/);
  assert.equal(run('codex', SWARM_BLOCK_HOOK_PATH, OTHER_PAYLOAD.codex).status, 0);
  assert.match(JSON.parse(run('cursor', SWARM_BLOCK_HOOK_PATH, SPAWN_PAYLOAD.cursor).stdout).permission, /deny/);
  assert.equal(JSON.parse(run('claude', SWARM_BLOCK_HOOK_PATH, SPAWN_PAYLOAD.claude).stdout).hookSpecificOutput.permissionDecision, 'deny');

  const missing = join(dir, 'moved', 'swarm-block-hook.mjs');
  for (const app of APPS) {
    const out = run(app, missing, SPAWN_PAYLOAD[app]);
    assert.equal(out.status, 0, `${app} missing script must allow`);
    if (app === 'antigravity') assert.deepEqual(JSON.parse(out.stdout), { decision: 'allow' });
    else assert.equal(out.stdout, '');
  }
  const crashing = join(dir, 'crash.mjs');
  await writeFile(crashing, 'process.exit(1);\n');
  assert.equal(run('codex', crashing, SPAWN_PAYLOAD.codex).status, 0, 'a crashing hook must not block');
});

test('Windows command forms: exit 2 kept for Codex, JSON fallback for Antigravity, Git Bash form for Claude', () => {
  const win = (app) => swarmBlockCommand(app, 'C:\\aw\\swarm-block-hook.mjs', { platform: 'win32', runtime: 'C:\\node\\node.exe' });
  for (const app of ['codex', 'copilot']) {
    assert.match(win(app), /\$input \|/, app);
    assert.match(win(app), /if \(\$LASTEXITCODE -eq 2\) \{ exit 2 \}/, app);
    assert.match(win(app), /AW_SWARM_BLOCK_HOOK$/, app);
  }
  assert.match(win('antigravity'), /--app antigravity \|\| echo \{"decision":"allow"\}/);
  assert.match(win('cursor'), /--app cursor/);
  assert.match(win('claude'), /^\[ -f 'C:\/aw\/swarm-block-hook\.mjs' \]/);
  assert.match(mergeSwarmBlock('codex', {}, { platform: 'win32', runtime: 'C:\\node\\node.exe' }).hooks.PreToolUse[0].hooks[0].commandWindows, /LASTEXITCODE/);
});

test('merge and remove: idempotent, keep user hooks, drop emptied containers, per app', () => {
  const userNested = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] };
  const userFlat = { command: 'echo mine' };
  const seeds = {
    claude: { model: 'x', hooks: { PreToolUse: [userNested] } },
    codex: { hooks: { PreToolUse: [userNested] } },
    cursor: { version: 1, hooks: { preToolUse: [userFlat] } },
    copilot: { version: 1, hooks: { preToolUse: [userFlat] } },
    antigravity: { 'aw-memory': { Stop: [] }, other: 1 },
  };
  for (const app of APPS) {
    const seed = seeds[app];
    assert.equal(swarmBlockInstalled(app, seed), false);
    const once = mergeSwarmBlock(app, seed);
    assert.equal(swarmBlockInstalled(app, once), true, app);
    assert.deepEqual(mergeSwarmBlock(app, once), once, `${app} merge is idempotent`);
    assert.deepEqual(removeSwarmBlock(app, once), seed, `${app} remove restores the seed`);
    assert.deepEqual(removeSwarmBlock(app, {}), {}, app);
  }
  // Emptied containers go too.
  for (const app of APPS) assert.deepEqual(removeSwarmBlock(app, mergeSwarmBlock(app, {})), app === 'cursor' || app === 'copilot' ? { version: 1 } : {}, app);
  // Matchers are the ones the apps need.
  assert.equal(mergeSwarmBlock('claude', {}).hooks.PreToolUse[0].matcher, 'Workflow');
  assert.equal(mergeSwarmBlock('codex', {}).hooks.PreToolUse[0].matcher, '(^|collaboration)spawn_agent$');
  assert.equal(mergeSwarmBlock('cursor', {}).hooks.preToolUse[0].matcher, 'Task');
  assert.match(mergeSwarmBlock('antigravity', {})['aw-swarm-block'].PreToolUse[0].matcher, /^invoke_subagent$/);
  assert.equal(mergeSwarmBlock('copilot', {}).hooks.preToolUse[0].matcher, undefined);
});

test('merge refuses a malformed file and status never throws on one', () => {
  assert.throws(() => mergeSwarmBlock('claude', { hooks: [] }), /not an object/);
  assert.throws(() => mergeSwarmBlock('codex', { hooks: { PreToolUse: {} } }), /not an array/);
  assert.throws(() => mergeSwarmBlock('antigravity', { 'aw-swarm-block': 3 }), /not an object/);
  assert.throws(() => mergeSwarmBlock('claude', []), /not an object/);
  for (const app of APPS) assert.equal(swarmBlockInstalled(app, { hooks: 5, 'aw-swarm-block': 5 }), false);
});

test('coexists with the skill-nudge hook and the vm-guard: each installer leaves the others alone', () => {
  let settings = mergeNudgeHook({}, nudgeCommand());
  settings = mergeVmGuardGroups('claude', settings).settings;
  settings = mergeSwarmBlock('claude', settings);
  assert.equal(vmGuardInstalled(settings), true);
  assert.equal(swarmBlockInstalled('claude', settings), true);
  assert.equal(settings.hooks.PreToolUse.length, 2, 'vm-guard group and swarm-block group stay separate');

  const withoutGuard = removeVmGuardGroups(settings).settings;
  assert.equal(swarmBlockInstalled('claude', withoutGuard), true, 'vm-guard uninstall keeps the swarm block');
  const withoutNudge = removeNudgeHook(settings);
  assert.equal(swarmBlockInstalled('claude', withoutNudge), true, 'nudge uninstall keeps the swarm block');
  const withoutBlock = removeSwarmBlock('claude', settings);
  assert.equal(vmGuardInstalled(withoutBlock), true, 'swarm-block uninstall keeps the vm-guard');
  assert.ok(withoutBlock.hooks.PostToolBatch, 'swarm-block uninstall keeps the nudge');
});

test('aw-skills hooks install/status/uninstall adds and removes the block with the nudge, per app', unixOnly, async (t) => {
  const home = await tmp(t);
  const env = cleanEnv({ HOME: home, AW_HOME: home });
  const files = {
    claude: join(home, '.claude', 'settings.json'),
    codex: join(home, '.codex', 'hooks.json'),
    cursor: join(home, '.cursor', 'hooks.json'),
    copilot: join(home, '.copilot', 'hooks', 'aw-hooks.json'),
    antigravity: join(home, '.gemini', 'config', 'hooks.json'),
  };
  const cliRun = (...args) => spawnSync(process.execPath, [cli, 'hooks', ...args, '--user'], { encoding: 'utf8', env });
  for (const app of APPS) {
    await mkdir(join(files[app], '..'), { recursive: true });
    await writeFile(files[app], '{}\n');
    const settingsArgs = ['--target', app, '--settings', files[app]];
    const install = cliRun('install', ...settingsArgs);
    assert.equal(install.status, 0, install.stderr);
    const text = await readFile(files[app], 'utf8');
    assert.match(text, /AW_SWARM_BLOCK_HOOK/, app);
    assert.match(text, /AW_SKILLS_NUDGE_HOOK/, app);
    assert.match(cliRun('status', ...settingsArgs).stdout, / installed:/);
    assert.match(cliRun('install', ...settingsArgs).stdout, /No change/, `${app} install is idempotent`);

    // A nudge-only settings file (installed before AW10b) reports not installed, and install adds the block.
    const nudgeOnly = JSON.parse(text);
    await writeFile(files[app], `${JSON.stringify(removeSwarmBlock(app, nudgeOnly))}\n`);
    assert.match(cliRun('status', ...settingsArgs).stdout, /not installed/, app);
    assert.equal(cliRun('install', ...settingsArgs).status, 0);
    assert.match(await readFile(files[app], 'utf8'), /AW_SWARM_BLOCK_HOOK/);

    assert.equal(cliRun('uninstall', ...settingsArgs).status, 0);
    const after = await readFile(files[app], 'utf8');
    assert.doesNotMatch(after, /AW_SWARM_BLOCK_HOOK|AW_SKILLS_NUDGE_HOOK/, app);
  }
});

test('aw-skills hooks --target opencode installs, reports and removes the plugin directory', unixOnly, async (t) => {
  const home = await tmp(t);
  const config = join(home, '.config', 'opencode');
  await mkdir(config, { recursive: true });
  const env = cleanEnv({ HOME: home, AW_HOME: home, AW_OPENCODE_CONFIG_DIR: config });
  const run = (action, ...extra) => spawnSync(process.execPath, [cli, 'hooks', action, '--user', '--target', 'opencode', ...extra], { encoding: 'utf8', env });
  const pluginDir = openCodeBlockPluginDir(config);
  assert.match(run('status').stdout, /not installed/);
  assert.match(run('install', '--dry-run').stdout, /Would update/);
  assert.match(run('install').stdout, /Updated/);
  assert.match(run('status').stdout, /installed:/);
  assert.match(run('install').stdout, /No change/);
  assert.deepEqual(JSON.parse(run('status', '--json').stdout), { path: pluginDir, installed: true });
  assert.match(run('uninstall').stdout, /Updated/);
  assert.match(run('uninstall').stdout, /No change/);

  // A same-named directory the user made (no marker) is not ours to delete.
  await mkdir(pluginDir, { recursive: true });
  await writeFile(join(pluginDir, 'index.mjs'), '// mine\n');
  assert.match(run('uninstall').stdout, /No change/);
  assert.equal(await readFile(join(pluginDir, 'index.mjs'), 'utf8'), '// mine\n');
});

test('OpenCode plugin: throws on the subagent tool only, honours the escape hatch', unixOnly, async (t) => {
  const dir = await tmp(t);
  const pluginDir = join(dir, OPENCODE_BLOCK_PLUGIN_DIR);
  await mkdir(pluginDir, { recursive: true });
  await writeFile(join(pluginDir, 'index.mjs'), renderOpenCodeBlockPlugin());
  const probe = join(dir, 'probe.mjs');
  await writeFile(probe, `
    const mod = (await import(${JSON.stringify(join(pluginDir, 'index.mjs'))})).default;
    let hook;
    await mod.setup({ tool: { hook: (name, fn) => { if (name === 'execute.before') hook = fn; } } });
    const out = {};
    for (const [name, tool, input] of [['subagent', 'subagent', {}], ['scout', 'subagent', { agent: 'scout' }], ['general', 'subagent', { agent: 'general' }], ['read', 'read', {}], ['bash', 'bash', {}], ['task', 'task', {}]]) {
      try { await hook({ tool, input }); out[name] = 'allowed'; } catch (error) { out[name] = error.message; }
    }
    console.log(JSON.stringify({ id: mod.id, out }));
  `);
  const probeRun = (env) => JSON.parse(spawnSync(process.execPath, [probe], { encoding: 'utf8', env }).stdout);
  const blocked = probeRun(cleanEnv({ HOME: dir }));
  assert.equal(blocked.id, 'aw-swarm-block');
  assert.match(blocked.out.subagent, /aw-memory swarm run --plan/);
  assert.match(blocked.out.general, /aw-memory swarm run --plan/);
  assert.equal(blocked.out.scout, 'allowed', 'a workspace role is one bounded helper');
  assert.equal(blocked.out.read, 'allowed');
  assert.equal(blocked.out.bash, 'allowed');
  assert.equal(blocked.out.task, 'allowed');
  assert.equal(probeRun(cleanEnv({ HOME: dir, [ALLOW_NATIVE_ENV]: '1' })).out.subagent, 'allowed');
  await mkdir(join(dir, '.cache', 'aw-skills'), { recursive: true });
  await writeFile(join(dir, ALLOW_NATIVE_FILE), '');
  assert.equal(probeRun(cleanEnv({ HOME: dir })).out.subagent, 'allowed');
});

test('hook health sees the block hooks as ours, finds them healthy, and flags a moved script', unixOnly, async (t) => {
  const home = await tmp(t);
  const project = join(home, 'proj');
  await mkdir(project, { recursive: true });
  await mkdir(join(home, '.claude'), { recursive: true });
  const settingsPath = join(home, '.claude', 'settings.json');
  await writeFile(settingsPath, `${JSON.stringify(mergeSwarmBlock('claude', {}))}\n`);
  const config = join(home, '.config', 'opencode');
  const pluginDir = openCodeBlockPluginDir(config);
  const env = { ...process.env, HOME: home, AW_HOME: home, AW_OPENCODE_CONFIG_DIR: config };
  spawnSync(process.execPath, [cli, 'hooks', 'install', '--user', '--target', 'opencode'], { env });

  const healthy = await runHookHealth({ home, projectDir: project, env });
  assert.deepEqual(healthy.issues.filter((i) => /swarm-block/.test(`${i.command} ${i.path}`)), []);
  assert.equal(healthy.issues.some((i) => i.app === 'opencode' && i.path.startsWith(pluginDir)), false);

  const moved = mergeSwarmBlock('claude', {}, { path: join(home, 'gone', 'swarm-block-hook.mjs') });
  await writeFile(settingsPath, `${JSON.stringify(moved)}\n`);
  const broken = await runHookHealth({ home, projectDir: project, env });
  const issue = broken.issues.find((i) => /swarm-block-hook/.test(i.command ?? ''));
  assert.ok(issue, 'a missing swarm-block script is reported');
  assert.equal(issue.awOwned, true);
});
