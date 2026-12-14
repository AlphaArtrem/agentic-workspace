import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmod, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { applySafeFixes, isAwOwnedCommand, runHookHealth } from './lib/hook-health.mjs';
import {
  ANTIGRAVITY_RTK_BUNDLE,
  OPENCODE_RTK_CONFIG_FILENAME,
  RTK_ADDED_HOOK_KEY,
  RTK_EVENT,
  RTK_MARKER,
  RTK_TARGETS,
  RTK_TIMEOUT_SECONDS,
  applyOpencodeRtk,
  codexRtkEntry,
  copilotRtkEntry,
  findRtkOnPath,
  hasExternalOpencodeRtk,
  hasExternalRtkHook,
  isAnyRtkHookCommand,
  isAwRtkHookCommand,
  mergeRtkHook,
  opencodeRtkConfigPath,
  removeRtkHook,
  rtkHookCommand,
  rtkHookInstalled,
} from './lib/rtk-wiring.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const awSkillsCli = join(repo, 'scripts', 'aw-skills.mjs');
const unixOnly = { skip: process.platform === 'win32' ? 'POSIX shell test is Unix-only' : false };

async function makeSandbox(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aw-rtk-wiring-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const home = join(root, 'home');
  const bin = join(root, 'bin');
  const project = join(root, 'project');
  await mkdir(home, { recursive: true });
  await mkdir(bin, { recursive: true });
  await mkdir(project, { recursive: true });
  return { root, home, bin, project };
}

async function writeStubExec(binDir, name, scriptBody, mode = 0o755) {
  const file = join(binDir, name);
  await writeFile(file, `#!/bin/sh\n${scriptBody}\n`, 'utf8');
  await chmod(file, mode);
  return file;
}

function runAwSkills(args, env = {}) {
  const merged = { ...process.env, ...env };
  if (env.HOME && env.XDG_CONFIG_HOME === undefined) {
    merged.XDG_CONFIG_HOME = join(env.HOME, '.config');
  }
  return spawnSync(process.execPath, [awSkillsCli, ...args], {
    encoding: 'utf8',
    cwd: repo,
    env: merged,
  });
}

test('rtk constants and command predicates', () => {
  assert.equal(RTK_EVENT, 'PreToolUse');
  assert.equal(RTK_MARKER, 'AW_RTK_HOOK');
  assert.equal(RTK_TIMEOUT_SECONDS, 10);
  assert.equal(ANTIGRAVITY_RTK_BUNDLE, 'aw-rtk');
  assert.equal(RTK_ADDED_HOOK_KEY, 'aw-rtk');
  assert.deepEqual(RTK_TARGETS, ['claude', 'codex', 'cursor', 'copilot', 'antigravity', 'opencode']);
  assert.equal(OPENCODE_RTK_CONFIG_FILENAME, 'rtk.json');

  const claudeCmd = rtkHookCommand('claude', { platform: 'darwin' });
  assert.equal(isAwRtkHookCommand(claudeCmd), true);
  assert.equal(isAnyRtkHookCommand(claudeCmd), true);
  assert.equal(isAwOwnedCommand(claudeCmd), true);

  assert.equal(isAwRtkHookCommand('rtk hook claude'), false);
  assert.equal(isAnyRtkHookCommand('rtk hook claude'), true);
  assert.equal(isAnyRtkHookCommand('/usr/local/bin/rtk hook codex'), true);
  assert.equal(isAnyRtkHookCommand('"C:\\tools\\rtk.exe" hook antigravity'), true);
  assert.equal(isAnyRtkHookCommand('echo rtk'), false);
  assert.equal(isAnyRtkHookCommand(null), false);
});

