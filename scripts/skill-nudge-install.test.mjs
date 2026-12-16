import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { hookCommand, mergeHookSettings, removeHookSettings } from '../packages/mnema/lib/memory/hook-install.mjs';
import { stableNodePath } from './lib/memory/hook-install.mjs';
import {
  ANTIGRAVITY_NUDGE_BUNDLE,
  CODEX_NUDGE_MATCHER,
  CURSOR_NUDGE_MATCHER,
  codexNudgeEntry,
  codexNudgeHookInstalled,
  copilotNudgeEntry,
  copilotNudgeHookInstalled,
  cursorNudgeEntry,
  cursorNudgeHookInstalled,
  mergeCodexNudgeHook,
  mergeCopilotNudgeHook,
  mergeCursorNudgeHook,
  removeCodexNudgeHook,
  removeCopilotNudgeHook,
  removeCursorNudgeHook,
  ANTIGRAVITY_NUDGE_MATCHER,
  NUDGE_HOOK_PATH,
  antigravityNudgeCommand,
  antigravityNudgeHookInstalled,
  isNudgeCommand,
  mergeAntigravityNudgeHook,
  mergeNudgeHook,
  nudgeCommand,
  nudgeHookInstalled,
  removeAntigravityNudgeHook,
  removeNudgeHook,
} from './lib/skill-nudge-install.mjs';

const cli = fileURLToPath(new URL('./aw-skills.mjs', import.meta.url));
const command = nudgeCommand();
const userHook = { type: 'command', command: 'echo mine' };

test('command bakes the repo path, honours the env override, and is ours', () => {
  assert.ok(command.startsWith('f="${AW_SKILLS_NUDGE_HOOK:-'));
  assert.ok(command.includes(NUDGE_HOOK_PATH));
  assert.ok(command.endsWith('[ -f "$f" ] || exit 0; exec node "$f"'));
  assert.equal(isNudgeCommand(command), true);
  assert.equal(isNudgeCommand(hookCommand('stop')), false);
  assert.equal(nudgeCommand('/a "b"/$x/h.mjs').includes('/a \\"b\\"/\\$x/h.mjs'), true);
});

test('merge adds one PostToolBatch hook with a 5 s timeout and no matcher', () => {
  for (const base of [{}, { model: 'x' }, { hooks: {} }]) {
    const next = mergeNudgeHook(base, command);
    assert.deepEqual(next.hooks.PostToolBatch, [{ hooks: [{ type: 'command', command, timeout: 5 }] }]);
    assert.equal(next.model, base.model);
  }
});

test('merge keeps aw-memory hooks and user PostToolBatch hooks; second merge is a no-op', () => {
  const memory = mergeHookSettings({}, [['Stop', null, 'stop', 30]]);
  const base = { ...memory, hooks: { ...memory.hooks, PostToolBatch: [{ matcher: 'Bash', hooks: [userHook] }] } };
  const once = mergeNudgeHook(base, command);
  assert.deepEqual(once.hooks.Stop, base.hooks.Stop);
  assert.deepEqual(once.hooks.PostToolBatch[0], base.hooks.PostToolBatch[0]);
  assert.equal(once.hooks.PostToolBatch.length, 2);
  assert.deepEqual(mergeNudgeHook(once, command), once);
  assert.equal(nudgeHookInstalled(once), true);
  assert.equal(nudgeHookInstalled(base), false);
});

test('merge refreshes a stale command in place', () => {
  const old = mergeNudgeHook({}, nudgeCommand('/old/hook.mjs'));
  const next = mergeNudgeHook(old, command);
  assert.equal(next.hooks.PostToolBatch.length, 1);
  assert.equal(next.hooks.PostToolBatch[0].hooks[0].command, command);
});

test('merge refuses a malformed hooks block', () => {
  assert.throws(() => mergeNudgeHook({ hooks: [] }, command), /hooks/);
  assert.throws(() => mergeNudgeHook({ hooks: { PostToolBatch: {} } }, command), /PostToolBatch/);
});

test('remove drops only our hook and empty containers', () => {
  assert.deepEqual(removeNudgeHook(mergeNudgeHook({}, command)), {});
  const shared = { hooks: { PostToolBatch: [{ hooks: [userHook, { type: 'command', command }] }], Stop: [{ hooks: [userHook] }] }, model: 'x' };
  const next = removeNudgeHook(shared);
  assert.deepEqual(next.hooks.PostToolBatch, [{ hooks: [userHook] }]);
  assert.deepEqual(next.hooks.Stop, shared.hooks.Stop);
  assert.deepEqual(removeNudgeHook(next), next);
});

test('aw-memory removal leaves our hook, and ours leaves aw-memory hooks', () => {
  const both = mergeNudgeHook(mergeHookSettings({}, [['Stop', null, 'stop', 30]]), command);
  assert.equal(removeHookSettings(both).hooks.PostToolBatch.length, 1);
  assert.equal(removeNudgeHook(both).hooks.Stop.length, 1);
});

function run(args) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
}

test('CLI install, status, uninstall round-trip against a temp settings file', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'aw-nudge-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const settings = join(dir, 'settings.json');
  await writeFile(settings, `${JSON.stringify({ model: 'x', hooks: { PostToolBatch: [{ hooks: [userHook] }] } })}\n`);
  const original = await readFile(settings, 'utf8');
  const args = (sub, ...more) => ['hooks', sub, '--user', '--settings', settings, ...more];

  assert.equal(JSON.parse(run(args('status', '--json')).stdout).installed, false);

  const dry = run(args('install', '--dry-run'));
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(await readFile(settings, 'utf8'), original);

  const install = run(args('install'));
  assert.equal(install.status, 0, install.stderr);
  const installed = JSON.parse(await readFile(settings, 'utf8'));
  assert.equal(installed.hooks.PostToolBatch.length, 2);
  assert.equal(installed.hooks.PostToolBatch[1].hooks[0].command, command);
  assert.equal((await readdir(dir)).filter((n) => n.includes('.aw-backup-')).length, 1);
  assert.equal(JSON.parse(run(args('status', '--json')).stdout).installed, true);

  const again = run(args('install'));
  assert.match(again.stdout, /No change/);
  assert.equal((await readdir(dir)).filter((n) => n.includes('.aw-backup-')).length, 1);

  const out = run(args('uninstall'));
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(await readFile(settings, 'utf8')), JSON.parse(original));
});

test('CLI creates an absent settings file and refuses invalid JSON', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'aw-nudge-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const fresh = join(dir, 'new', 'settings.json');
  assert.equal(run(['hooks', 'install', '--user', '--settings', fresh]).status, 0);
  assert.equal(nudgeHookInstalled(JSON.parse(await readFile(fresh, 'utf8'))), true);

  const bad = join(dir, 'bad.json');
  await writeFile(bad, '{nope');
  const result = run(['hooks', 'install', '--user', '--settings', bad]);
  assert.notEqual(result.status, 0);
  assert.equal(await readFile(bad, 'utf8'), '{nope');
});

test('CLI rejects a missing --user and an unknown hooks action', () => {
  assert.notEqual(run(['hooks', 'install']).status, 0);
  assert.notEqual(run(['hooks', 'bogus', '--user']).status, 0);
  assert.notEqual(run(['hooks', 'install', '--user', '--target', 'bogus']).status, 0);
});

// ---- Antigravity hooks.json ----

test('antigravityNudgeCommand supports POSIX and win32, carries marker, and emits {} when missing', () => {
  const posix = antigravityNudgeCommand('/missing/skill-nudge-hook.mjs', { platform: 'darwin' });
  assert.equal(isNudgeCommand(posix), true);
  const shellRun = spawnSync('sh', ['-c', posix], {
    encoding: 'utf8',
    env: { ...process.env, AW_SKILLS_NUDGE_HOOK: '/nonexistent/missing-hook.mjs' },
  });
  assert.equal(shellRun.status, 0);
  assert.deepEqual(JSON.parse(shellRun.stdout), {});

  const win = antigravityNudgeCommand('C:\\repo\\scripts\\skill-nudge-hook.mjs', { platform: 'win32', runtime: 'C:\\Program Files\\nodejs\\node.exe' });
  assert.equal(isNudgeCommand(win), true);
  assert.ok(win.includes('"C:\\Program Files\\nodejs\\node.exe" "C:\\repo\\scripts\\skill-nudge-hook.mjs" --antigravity || echo {}'));
  assert.ok(!win.includes('%AW_SKILLS_NUDGE_HOOK%'), 'Windows user command must not expand environment variables in cmd.exe');
  assert.match(win, /rem AW_SKILLS_NUDGE_HOOK$/);
});