test('rtkHookCommand and codexRtkEntry emit exact Unix and Win32 commands', () => {
  assert.equal(
    rtkHookCommand('claude', { platform: 'linux' }),
    'command -v rtk >/dev/null 2>&1 && rtk hook claude || exit 0 # AW_RTK_HOOK',
  );
  assert.equal(
    rtkHookCommand('claude', { platform: 'win32' }),
    'where rtk >nul 2>nul && rtk hook claude || ver >nul & rem AW_RTK_HOOK',
  );
  assert.equal(
    rtkHookCommand('codex', { platform: 'darwin' }),
    'command -v rtk >/dev/null 2>&1 && rtk hook codex || exit 0 # AW_RTK_HOOK',
  );
  assert.equal(
    rtkHookCommand('codex', { platform: 'win32' }),
    'if (Get-Command rtk -ErrorAction SilentlyContinue) { & rtk hook codex }; exit 0 # AW_RTK_HOOK',
  );
  assert.equal(
    rtkHookCommand('antigravity', { platform: 'linux' }),
    `command -v rtk >/dev/null 2>&1 && rtk hook antigravity || printf '%s\\n' '{"decision":"allow"}' # AW_RTK_HOOK`,
  );
  assert.equal(
    rtkHookCommand('antigravity', { platform: 'win32' }),
    'where rtk >nul 2>nul && rtk hook antigravity || echo {"decision":"allow"} & rem AW_RTK_HOOK',
  );
  assert.equal(
    rtkHookCommand('cursor', { platform: 'linux' }),
    `command -v rtk >/dev/null 2>&1 && rtk hook cursor || printf '%s\\n' '{"continue":true,"permission":"allow"}' # AW_RTK_HOOK`,
  );
  assert.equal(
    rtkHookCommand('cursor', { platform: 'win32' }),
    'where rtk >nul 2>nul && rtk hook cursor || echo {"continue":true,"permission":"allow"} & rem AW_RTK_HOOK',
  );
  assert.equal(
    rtkHookCommand('copilot', { platform: 'linux' }),
    `command -v rtk >/dev/null 2>&1 && rtk hook copilot || printf '%s\\n' '{}' # AW_RTK_HOOK`,
  );
  assert.equal(
    rtkHookCommand('copilot', { platform: 'win32' }),
    'if (Get-Command rtk -ErrorAction SilentlyContinue) { & rtk hook copilot }; exit 0 # AW_RTK_HOOK',
  );

  assert.deepEqual(codexRtkEntry(), {
    type: 'command',
    command: 'command -v rtk >/dev/null 2>&1 && rtk hook codex || exit 0 # AW_RTK_HOOK',
    commandWindows: 'if (Get-Command rtk -ErrorAction SilentlyContinue) { & rtk hook codex }; exit 0 # AW_RTK_HOOK',
    timeout: 10,
  });
  assert.deepEqual(copilotRtkEntry(), {
    type: 'command',
    bash: `command -v rtk >/dev/null 2>&1 && rtk hook copilot || printf '%s\\n' '{}' # AW_RTK_HOOK`,
    powershell: 'if (Get-Command rtk -ErrorAction SilentlyContinue) { & rtk hook copilot }; exit 0 # AW_RTK_HOOK',
    timeoutSec: 10,
  });
});

test('findRtkOnPath detects executable rtk and ignores missing or non-executable entries', async (t) => {
  const { bin, root } = await makeSandbox(t);
  const otherDir = join(root, 'empty');
  await mkdir(otherDir, { recursive: true });

  assert.equal(findRtkOnPath({ env: { PATH: otherDir }, platform: 'darwin' }), null);
  assert.equal(findRtkOnPath({ env: { PATH: '' }, platform: 'darwin' }), null);

  if (process.platform !== 'win32') {
    await writeStubExec(otherDir, 'rtk', 'exit 0', 0o644);
    assert.equal(findRtkOnPath({ env: { PATH: otherDir }, platform: 'darwin' }), null);
  }

  const stub = await writeStubExec(bin, 'rtk', 'exit 0');
  assert.equal(findRtkOnPath({ env: { PATH: `${otherDir}:${bin}` }, platform: 'darwin' }), stub);

  const winExe = join(bin, 'rtk.exe');
  await writeFile(winExe, 'stub', 'utf8');
  assert.equal(findRtkOnPath({ env: { PATH: `${otherDir};${bin}` }, platform: 'win32' }), winExe);
});