test('mergeAntigravityNudgeHook writes aw-skill-nudge bundle, preserves aw-memory and enabled: false, and is idempotent', () => {
  assert.equal(ANTIGRAVITY_NUDGE_BUNDLE, 'aw-skill-nudge');
  assert.equal(ANTIGRAVITY_NUDGE_MATCHER, 'read_file|edit_file|write_file|run_command|invoke_subagent');

  const agCmd = antigravityNudgeCommand('/repo/scripts/skill-nudge-hook.mjs', { platform: 'linux' });
  const base = {
    'aw-memory': { SessionStart: [{ type: 'command', command: 'mem', timeout: 10 }] },
    'aw-skill-nudge': { enabled: false },
  };
  const once = mergeAntigravityNudgeHook(base, agCmd);
  assert.deepEqual(once['aw-memory'], base['aw-memory']);
  assert.equal(once['aw-skill-nudge'].enabled, false);
  assert.deepEqual(once['aw-skill-nudge'].PostToolUse, [
    {
      matcher: 'read_file|edit_file|write_file|run_command|invoke_subagent',
      hooks: [{ type: 'command', command: agCmd, timeout: 5 }],
    },
  ]);
  assert.deepEqual(once['aw-skill-nudge'].PostInvocation, [
    { type: 'command', command: agCmd, timeout: 5 },
  ]);
  assert.equal(antigravityNudgeHookInstalled(once), true);
  assert.equal(antigravityNudgeHookInstalled(base), false);
  assert.deepEqual(mergeAntigravityNudgeHook(once, agCmd), once);

  const removed = removeAntigravityNudgeHook(once);
  assert.deepEqual(removed, { 'aw-memory': base['aw-memory'] });
  assert.equal(antigravityNudgeHookInstalled(removed), false);
});

test('mergeAntigravityNudgeHook refuses malformed aw-skill-nudge blocks while status and remove stay safe', () => {
  const agCmd = antigravityNudgeCommand('/repo/scripts/skill-nudge-hook.mjs', { platform: 'linux' });
  assert.throws(() => mergeAntigravityNudgeHook({ 'aw-skill-nudge': [] }, agCmd), /aw-skill-nudge/);
  assert.equal(antigravityNudgeHookInstalled({ 'aw-skill-nudge': [] }), false);
  assert.deepEqual(removeAntigravityNudgeHook({ 'aw-skill-nudge': [] }), { 'aw-skill-nudge': [] });
});

test('CLI hooks --target antigravity round-trips hooks.json and honours GEMINI_CONFIG_DIR', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'aw-nudge-ag-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const hooksJson = join(dir, 'hooks.json');
  await writeFile(
    hooksJson,
    `${JSON.stringify({ 'aw-memory': { Stop: [{ type: 'command', command: 'mem-stop', timeout: 30 }] } }, null, 2)}\n`,
  );
  const original = await readFile(hooksJson, 'utf8');
  const args = (sub, ...more) => ['hooks', sub, '--user', '--target', 'antigravity', '--settings', hooksJson, ...more];

  assert.equal(JSON.parse(run(args('status', '--json')).stdout).installed, false);

  const dry = run(args('install', '--dry-run'));
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(await readFile(hooksJson, 'utf8'), original);

  const install = run(args('install'));
  assert.equal(install.status, 0, install.stderr);
  const installed = JSON.parse(await readFile(hooksJson, 'utf8'));
  assert.deepEqual(installed['aw-memory'], JSON.parse(original)['aw-memory']);
  assert.equal(antigravityNudgeHookInstalled(installed), true);
  assert.equal((await readdir(dir)).filter((n) => n.includes('.aw-backup-')).length, 1);
  assert.equal(JSON.parse(run(args('status', '--json')).stdout).installed, true);

  const again = run(args('install'));
  assert.match(again.stdout, /No change/);
  assert.equal((await readdir(dir)).filter((n) => n.includes('.aw-backup-')).length, 1);

  const uninstall = run(args('uninstall'));
  assert.equal(uninstall.status, 0, uninstall.stderr);
  assert.deepEqual(JSON.parse(await readFile(hooksJson, 'utf8')), JSON.parse(original));

  const geminiDir = join(dir, 'gemini-cfg');
  const viaEnv = spawnSync(process.execPath, [cli, 'hooks', 'install', '--user', '--target', 'antigravity'], {
    encoding: 'utf8',
    env: { ...process.env, GEMINI_CONFIG_DIR: geminiDir },
  });
  assert.equal(viaEnv.status, 0, viaEnv.stderr);
  assert.equal(antigravityNudgeHookInstalled(JSON.parse(await readFile(join(geminiDir, 'hooks.json'), 'utf8'))), true);
});