test('mergeRtkHook and removeRtkHook are idempotent and clean across claude, codex, cursor, copilot, and antigravity', () => {
  for (const target of RTK_TARGETS.filter((t) => t !== 'opencode')) {
    const initial = { theme: 'dark', hooks: target === 'antigravity' ? undefined : { Stop: [{ hooks: [{ type: 'command', command: 'echo stop' }] }] } };
    if (target === 'antigravity') delete initial.hooks;
    if (target === 'cursor' || target === 'copilot') initial.version = 1;

    const first = mergeRtkHook(initial, target, { platform: 'linux' });
    assert.equal(first.changed, true);
    assert.equal(first.skippedReason, null);
    assert.equal(rtkHookInstalled(first.settings, target), true);

    if (target === 'antigravity') {
      assert.equal(first.settings[ANTIGRAVITY_RTK_BUNDLE].PreToolUse[0].matcher, 'run_command');
    } else if (target === 'cursor') {
      assert.equal(first.settings.version, 1);
      assert.equal(first.settings.hooks.PreToolUse, undefined);
      assert.deepEqual(first.settings.hooks.preToolUse, [{
        command: rtkHookCommand('cursor', { platform: 'linux' }),
        matcher: 'Shell',
        timeout: RTK_TIMEOUT_SECONDS,
      }]);
    } else if (target === 'copilot') {
      assert.equal(first.settings.version, 1);
      assert.equal(first.settings.hooks.PreToolUse, undefined);
      assert.deepEqual(first.settings.hooks.preToolUse, [copilotRtkEntry()]);
    } else {
      assert.equal(first.settings.hooks.PreToolUse[0].matcher, 'Bash');
      if (target === 'codex') {
        assert.ok(first.settings.hooks.PreToolUse[0].hooks[0].commandWindows);
      }
    }

    const second = mergeRtkHook(first.settings, target, { platform: 'linux' });
    assert.equal(second.changed, false);
    assert.equal(second.skippedReason, null);
    assert.equal(JSON.stringify(second.settings), JSON.stringify(first.settings));

    const removed = removeRtkHook(first.settings, target);
    assert.equal(rtkHookInstalled(removed, target), false);
    assert.deepEqual(removed, initial);
  }

  // Cursor and Copilot merge set version: 1 when missing
  const cursorFresh = mergeRtkHook({}, 'cursor', { platform: 'linux' });
  assert.equal(cursorFresh.settings.version, 1);
  assert.equal(rtkHookInstalled(cursorFresh.settings, 'cursor'), true);

  const copilotFresh = mergeRtkHook({}, 'copilot', { platform: 'linux' });
  assert.equal(copilotFresh.settings.version, 1);
  assert.equal(rtkHookInstalled(copilotFresh.settings, 'copilot'), true);
});

test('mergeRtkHook preserves existing user rtk hooks across claude, codex, and antigravity', () => {
  const claudeUser = {
    hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'rtk hook claude' }] }],
    },
  };
  assert.equal(hasExternalRtkHook(claudeUser, 'claude'), true);
  const claudeRes = mergeRtkHook(claudeUser, 'claude');
  assert.equal(claudeRes.changed, false);
  assert.equal(claudeRes.skippedReason, 'user-rtk-present');
  assert.deepEqual(claudeRes.settings, claudeUser);

  const codexUser = {
    hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: '/opt/homebrew/bin/rtk hook codex' }] }],
    },
  };
  assert.equal(hasExternalRtkHook(codexUser, 'codex'), true);
  const codexRes = mergeRtkHook(codexUser, 'codex');
  assert.equal(codexRes.changed, false);
  assert.equal(codexRes.skippedReason, 'user-rtk-present');
  assert.deepEqual(codexRes.settings, codexUser);

  const pluginHooks = {
    hooks: {
      PreToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: 'rtk hook antigravity' }] }],
    },
  };
  const agUser = { theme: 'light' };
  assert.equal(hasExternalRtkHook(agUser, 'antigravity', { antigravityPluginHooks: pluginHooks }), true);
  const agRes = mergeRtkHook(agUser, 'antigravity', { antigravityPluginHooks: pluginHooks });
  assert.equal(agRes.changed, false);
  assert.equal(agRes.skippedReason, 'user-rtk-present');
  assert.deepEqual(agRes.settings, agUser);

  // removeRtkHook leaves user rtk entries intact even when called directly
  assert.deepEqual(removeRtkHook(claudeUser, 'claude'), claudeUser);
  assert.deepEqual(removeRtkHook(codexUser, 'codex'), codexUser);

  const cursorUserFlat = {
    version: 1,
    hooks: {
      preToolUse: [{ matcher: 'Shell', command: 'rtk hook cursor' }],
    },
  };
  assert.equal(hasExternalRtkHook(cursorUserFlat, 'cursor'), true);
  const cursorRes = mergeRtkHook(cursorUserFlat, 'cursor');
  assert.equal(cursorRes.changed, false);
  assert.equal(cursorRes.skippedReason, 'user-rtk-present');
  assert.deepEqual(cursorRes.settings, cursorUserFlat);
  assert.deepEqual(removeRtkHook(cursorUserFlat, 'cursor'), cursorUserFlat);

  const copilotUser = {
    version: 1,
    hooks: {
      preToolUse: [{ type: 'command', bash: 'rtk hook copilot' }],
    },
  };
  assert.equal(hasExternalRtkHook(copilotUser, 'copilot'), true);
  const copilotRes = mergeRtkHook(copilotUser, 'copilot');
  assert.equal(copilotRes.changed, false);
  assert.equal(copilotRes.skippedReason, 'user-rtk-present');
  assert.deepEqual(copilotRes.settings, copilotUser);
  assert.deepEqual(removeRtkHook(copilotUser, 'copilot'), copilotUser);
});

test('mergeRtkHook validates malformed settings shapes with TypeError', () => {
  assert.throws(() => mergeRtkHook(null, 'claude'), TypeError);
  assert.throws(() => mergeRtkHook({ hooks: [] }, 'claude'), TypeError);
  assert.throws(() => mergeRtkHook({ hooks: { PreToolUse: {} } }, 'codex'), TypeError);
  assert.throws(() => mergeRtkHook({ [ANTIGRAVITY_RTK_BUNDLE]: [] }, 'antigravity'), TypeError);
  assert.throws(() => mergeRtkHook({ [ANTIGRAVITY_RTK_BUNDLE]: { PreToolUse: 'bad' } }, 'antigravity'), TypeError);
});

test('fail-open shell fallback works when rtk is missing at runtime and delegates when present', unixOnly, async (t) => {
  const { bin } = await makeSandbox(t);

  const claudeCmd = rtkHookCommand('claude', { platform: 'linux' });
  const codexCmd = rtkHookCommand('codex', { platform: 'linux' });
  const cursorCmd = rtkHookCommand('cursor', { platform: 'linux' });
  const copilotCmd = rtkHookCommand('copilot', { platform: 'linux' });
  const agCmd = rtkHookCommand('antigravity', { platform: 'linux' });

  // Missing rtk on PATH -> fail-open
  for (const [name, cmd, expectedStdout] of [
    ['claude', claudeCmd, ''],
    ['codex', codexCmd, ''],
    ['cursor', cursorCmd, '{"continue":true,"permission":"allow"}\n'],
    ['copilot', copilotCmd, '{}\n'],
    ['antigravity', agCmd, '{"decision":"allow"}\n'],
  ]) {
    const res = spawnSync('sh', ['-c', cmd], {
      encoding: 'utf8',
      env: { PATH: '/usr/bin:/bin' },
    });
    assert.equal(res.status, 0, `${name} missing rtk failed: ${res.stderr}`);
    assert.equal(res.stdout, expectedStdout, `${name} stdout mismatch`);
  }

  // Present rtk stub -> delegates
  await writeStubExec(bin, 'rtk', 'printf "rtk:%s:%s\\n" "$1" "$2"');
  const agWithStub = spawnSync('sh', ['-c', agCmd], {
    encoding: 'utf8',
    env: { PATH: `${bin}:/usr/bin:/bin` },
  });
  assert.equal(agWithStub.status, 0);
  assert.equal(agWithStub.stdout, 'rtk:hook:antigravity\n');

  // Present rtk stub exiting 1 -> fails open (Claude & Codex exit 0 empty; Cursor/Copilot/Antigravity emit allow/empty JSON)
  await writeStubExec(bin, 'rtk', 'exit 1');
  for (const [name, cmd, expectedStdout] of [
    ['claude', claudeCmd, ''],
    ['codex', codexCmd, ''],
    ['cursor', cursorCmd, '{"continue":true,"permission":"allow"}\n'],
    ['copilot', copilotCmd, '{}\n'],
    ['antigravity', agCmd, '{"decision":"allow"}\n'],
  ]) {
    const res = spawnSync('sh', ['-c', cmd], {
      encoding: 'utf8',
      env: { PATH: `${bin}:/usr/bin:/bin` },
    });
    assert.equal(res.status, 0, `${name} failing rtk should fail open: ${res.stderr}`);
    assert.equal(res.stdout, expectedStdout, `${name} stdout mismatch when rtk exits 1`);
  }
});