test('antigravityNudgeCommand defaults runtime to stableNodePath and respects explicit runtime', () => {
  const expectedRuntime = stableNodePath({ platform: 'darwin' });
  const posix = antigravityNudgeCommand('/missing/skill-nudge-hook.mjs', { platform: 'darwin' });
  assert.equal(posix, antigravityNudgeCommand('/missing/skill-nudge-hook.mjs', { platform: 'darwin', runtime: expectedRuntime }));
  assert.ok(posix.includes(`'${expectedRuntime}'`));
  if (!expectedRuntime.includes('/Cellar/')) {
    assert.equal(posix.includes('/Cellar/'), false);
  }

  const custom = antigravityNudgeCommand('/missing/skill-nudge-hook.mjs', { platform: 'darwin', runtime: '/custom/bin/node' });
  assert.ok(custom.includes("'/custom/bin/node'"));
});

test('CLI hooks install --target antigravity rewrites broken Cellar command while preserving aw-memory', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'aw-nudge-ag-cellar-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const hooksJson = join(dir, 'hooks.json');
  const brokenCmd = "[ -f '/repo/scripts/skill-nudge-hook.mjs' ] && [ -x '/opt/homebrew/Cellar/node/99.0.0/bin/node' ] || { printf '{}\\n'; exit 0; }; '/opt/homebrew/Cellar/node/99.0.0/bin/node' '/repo/scripts/skill-nudge-hook.mjs' --antigravity || { printf '{}\\n'; exit 0; } # AW_SKILLS_NUDGE_HOOK";
  const memoryBundle = { Stop: [{ type: 'command', command: 'mem-stop', timeout: 30 }] };
  await writeFile(
    hooksJson,
    `${JSON.stringify({
      'aw-memory': memoryBundle,
      'aw-skill-nudge': {
        PostToolUse: [{ matcher: ANTIGRAVITY_NUDGE_MATCHER, hooks: [{ type: 'command', command: brokenCmd, timeout: 5 }] }],
        PostInvocation: [{ type: 'command', command: brokenCmd, timeout: 5 }],
      },
    }, null, 2)}\n`,
  );

  const res = run(['hooks', 'install', '--user', '--target', 'antigravity', '--settings', hooksJson]);
  assert.equal(res.status, 0, res.stderr);
  const updated = JSON.parse(await readFile(hooksJson, 'utf8'));
  assert.deepEqual(updated['aw-memory'], memoryBundle);
  const expected = antigravityNudgeCommand();
  assert.equal(updated['aw-skill-nudge'].PostToolUse[0].hooks[0].command, expected);
  assert.equal(updated['aw-skill-nudge'].PostInvocation[0].command, expected);
  const stable = stableNodePath();
  assert.ok(expected.includes(stable));
  assert.equal(expected.includes('/Cellar/node/99.0.0/'), false);
  if (!stable.includes('/Cellar/')) {
    assert.equal(expected.includes('/Cellar/'), false);
  }
});

// ---- Codex, Cursor and Copilot CLI nudge hooks ----

const runtime = process.execPath;
const harnessKit = {
  codex: {
    entry: () => codexNudgeEntry(NUDGE_HOOK_PATH, { runtime }),
    merge: mergeCodexNudgeHook,
    remove: removeCodexNudgeHook,
    installed: codexNudgeHookInstalled,
    other: { hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }], SessionStart: [{ hooks: [{ type: 'command', command: 'echo start' }] }] } },
    file: ['.codex', 'hooks.json'],
  },
  cursor: {
    entry: () => cursorNudgeEntry(NUDGE_HOOK_PATH, { platform: 'darwin', runtime }),
    merge: mergeCursorNudgeHook,
    remove: removeCursorNudgeHook,
    installed: cursorNudgeHookInstalled,
    other: { version: 1, hooks: { postToolUse: [{ command: 'echo mine', matcher: 'Read' }], sessionStart: [{ command: 'echo start' }] } },
    file: ['.cursor', 'hooks.json'],
  },
  copilot: {
    entry: () => copilotNudgeEntry(NUDGE_HOOK_PATH, { runtime }),
    merge: (settings, entry) => mergeCopilotNudgeHook(settings, entry, copilotNudgeEntry(NUDGE_HOOK_PATH, { runtime, event: 'prompt' })),
    remove: removeCopilotNudgeHook,
    installed: copilotNudgeHookInstalled,
    other: { version: 1, hooks: { postToolUse: [{ type: 'command', bash: 'echo mine' }], userPromptSubmitted: [{ type: 'command', bash: 'echo prompt' }], sessionStart: [{ type: 'command', bash: 'echo start' }] } },
    file: ['.copilot', 'hooks', 'aw-hooks.json'],
  },
};

test('entries carry the marker, the --harness flag and the pinned runtime, and exit 0 when files are missing', () => {
  const codex = codexNudgeEntry(NUDGE_HOOK_PATH, { runtime });
  assert.equal(codex.matcher, CODEX_NUDGE_MATCHER);
  assert.equal(codex.hook.type, 'command');
  assert.ok(codex.hook.command.includes('--harness codex') && isNudgeCommand(codex.hook.command));
  assert.ok(codex.hook.commandWindows.includes('--harness codex') && isNudgeCommand(codex.hook.commandWindows));
  const cursor = cursorNudgeEntry(NUDGE_HOOK_PATH, { platform: 'darwin', runtime });
  assert.equal(cursor.matcher, CURSOR_NUDGE_MATCHER);
  assert.ok(cursor.command.includes('--harness cursor') && isNudgeCommand(cursor.command));
  const winCursor = cursorNudgeEntry('C:\\aw\\skill-nudge-hook.mjs', { platform: 'win32', runtime: 'C:\\node\\node.exe' });
  assert.ok(winCursor.command.includes('--harness cursor') && isNudgeCommand(winCursor.command));
  const copilot = copilotNudgeEntry(NUDGE_HOOK_PATH, { runtime });
  assert.ok(copilot.bash.includes('--harness copilot') && isNudgeCommand(copilot.bash) && isNudgeCommand(copilot.powershell));
  assert.equal(copilot.timeoutSec, 5);
  for (const sh of [codex.hook.command, cursor.command, copilot.bash]) {
    assert.ok(sh.includes(runtime) && sh.includes(NUDGE_HOOK_PATH));
  }
  // Missing hook file or runtime: silent success, no stdout.
  const gone = codexNudgeEntry('/nonexistent/aw/skill-nudge-hook.mjs', { runtime }).hook.command;
  const noRuntime = codexNudgeEntry(NUDGE_HOOK_PATH, { runtime: '/nonexistent/node' }).hook.command;
  for (const cmd of [gone, noRuntime]) {
    const run = spawnSync('sh', ['-c', cmd], { input: '{}', encoding: 'utf8' });
    assert.equal(run.status, 0);
    assert.equal(run.stdout, '');
  }
});