test('aw-skills hooks --rtk CLI handles missing rtk, user rtk preservation, status, install, and uninstall', async (t) => {
  const { home, bin } = await makeSandbox(t);
  const claudeSettings = join(home, '.claude', 'settings.json');
  const codexHooks = join(home, '.codex', 'hooks.json');
  const agHooks = join(home, '.gemini', 'config', 'hooks.json');
  const agPluginHooks = join(home, '.gemini', 'config', 'plugins', 'rtk', 'hooks.json');

  // Cannot combine --health and --rtk
  const conflict = runAwSkills(['hooks', 'status', '--user', '--health', '--rtk', '--target', 'claude']);
  assert.notEqual(conflict.status, 0);

  // Absent rtk on PATH -> no-op without writing anything
  const noRtkEnv = { HOME: home, AW_HOME: home, PATH: '/usr/bin:/bin' };
  const skippedInstall = runAwSkills(['hooks', 'install', '--user', '--rtk', '--target', 'claude', '--settings', claudeSettings], noRtkEnv);
  assert.equal(skippedInstall.status, 0, skippedInstall.stderr);
  assert.match(skippedInstall.stdout, /No change: .* \(rtk not on PATH\)/);
  await assert.rejects(readFile(claudeSettings, 'utf8'), { code: 'ENOENT' });

  // Stub rtk on PATH
  await writeStubExec(bin, 'rtk', 'exit 0');
  const rtkEnv = { HOME: home, AW_HOME: home, PATH: `${bin}:/usr/bin:/bin` };

  // User plugin in Antigravity -> preserved, nothing written to hooks.json or aw-added-settings.json
  await mkdir(join(home, '.gemini', 'config', 'plugins', 'rtk'), { recursive: true });
  await writeFile(agPluginHooks, JSON.stringify({
    hooks: { PreToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: 'rtk hook antigravity' }] }] },
  }));
  const preservedAg = runAwSkills(['hooks', 'install', '--user', '--rtk', '--target', 'antigravity', '--settings', agHooks], rtkEnv);
  assert.equal(preservedAg.status, 0, preservedAg.stderr);
  assert.match(preservedAg.stdout, /No change: .* \(user rtk hook preserved\)/);
  await assert.rejects(readFile(agHooks, 'utf8'), { code: 'ENOENT' });
  await assert.rejects(readFile(join(home, '.gemini', 'config', 'aw-added-settings.json'), 'utf8'), { code: 'ENOENT' });

  const agStatus = runAwSkills(['hooks', 'status', '--user', '--rtk', '--target', 'antigravity', '--settings', agHooks, '--json'], rtkEnv);
  assert.equal(agStatus.status, 0);
  assert.deepEqual(JSON.parse(agStatus.stdout), {
    path: agHooks,
    target: 'antigravity',
    rtk: true,
    rtkOnPath: true,
    installed: false,
    userRtkPresent: true,
  });

  // Fresh install & uninstall on Codex
  const codexInstall = runAwSkills(['hooks', 'install', '--user', '--rtk', '--target', 'codex', '--settings', codexHooks], rtkEnv);
  assert.equal(codexInstall.status, 0, codexInstall.stderr);
  const codexDoc = JSON.parse(await readFile(codexHooks, 'utf8'));
  assert.equal(rtkHookInstalled(codexDoc, 'codex'), true);
  const codexAdded = JSON.parse(await readFile(join(home, '.codex', 'aw-added-settings.json'), 'utf8'));
  assert.equal(codexAdded.hooks[RTK_ADDED_HOOK_KEY].marker, RTK_MARKER);

  const codexStatus = runAwSkills(['hooks', 'status', '--user', '--rtk', '--target', 'codex', '--settings', codexHooks, '--json'], rtkEnv);
  assert.equal(codexStatus.status, 0);
  assert.deepEqual(JSON.parse(codexStatus.stdout), {
    path: codexHooks,
    target: 'codex',
    rtk: true,
    rtkOnPath: true,
    installed: true,
    userRtkPresent: false,
  });

  const codexUninstall = runAwSkills(['hooks', 'uninstall', '--user', '--rtk', '--target', 'codex', '--settings', codexHooks], rtkEnv);
  assert.equal(codexUninstall.status, 0, codexUninstall.stderr);
  assert.deepEqual(JSON.parse(await readFile(codexHooks, 'utf8')), {});
  await assert.rejects(readFile(join(home, '.codex', 'aw-added-settings.json'), 'utf8'), { code: 'ENOENT' });

  // Fresh install & uninstall on Cursor (using default ~/.cursor/hooks.json)
  const cursorHooks = join(home, '.cursor', 'hooks.json');
  const cursorInstall = runAwSkills(['hooks', 'install', '--user', '--rtk', '--target', 'cursor'], rtkEnv);
  assert.equal(cursorInstall.status, 0, cursorInstall.stderr);
  const cursorDoc = JSON.parse(await readFile(cursorHooks, 'utf8'));
  assert.equal(cursorDoc.version, 1);
  assert.equal(rtkHookInstalled(cursorDoc, 'cursor'), true);
  assert.equal(cursorDoc.hooks.preToolUse[0].matcher, 'Shell');
  const cursorAdded = JSON.parse(await readFile(join(home, '.cursor', 'aw-added-settings.json'), 'utf8'));
  assert.equal(cursorAdded.hooks[RTK_ADDED_HOOK_KEY].event, 'preToolUse');
  assert.equal(cursorAdded.hooks[RTK_ADDED_HOOK_KEY].marker, RTK_MARKER);

  const cursorStatus = runAwSkills(['hooks', 'status', '--user', '--rtk', '--target', 'cursor', '--json'], rtkEnv);
  assert.equal(cursorStatus.status, 0);
  assert.deepEqual(JSON.parse(cursorStatus.stdout), {
    path: cursorHooks,
    target: 'cursor',
    rtk: true,
    rtkOnPath: true,
    installed: true,
    userRtkPresent: false,
  });

  const cursorUninstall = runAwSkills(['hooks', 'uninstall', '--user', '--rtk', '--target', 'cursor'], rtkEnv);
  assert.equal(cursorUninstall.status, 0, cursorUninstall.stderr);
  assert.deepEqual(JSON.parse(await readFile(cursorHooks, 'utf8')), { version: 1 });
  await assert.rejects(readFile(join(home, '.cursor', 'aw-added-settings.json'), 'utf8'), { code: 'ENOENT' });

  // Fresh install & uninstall on Copilot (using default ~/.copilot/hooks/aw-hooks.json)
  const copilotHooks = join(home, '.copilot', 'hooks', 'aw-hooks.json');
  const copilotInstall = runAwSkills(['hooks', 'install', '--user', '--rtk', '--target', 'copilot'], rtkEnv);
  assert.equal(copilotInstall.status, 0, copilotInstall.stderr);
  const copilotDoc = JSON.parse(await readFile(copilotHooks, 'utf8'));
  assert.equal(copilotDoc.version, 1);
  assert.equal(rtkHookInstalled(copilotDoc, 'copilot'), true);
  assert.deepEqual(copilotDoc.hooks.preToolUse, [copilotRtkEntry()]);
  const copilotAdded = JSON.parse(await readFile(join(home, '.copilot', 'hooks', 'aw-added-settings.json'), 'utf8'));
  assert.equal(copilotAdded.hooks[RTK_ADDED_HOOK_KEY].event, 'preToolUse');
  assert.equal(copilotAdded.hooks[RTK_ADDED_HOOK_KEY].marker, RTK_MARKER);
  assert.equal(copilotAdded.hooks[RTK_ADDED_HOOK_KEY].command, copilotRtkEntry().bash);

  const copilotStatus = runAwSkills(['hooks', 'status', '--user', '--rtk', '--target', 'copilot', '--json'], rtkEnv);
  assert.equal(copilotStatus.status, 0);
  assert.deepEqual(JSON.parse(copilotStatus.stdout), {
    path: copilotHooks,
    target: 'copilot',
    rtk: true,
    rtkOnPath: true,
    installed: true,
    userRtkPresent: false,
  });

  const copilotUninstall = runAwSkills(['hooks', 'uninstall', '--user', '--rtk', '--target', 'copilot'], rtkEnv);
  assert.equal(copilotUninstall.status, 0, copilotUninstall.stderr);
  assert.deepEqual(JSON.parse(await readFile(copilotHooks, 'utf8')), { version: 1 });
  await assert.rejects(readFile(join(home, '.copilot', 'hooks', 'aw-added-settings.json'), 'utf8'), { code: 'ENOENT' });
});

test('runHookHealth reports healthy when aw-rtk is installed across claude, codex, cursor, copilot, and antigravity with rtk on PATH', async (t) => {
  const { home, bin, project } = await makeSandbox(t);
  await writeStubExec(bin, 'rtk', 'exit 0');
  const env = { ...process.env, HOME: home, AW_HOME: home, PATH: `${bin}:/usr/bin:/bin` };

  for (const [target, settingsPath] of [
    ['claude', join(home, '.claude', 'settings.json')],
    ['codex', join(home, '.codex', 'hooks.json')],
    ['cursor', join(home, '.cursor', 'hooks.json')],
    ['copilot', join(home, '.copilot', 'hooks', 'aw-hooks.json')],
    ['antigravity', join(home, '.gemini', 'config', 'hooks.json')],
  ]) {
    const res = runAwSkills(['hooks', 'install', '--user', '--rtk', '--target', target, '--settings', settingsPath], env);
    assert.equal(res.status, 0, res.stderr);
  }

  const healthyReport = await runHookHealth({ home, projectDir: project, env });
  assert.equal(healthyReport.healthy, true, `expected healthy report, got: ${JSON.stringify(healthyReport.issues)}`);

  // If rtk disappears from PATH, doctor flags missing_interpreter as AW-owned
  const unhealthyReport = await runHookHealth({
    home,
    projectDir: project,
    env: { ...process.env, HOME: home, AW_HOME: home, PATH: '/usr/bin:/bin' },
  });
  assert.equal(unhealthyReport.healthy, false);
  const rtkIssues = unhealthyReport.issues.filter((i) => i.code === 'missing_interpreter' && i.details?.interpreter === 'rtk');
  assert.equal(rtkIssues.length, 5);
  assert.equal(rtkIssues.every((i) => i.awOwned === true), true);

  // applySafeFixes must leave aw-rtk entries untouched (in skipped, never rewritten to node)
  const beforeClaude = await readFile(join(home, '.claude', 'settings.json'), 'utf8');
  const beforeCodex = await readFile(join(home, '.codex', 'hooks.json'), 'utf8');
  const beforeCursor = await readFile(join(home, '.cursor', 'hooks.json'), 'utf8');
  const beforeCopilot = await readFile(join(home, '.copilot', 'hooks', 'aw-hooks.json'), 'utf8');
  const beforeAg = await readFile(join(home, '.gemini', 'config', 'hooks.json'), 'utf8');

  const fixResult = await applySafeFixes(unhealthyReport, {
    env: { ...process.env, HOME: home, AW_HOME: home, PATH: '/usr/bin:/bin' },
  });
  assert.equal(fixResult.fixed.length, 0);
  assert.equal(fixResult.skipped.length, 5);
  assert.equal(await readFile(join(home, '.claude', 'settings.json'), 'utf8'), beforeClaude);
  assert.equal(await readFile(join(home, '.codex', 'hooks.json'), 'utf8'), beforeCodex);
  assert.equal(await readFile(join(home, '.cursor', 'hooks.json'), 'utf8'), beforeCursor);
  assert.equal(await readFile(join(home, '.copilot', 'hooks', 'aw-hooks.json'), 'utf8'), beforeCopilot);
  assert.equal(await readFile(join(home, '.gemini', 'config', 'hooks.json'), 'utf8'), beforeAg);
});