for (const [name, kit] of Object.entries(harnessKit)) {
  test(`${name}: merge is idempotent, keeps other hooks, and status/remove work`, () => {
    assert.equal(kit.installed({}), false);
    const once = kit.merge(kit.other, kit.entry());
    const twice = kit.merge(once, kit.entry());
    assert.deepEqual(twice, once);
    assert.equal(kit.installed(once), true);
    // Other hooks survive the merge untouched.
    assert.deepEqual(kit.merge({}, kit.entry()).hooks !== undefined, true);
    for (const [event, list] of Object.entries(kit.other.hooks)) assert.ok(once.hooks[event].length >= list.length);
    assert.deepEqual(kit.remove(once), kit.other);
    assert.equal(kit.installed(kit.remove(once)), false);
  });

  test(`${name}: remove drops emptied containers and refreshes a stale entry in place`, () => {
    const only = kit.merge({}, kit.entry());
    const gone = kit.remove(only);
    assert.equal(gone.hooks, undefined);
    assert.equal(kit.remove({}).hooks, undefined);
    const stale = JSON.parse(JSON.stringify(only).replaceAll(NUDGE_HOOK_PATH, '/old/path.mjs'));
    assert.deepEqual(kit.merge(stale, kit.entry()), only);
    assert.equal(kit.installed({ hooks: 'broken' }), false);
    assert.throws(() => kit.merge({ hooks: 'broken' }, kit.entry()), TypeError);
  });

  test(`${name}: CLI install, status and remove round-trip with --settings and default path under HOME`, async (t) => {
    const home = await mkdtemp(join(tmpdir(), 'aw-nudge-home-'));
    t.after(() => rm(home, { recursive: true, force: true }));
    const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: '' };
    const run = (...args) => spawnSync(process.execPath, [cli, 'hooks', ...args, '--user', '--target', name], { encoding: 'utf8', env });
    const file = join(home, ...kit.file);
    assert.match(run('status').stdout, /not installed/);
    assert.equal(run('install').status, 0);
    const doc = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(kit.installed(doc), true);
    assert.match(run('status').stdout, / installed/);
    assert.match(run('install').stdout, /No change/);
    assert.equal(run('uninstall').status, 0);
    assert.equal(kit.installed(JSON.parse(await readFile(file, 'utf8'))), false);
  });
}

test('CLI nudge install does not touch the health hook or other targets', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'aw-nudge-settings-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'hooks.json');
  await writeFile(file, JSON.stringify(harnessKit.cursor.other));
  const result = spawnSync(process.execPath, [cli, 'hooks', 'install', '--user', '--target', 'cursor', '--settings', file], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const doc = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual(doc.hooks.sessionStart, harnessKit.cursor.other.hooks.sessionStart);
  assert.equal(doc.hooks.postToolUse.length, 2);
});

test('copilot: both postToolUse and userPromptSubmitted get our entry; removal cleans both', () => {
  const doc = mergeCopilotNudgeHook(harnessKit.copilot.other);
  for (const event of ['postToolUse', 'userPromptSubmitted']) {
    assert.equal(doc.hooks[event].filter((hook) => isNudgeCommand(hook.bash)).length, 1);
    assert.equal(doc.hooks[event][0].bash.startsWith('echo'), true);
  }
  const prompt = doc.hooks.userPromptSubmitted.find((hook) => isNudgeCommand(hook.bash));
  assert.ok(prompt.bash.includes('--event prompt') && prompt.powershell.includes('--event prompt'));
  assert.match(prompt.powershell, /\$input \| & '/);
  assert.equal(doc.hooks.postToolUse.find((hook) => isNudgeCommand(hook.bash)).bash.includes('--event'), false);
  // One entry alone is not "installed".
  const half = structuredClone(doc);
  delete half.hooks.userPromptSubmitted;
  assert.equal(copilotNudgeHookInstalled(half), false);
  assert.equal(copilotNudgeHookInstalled(mergeCopilotNudgeHook(half)), true);
  assert.deepEqual(removeCopilotNudgeHook(doc), harnessKit.copilot.other);
});

test('PowerShell nudge commands forward stdin to node', () => {
  const runtime = '/opt/node/bin/node';
  assert.match(codexNudgeEntry(NUDGE_HOOK_PATH, { runtime }).hook.commandWindows, /\$input \| & '/);
  assert.match(copilotNudgeEntry(NUDGE_HOOK_PATH, { runtime }).powershell, /\$input \| & '/);
});