test('OpenCode RTK wiring (rtk.json), external RTK preservation, aw-skills CLI, and hook-health checks', async (t) => {
  const { home, bin, project } = await makeSandbox(t);
  const ocDir = join(home, '.config', 'opencode');
  const pluginDir = join(ocDir, 'plugins', 'aw-memory');
  const rtkJsonPath = opencodeRtkConfigPath(pluginDir);
  assert.equal(rtkJsonPath, join(pluginDir, 'rtk.json'));

  // Missing rtk on PATH -> no-op
  const noRtkEnv = { HOME: home, AW_HOME: home, PATH: '/usr/bin:/bin' };
  const skipped = runAwSkills(['hooks', 'install', '--user', '--rtk', '--target', 'opencode'], noRtkEnv);
  assert.equal(skipped.status, 0, skipped.stderr);
  assert.match(skipped.stdout, /No change: .* \(rtk not on PATH\)/);
  await assert.rejects(readFile(rtkJsonPath, 'utf8'), { code: 'ENOENT' });

  // Stub rtk on PATH
  await writeStubExec(bin, 'rtk', 'exit 0');
  const rtkEnv = { HOME: home, AW_HOME: home, PATH: `${bin}:/usr/bin:/bin` };

  // External sibling *rtk* plugin in plugins/ -> preserved
  await mkdir(join(ocDir, 'plugins', 'rtk-plugin'), { recursive: true });
  assert.equal(await hasExternalOpencodeRtk({ opencodeDir: ocDir, pluginDir }), true);
  const preservedSibling = runAwSkills(['hooks', 'install', '--user', '--rtk', '--target', 'opencode'], rtkEnv);
  assert.equal(preservedSibling.status, 0, preservedSibling.stderr);
  assert.match(preservedSibling.stdout, /No change: .* \(user rtk hook preserved\)/);
  await assert.rejects(readFile(rtkJsonPath, 'utf8'), { code: 'ENOENT' });

  const statusExt = runAwSkills(['hooks', 'status', '--user', '--rtk', '--target', 'opencode', '--json'], rtkEnv);
  assert.equal(statusExt.status, 0);
  assert.deepEqual(JSON.parse(statusExt.stdout), {
    path: rtkJsonPath,
    target: 'opencode',
    rtk: true,
    rtkOnPath: true,
    installed: false,
    userRtkPresent: true,
  });

  await rm(join(ocDir, 'plugins', 'rtk-plugin'), { recursive: true, force: true });

  // External rtk entry in opencode.jsonc plugins array -> preserved
  await writeFile(join(ocDir, 'opencode.jsonc'), '{\n  // user config\n  "plugins": ["@custom/opencode-rtk"],\n}\n', 'utf8');
  assert.equal(await hasExternalOpencodeRtk({ opencodeDir: ocDir, pluginDir }), true);
  const preservedJsonc = await applyOpencodeRtk({ action: 'install', pluginDir, opencodeDir: ocDir });
  assert.equal(preservedJsonc.skippedReason, 'user-rtk-present');
  await rm(join(ocDir, 'opencode.jsonc'), { force: true });

  // Fresh install, byte-stable re-run, status, hook-health, and uninstall
  const installed = runAwSkills(['hooks', 'install', '--user', '--rtk', '--target', 'opencode'], rtkEnv);
  assert.equal(installed.status, 0, installed.stderr);
  const cfg = JSON.parse(await readFile(rtkJsonPath, 'utf8'));
  assert.deepEqual(cfg, { enabled: true, marker: RTK_MARKER });
  assert.equal(rtkHookInstalled(cfg, 'opencode'), true);

  const trackDoc = JSON.parse(await readFile(join(ocDir, 'aw-added-settings.json'), 'utf8'));
  assert.equal(trackDoc.hooks[RTK_ADDED_HOOK_KEY].marker, RTK_MARKER);

  const reInstall = runAwSkills(['hooks', 'install', '--user', '--rtk', '--target', 'opencode'], rtkEnv);
  assert.equal(reInstall.status, 0, reInstall.stderr);
  assert.match(reInstall.stdout, /^No change:/);

  const statusOk = runAwSkills(['hooks', 'status', '--user', '--rtk', '--target', 'opencode', '--json'], rtkEnv);
  assert.equal(statusOk.status, 0);
  assert.deepEqual(JSON.parse(statusOk.stdout), {
    path: rtkJsonPath,
    target: 'opencode',
    rtk: true,
    rtkOnPath: true,
    installed: true,
    userRtkPresent: false,
  });

  // runHookHealth healthy with rtk on PATH, missing_interpreter when rtk removed
  const healthy = await runHookHealth({ home, projectDir: project, env: rtkEnv });
  assert.equal(healthy.healthy, true, JSON.stringify(healthy.issues));
  const missingRtk = await runHookHealth({ home, projectDir: project, env: noRtkEnv });
  assert.equal(missingRtk.healthy, false);
  const rtkIssue = missingRtk.issues.find((i) => i.app === 'opencode' && i.code === 'missing_interpreter' && i.details?.interpreter === 'rtk');
  assert.ok(rtkIssue);
  assert.equal(rtkIssue.awOwned, true);

  const uninstalled = runAwSkills(['hooks', 'uninstall', '--user', '--rtk', '--target', 'opencode'], rtkEnv);
  assert.equal(uninstalled.status, 0, uninstalled.stderr);
  await assert.rejects(readFile(rtkJsonPath, 'utf8'), { code: 'ENOENT' });
  await assert.rejects(lstat(pluginDir), { code: 'ENOENT' });
  await assert.rejects(readFile(join(ocDir, 'aw-added-settings.json'), 'utf8'), { code: 'ENOENT' });

  // External rtk entry in JSONC opencode.json -> detected via stripJsonc
  await writeFile(join(ocDir, 'opencode.json'), '{\n  // JSONC in opencode.json\n  "plugin": ["@custom/opencode-rtk"],\n}\n', 'utf8');
  assert.equal(await hasExternalOpencodeRtk({ opencodeDir: ocDir, pluginDir }), true);
  await rm(join(ocDir, 'opencode.json'), { force: true });

  // User-authored rtk.json (no AW_RTK_HOOK marker) is preserved on both install and uninstall
  await mkdir(pluginDir, { recursive: true });
  const userRtkBytes = '{\n  "enabled": true,\n  "custom": "keep"\n}\n';
  await writeFile(rtkJsonPath, userRtkBytes, 'utf8');
  assert.equal(hasExternalRtkHook(JSON.parse(userRtkBytes), 'opencode'), true);

  const preserveOnInstall = runAwSkills(['hooks', 'install', '--user', '--rtk', '--target', 'opencode'], rtkEnv);
  assert.equal(preserveOnInstall.status, 0, preserveOnInstall.stderr);
  assert.match(preserveOnInstall.stdout, /No change: .* \(user rtk hook preserved\)/);
  assert.equal(await readFile(rtkJsonPath, 'utf8'), userRtkBytes);

  const statusUserRtk = runAwSkills(['hooks', 'status', '--user', '--rtk', '--target', 'opencode', '--json'], rtkEnv);
  assert.equal(statusUserRtk.status, 0);
  assert.deepEqual(JSON.parse(statusUserRtk.stdout), {
    path: rtkJsonPath,
    target: 'opencode',
    rtk: true,
    rtkOnPath: true,
    installed: false,
    userRtkPresent: true,
  });

  const preserveOnUninstall = runAwSkills(['hooks', 'uninstall', '--user', '--rtk', '--target', 'opencode'], rtkEnv);
  assert.equal(preserveOnUninstall.status, 0, preserveOnUninstall.stderr);
  assert.match(preserveOnUninstall.stdout, /^No change:/);
  assert.equal(await readFile(rtkJsonPath, 'utf8'), userRtkBytes);
});
