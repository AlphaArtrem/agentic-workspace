import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  ANTIGRAVITY_MATCHER,
  CLAUDE_MATCHER,
  CODEX_MATCHER,
  VM_GUARD_HOOK_PATH,
  VM_GUARD_MARKER,
  installVmGuard,
  uninstallVmGuard,
  vmGuardCommand,
  vmGuardStatus,
} from './lib/vm-guard-install.mjs';
import { machineHasTorVm } from './lib/vm-guard-host.mjs';
import {
  NUDGE_MARKER, mergeCodexNudgeHook, mergeCopilotNudgeHook, mergeCursorNudgeHook,
} from './lib/skill-nudge-install.mjs';

const CLI = fileURLToPath(new URL('./lib/vm-guard-install.mjs', import.meta.url));
const NOW = new Date('2026-12-15T10:20:30.000Z');
const LEGACY_CLAUDE_PRE = { type: 'command', command: '/h/.claude/hooks/claude-vm-block.sh', timeout: 5, onFailure: 'block' };
const LEGACY_CLAUDE_NOTICE = { type: 'command', command: '/h/.claude/hooks/claude-vm-block.sh notice', timeout: 5 };
const LEGACY_CODEX_PRE = { type: 'command', command: '/bin/bash "$HOME/.codex/hooks/codex-vm-block.sh" # CODEX_VM_BLOCK', timeout: 5 };
const LEGACY_CODEX_NOTICE = { type: 'command', command: '/bin/bash "$HOME/.codex/hooks/codex-vm-block.sh" notice # CODEX_VM_BLOCK', timeout: 5 };
const OTHER_HOOK = { type: 'command', command: 'echo unrelated', timeout: 3 };

function sandbox(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-vmg-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
}
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof text === 'string' ? text : `${JSON.stringify(text, null, 2)}\n`);
};
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

function legacyHome(t) {
  const home = sandbox(t);
  write(path.join(home, '.claude', 'hooks', 'claude-vm-block.sh'), '#!/bin/sh\nexit 2\n');
  write(path.join(home, '.codex', 'hooks', 'codex-vm-block.sh'), '#!/bin/sh\nexit 2\n');
  write(path.join(home, '.claude', 'settings.json'), {
    theme: 'dark',
    hooks: {
      SessionStart: [{ hooks: [LEGACY_CLAUDE_NOTICE] }, { hooks: [OTHER_HOOK] }],
      PreToolUse: [{ matcher: CLAUDE_MATCHER, hooks: [LEGACY_CLAUDE_PRE] }, { matcher: 'Bash', hooks: [OTHER_HOOK] }],
    },
  });
  write(path.join(home, '.codex', 'hooks.json'), {
    hooks: {
      SessionStart: [{ matcher: 'startup|resume|clear|compact|fork', hooks: [LEGACY_CODEX_NOTICE] }],
      PreToolUse: [{ matcher: CODEX_MATCHER, hooks: [LEGACY_CODEX_PRE] }, { matcher: 'Bash', hooks: [OTHER_HOOK] }],
    },
  });
  return home;
}

// env is always explicit so a developer's CODEX_HOME/XDG_CONFIG_HOME can never leave the sandbox.
const opts = (home, extra = {}) => ({ home, now: NOW, platform: 'darwin', env: {}, hasVm: true, ...extra });
const allCommands = (doc) => Object.values(doc.hooks ?? {}).flat().flatMap((g) => g.hooks ?? [g]).map((h) => h.command);

test('install migrates legacy Claude and Codex guards with a full backup', (t) => {
  const home = legacyHome(t);
  const originalSettings = fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8');
  const originalHooks = fs.readFileSync(path.join(home, '.codex', 'hooks.json'), 'utf8');
  const result = installVmGuard(opts(home));

  const dir = result.backupDir;
  assert.equal(dir, path.join(home, '.cache', 'aw-vm-guard-backups', '2026-12-15T10-20-30-000Z'));
  assert.deepEqual(fs.readdirSync(dir).sort(), ['claude-settings.json', 'claude-vm-block.sh', 'codex-hooks.json', 'codex-vm-block.sh', 'manifest.json']);
  assert.equal(fs.readFileSync(path.join(dir, 'claude-settings.json'), 'utf8'), originalSettings);
  assert.equal(fs.readFileSync(path.join(dir, 'codex-hooks.json'), 'utf8'), originalHooks);
  const manifest = readJson(path.join(dir, 'manifest.json'));
  assert.equal(manifest.removed.claude.length, 2);
  assert.equal(manifest.removed.codex.length, 2);

  const claude = readJson(path.join(home, '.claude', 'settings.json'));
  assert.equal(claude.theme, 'dark');
  const claudePre = claude.hooks.PreToolUse.find((g) => g.hooks.some((h) => h.command.includes(VM_GUARD_MARKER)));
  assert.equal(claudePre.matcher, CLAUDE_MATCHER);
  assert.equal(claudePre.hooks[0].timeout, 5);
  assert.equal(claudePre.hooks[0].onFailure, 'block');
  assert.ok(claude.hooks.SessionStart.some((g) => g.hooks.some((h) => /--harness claude notice/.test(h.command))));
  assert.ok(!allCommands(claude).some((c) => c.includes('claude-vm-block.sh')));
  assert.ok(allCommands(claude).includes('echo unrelated'));
  assert.equal(claude.hooks.PreToolUse.filter((g) => g.matcher === 'Bash').length, 1);

  const codex = readJson(path.join(home, '.codex', 'hooks.json'));
  const codexPre = codex.hooks.PreToolUse.find((g) => g.hooks.some((h) => h.command.includes(VM_GUARD_MARKER)));
  assert.equal(codexPre.matcher, CODEX_MATCHER);
  assert.match(codexPre.hooks[0].commandWindows, /^if \(-not \(\(Test-Path/);
  assert.ok(!codexPre.hooks[0].commandWindows.includes('cmd.exe'));
  const codexNotice = codex.hooks.SessionStart.find((g) => g.hooks.some((h) => /--harness codex notice/.test(h.command)));
  assert.equal(codexNotice.matcher, 'startup|resume|clear|compact|fork');
  assert.ok(!allCommands(codex).some((c) => c.includes('CODEX_VM_BLOCK')));
  assert.ok(allCommands(codex).includes('echo unrelated'));

  assert.ok(fs.existsSync(path.join(home, '.claude', 'hooks', 'claude-vm-block.sh')), 'legacy scripts stay in place');
  assert.ok(fs.existsSync(path.join(home, '.codex', 'hooks', 'codex-vm-block.sh')));
  const added = readJson(path.join(home, '.claude', 'aw-added-settings.json'));
  assert.equal(added.hooks['aw-vm-guard'].marker, VM_GUARD_MARKER);
});

test('second install is byte-identical and makes no new backup', (t) => {
  const home = legacyHome(t);
  installVmGuard(opts(home));
  const files = ['.claude/settings.json', '.codex/hooks.json', '.claude/aw-added-settings.json'].map((f) => path.join(home, f));
  const before = files.map((f) => fs.readFileSync(f, 'utf8'));
  const again = installVmGuard(opts(home, { now: new Date('2026-12-16T00:00:00Z') }));
  assert.deepEqual(files.map((f) => fs.readFileSync(f, 'utf8')), before);
  assert.equal(again.backupDir, null);
  assert.equal(again.apps.claude.status, 'unchanged');
  assert.equal(again.apps.codex.status, 'unchanged');
  assert.equal(fs.readdirSync(path.join(home, '.cache', 'aw-vm-guard-backups')).length, 1);
});

test('uninstall removes AW entries and restores the legacy guards', (t) => {
  const home = legacyHome(t);
  installVmGuard(opts(home));
  const result = uninstallVmGuard(opts(home));
  assert.deepEqual(result.warnings, []);
  const claude = readJson(path.join(home, '.claude', 'settings.json'));
  const codex = readJson(path.join(home, '.codex', 'hooks.json'));
  assert.ok(!allCommands(claude).some((c) => c.includes(VM_GUARD_MARKER)));
  assert.ok(!allCommands(codex).some((c) => c.includes(VM_GUARD_MARKER)));
  assert.ok(allCommands(claude).includes(LEGACY_CLAUDE_PRE.command));
  assert.ok(allCommands(claude).includes(LEGACY_CLAUDE_NOTICE.command));
  assert.ok(allCommands(codex).includes(LEGACY_CODEX_PRE.command));
  assert.ok(allCommands(codex).includes(LEGACY_CODEX_NOTICE.command));
  assert.ok(allCommands(claude).includes('echo unrelated'));
  const pre = claude.hooks.PreToolUse.find((g) => g.hooks.some((h) => h.command === LEGACY_CLAUDE_PRE.command));
  assert.equal(pre.matcher, CLAUDE_MATCHER);
  assert.equal(pre.hooks[0].onFailure, 'block');
});

test('uninstall without a legacy backup warns that no tor-vm guard remains', (t) => {
  const home = sandbox(t);
  fs.mkdirSync(path.join(home, '.claude'));
  installVmGuard(opts(home));
  const result = uninstallVmGuard(opts(home));
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /no tor-vm guard/);
  assert.ok(!allCommands(readJson(path.join(home, '.claude', 'settings.json'))).some((c) => c.includes(VM_GUARD_MARKER)));
});

const WIN_SCRIPT = 'C:\\Program Files\\aw\\scripts\\aw-vm-guard-hook.mjs';
const WIN_NODE = 'C:\\Program Files\\nodejs\\node.exe';
const winCmd = (harness, extra = {}) => vmGuardCommand(harness, WIN_SCRIPT, { platform: 'win32', runtime: WIN_NODE, ...extra });
const REASON = 'aw-vm-guard: the guard could not run; blocked to be safe';

test('win32 commands: cmd.exe form for Cursor and Antigravity (exact shape, paths with spaces)', () => {
  const run = (h, n = '') => `"${WIN_NODE}" "${WIN_SCRIPT}" --harness ${h}${n}`;
  const deny = (json) => `echo ${REASON} 1>&2 & ${json ? `echo ${json} & ` : ''}exit /b 2`;
  const wrap = (h, json) => `if exist "${WIN_NODE}" (if exist "${WIN_SCRIPT}" (${run(h)}) else (${deny(json)})) else (${deny(json)}) & rem ${VM_GUARD_MARKER}`;
  assert.equal(winCmd('cursor'), wrap('cursor', JSON.stringify({ permission: 'deny', user_message: REASON, agent_message: REASON })));
  assert.equal(winCmd('antigravity'), wrap('antigravity', JSON.stringify({ decision: 'deny', reason: REASON })));
  assert.equal(winCmd('cursor', { notice: true }), `if exist "${WIN_NODE}" (if exist "${WIN_SCRIPT}" (${run('cursor', ' notice')})) & rem ${VM_GUARD_MARKER}`);
  for (const h of ['cursor', 'antigravity']) assert.ok(!/powershell|cmd(\.exe)?\s*\/c|\$LASTEXITCODE/i.test(winCmd(h)), h);
});

test('win32 Claude uses the POSIX sh wrapper (Git Bash) with forward-slash paths and the marker', () => {
  const cmd = winCmd('claude');
  assert.ok(cmd.startsWith("f='C:/Program Files/aw/scripts/aw-vm-guard-hook.mjs'; n='C:/Program Files/nodejs/node.exe'; [ -x \"$n\" ] || n=$(command -v node 2>/dev/null)"));
  assert.ok(cmd.includes('[ -f "$f" ] || blk'));
  assert.ok(cmd.includes('"$n" "$f" --harness claude; rc=$?'));
  assert.ok(cmd.endsWith(`exit "$rc" # ${VM_GUARD_MARKER}`));
  assert.ok(!cmd.includes('\\') && !/if exist|powershell/i.test(cmd));
  assert.ok(winCmd('claude', { notice: true }).includes('--harness claude notice'));
});

test('win32 commands: PowerShell form for Codex and Copilot forwards stdin and blocks on failure', () => {
  for (const h of ['codex', 'copilot']) {
    const cmd = winCmd(h);
    assert.ok(cmd.startsWith("if (-not ((Test-Path -LiteralPath 'C:\\Program Files\\aw\\scripts\\aw-vm-guard-hook.mjs' -PathType Leaf) -and (Test-Path"), h);
    assert.ok(cmd.includes(`$input | & '${WIN_NODE}' '${WIN_SCRIPT}' --harness ${h};`), h);
    assert.ok(cmd.includes('$LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 2'), h);
    assert.ok(cmd.includes('exit 2'));
    assert.ok(cmd.endsWith(`# ${VM_GUARD_MARKER}`));
  }
  assert.ok(winCmd('copilot').includes('permissionDecision'));
});

test('install on win32 stores the sh form in Claude, the cmd form in Cursor, PowerShell in Codex commandWindows and Copilot', (t) => {
  const home = sandbox(t);
  for (const d of ['.claude', '.codex', '.cursor', '.copilot']) fs.mkdirSync(path.join(home, d));
  installVmGuard(opts(home, { platform: 'win32', runtime: WIN_NODE, hookPath: WIN_SCRIPT }));
  const claude = readJson(path.join(home, '.claude', 'settings.json'));
  assert.equal(claude.hooks.PreToolUse[0].hooks[0].command, winCmd('claude'));
  assert.equal(readJson(path.join(home, '.cursor', 'hooks.json')).hooks.preToolUse[0].command, winCmd('cursor'));
  assert.equal(readJson(path.join(home, '.codex', 'hooks.json')).hooks.PreToolUse[0].hooks[0].commandWindows, winCmd('codex'));
  assert.equal(readJson(path.join(home, '.copilot', 'hooks', 'aw-hooks.json')).hooks.preToolUse[0].powershell, winCmd('copilot'));
});

const runSh = (cmd, env, input = '') => spawnSync('/bin/sh', ['-c', cmd], {
  input, encoding: 'utf8', timeout: 10_000, killSignal: 'SIGKILL', env,
});

function stubHook(t, body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-vmg-stub-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'hook.mjs');
  fs.writeFileSync(file, body);
  return file;
}

test('POSIX command fails closed (exit 2) when the script is missing, node is absent, or the hook crashes', (t) => {
  const base = { PATH: process.env.PATH };
  for (const harness of ['claude', 'cursor']) {
    const cmd = vmGuardCommand(harness, VM_GUARD_HOOK_PATH, { platform: 'darwin' });
    const expectBlocked = (run, label) => {
      assert.equal(run.status, 2, `${harness}: ${label}`);
      assert.match(run.stderr, /the guard could not run; blocked to be safe/);
      if (harness === 'cursor') assert.equal(JSON.parse(run.stdout.trim()).permission, 'deny', label);
    };
    // 1. missing script
    const missing = runSh(vmGuardCommand(harness, '/nonexistent/aw-vm-guard-hook.mjs', { platform: 'darwin' }), base);
    expectBlocked(missing, 'missing script');
    assert.match(missing.stderr, /aw-vm-guard missing: \/nonexistent\/aw-vm-guard-hook\.mjs/);
    // 2. no node on PATH and a bogus baked runtime
    const noNode = vmGuardCommand(harness, VM_GUARD_HOOK_PATH, { platform: 'darwin', runtime: '/nonexistent/node' });
    expectBlocked(runSh(noNode, { PATH: '/nonexistent-bin' }), 'no node');
    // 3. hook that exits 1
    const crash = stubHook(t, 'process.exit(1);\n');
    expectBlocked(runSh(vmGuardCommand(harness, crash, { platform: 'darwin' }), base), 'hook exit 1');
  }
});

test('POSIX command passes exit 0 and 2 through, keeps stdin flowing, and prefers the baked runtime', (t) => {
  const cmd = vmGuardCommand('claude', VM_GUARD_HOOK_PATH, { platform: 'darwin' });
  const ok = stubHook(t, 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{process.stdout.write("got:"+d);process.exit(0)});\n');
  const allow = runSh(vmGuardCommand('claude', ok, { platform: 'darwin' }), { PATH: process.env.PATH }, 'payload');
  assert.equal(allow.status, 0);
  assert.equal(allow.stdout, 'got:payload');
  const deny = stubHook(t, 'process.exit(2);\n');
  assert.equal(runSh(vmGuardCommand('claude', deny, { platform: 'darwin' }), { PATH: process.env.PATH }).status, 2);
  // PATH without node still works through the baked runtime.
  const baked = vmGuardCommand('claude', ok, { platform: 'darwin', runtime: process.execPath });
  assert.equal(runSh(baked, { PATH: '/nonexistent-bin' }, 'x').status, 0);
  // A path with a space and a single quote is quoted safely, and an env var cannot redirect the guard.
  const odd = path.join(path.dirname(ok), "it's a dir");
  fs.mkdirSync(odd);
  fs.copyFileSync(ok, path.join(odd, 'hook.mjs'));
  assert.equal(runSh(vmGuardCommand('claude', path.join(odd, 'hook.mjs'), { platform: 'darwin' }), { PATH: process.env.PATH }, 'q').stdout, 'got:q');
  assert.equal(runSh(vmGuardCommand('claude', deny, { platform: 'darwin' }), { PATH: process.env.PATH, AW_VM_GUARD: ok }).status, 2);
  // The static notice fails open.
  const notice = vmGuardCommand('claude', '/nonexistent/x.mjs', { platform: 'darwin', notice: true });
  assert.equal(runSh(notice, { PATH: process.env.PATH }).status, 0);
});

test('Antigravity matcher covers the file and command tools', () => {
  for (const tool of ['list_dir', 'view_file_outline', 'view_code_item', 'send_command_input', 'run_command', 'view_file']) {
    assert.ok(ANTIGRAVITY_MATCHER.split('|').includes(tool), tool);
  }
});

test('app paths honour CODEX_HOME, GEMINI_CONFIG_DIR, OPENCODE_CONFIG_DIR and XDG_CONFIG_HOME', (t) => {
  const home = sandbox(t);
  const codexHome = path.join(home, 'cx');
  const gemini = path.join(home, 'gm');
  const oc = path.join(home, 'oc');
  for (const d of [codexHome, gemini, oc]) fs.mkdirSync(d, { recursive: true });
  const r = installVmGuard(opts(home, { env: { CODEX_HOME: codexHome, GEMINI_CONFIG_DIR: gemini, OPENCODE_CONFIG_DIR: oc } }));
  assert.equal(r.apps.codex.path, path.join(codexHome, 'hooks.json'));
  assert.equal(r.apps.antigravity.path, path.join(gemini, 'hooks.json'));
  assert.equal(r.apps.opencode.path, path.join(oc, 'plugins', 'aw-vm-guard', 'index.mjs'));
  assert.equal(r.apps.opencode.status, 'installed');
  const xdg = path.join(home, 'xdg');
  fs.mkdirSync(path.join(xdg, 'opencode'), { recursive: true });
  const x = vmGuardStatus(opts(home, { env: { HOME: home, XDG_CONFIG_HOME: xdg } }));
  assert.equal(x.opencode.path, path.join(xdg, 'opencode', 'plugins', 'aw-vm-guard', 'index.mjs'));
});

test('install reports when no app is present', (t) => {
  const result = installVmGuard(opts(sandbox(t)));
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /not installed anywhere/);
});

test('installed POSIX command denies a protected call through the real hook', () => {
  const cmd = vmGuardCommand('claude', VM_GUARD_HOOK_PATH, { platform: 'darwin' });
  const run = spawnSync('/bin/sh', ['-c', cmd], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'utmctl list' }, cwd: os.tmpdir() }),
    encoding: 'utf8', timeout: 10_000, killSignal: 'SIGKILL',
  });
  assert.equal(run.status, 2);
});

test('every app file parses and carries the marker', (t) => {
  const home = sandbox(t);
  for (const dir of ['.claude', '.codex', '.gemini', '.cursor', '.copilot', '.config/opencode']) fs.mkdirSync(path.join(home, dir), { recursive: true });
  write(path.join(home, '.cursor', 'hooks.json'), { version: 1, hooks: { preToolUse: [{ command: 'echo keep' }] } });
  const result = installVmGuard(opts(home));
  for (const app of ['claude', 'codex', 'antigravity', 'cursor', 'copilot', 'opencode']) {
    assert.equal(result.apps[app].status, 'installed', app);
    const text = fs.readFileSync(result.apps[app].path, 'utf8');
    if (app !== 'opencode') JSON.parse(text);
    assert.ok(text.includes(VM_GUARD_MARKER), `${app} file carries ${VM_GUARD_MARKER}`);
  }
  const cursor = readJson(path.join(home, '.cursor', 'hooks.json'));
  assert.equal(cursor.hooks.preToolUse.length, 2);
  assert.ok(cursor.hooks.preToolUse.some((h) => h.command === 'echo keep'));
  const copilot = readJson(path.join(home, '.copilot', 'hooks', 'aw-hooks.json'));
  assert.equal(copilot.hooks.preToolUse[0].timeoutSec, 5);
  assert.ok(copilot.hooks.preToolUse[0].powershell.includes(VM_GUARD_MARKER));
  const antigravity = readJson(path.join(home, '.gemini', 'config', 'hooks.json'));
  assert.equal(antigravity['aw-vm-guard'].PreToolUse[0].hooks[0].timeout, 5);
  const plugin = fs.readFileSync(path.join(home, '.config', 'opencode', 'plugins', 'aw-vm-guard', 'index.mjs'), 'utf8');
  assert.match(plugin, /throw new Error/);
  assert.match(plugin, /'--harness', 'opencode'/);

  const again = installVmGuard(opts(home));
  for (const app of ['claude', 'codex', 'antigravity', 'cursor', 'copilot', 'opencode']) assert.equal(again.apps[app].status, 'unchanged', app);
  assert.ok(Object.values(vmGuardStatus(opts(home))).every((s) => s.installed));

  uninstallVmGuard(opts(home));
  assert.ok(Object.values(vmGuardStatus(opts(home))).every((s) => !s.installed));
  assert.deepEqual(readJson(path.join(home, '.cursor', 'hooks.json')).hooks.preToolUse, [{ command: 'echo keep' }]);
});

test('an app whose config dir is missing is skipped; invalid JSON is an error that leaves the file alone', (t) => {
  const home = sandbox(t);
  fs.mkdirSync(path.join(home, '.claude'));
  write(path.join(home, '.claude', 'settings.json'), '{ not json');
  const result = installVmGuard(opts(home));
  assert.equal(result.apps.codex.status, 'skipped');
  assert.equal(result.apps.claude.status, 'error');
  assert.equal(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'), '{ not json');
  assert.ok(!fs.existsSync(path.join(home, '.codex')));
});

test('CLI status and install use the given home and exit 1 on error', (t) => {
  const home = legacyHome(t);
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args, '--home', home, '--json'], { encoding: 'utf8', timeout: 20_000, killSignal: 'SIGKILL', env: { PATH: process.env.PATH, AW_VM_GUARD: 'on' } });
  const before = run('status');
  assert.equal(before.status, 0);
  assert.equal(JSON.parse(before.stdout).claude.installed, false);
  assert.equal(JSON.parse(before.stdout).claude.legacyPresent, true);
  const install = run('install');
  assert.equal(install.status, 0);
  assert.equal(JSON.parse(install.stdout).apps.claude.status, 'installed');
  assert.equal(JSON.parse(run('status').stdout).claude.installed, true);
  const bad = spawnSync(process.execPath, [CLI, 'bogus'], { encoding: 'utf8', timeout: 20_000, killSignal: 'SIGKILL' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /usage/);
});

test('install on a machine without a VM adds nothing and removes an earlier AW guard, leaving other hooks', (t) => {
  const home = legacyHome(t);
  installVmGuard(opts(home));
  assert.equal(vmGuardStatus(opts(home)).claude.installed, true);
  const result = installVmGuard(opts(home, { hasVm: false }));
  assert.match(result.notice, /no tor-vm on this machine/);
  assert.equal(result.apps.claude.status, 'removed');
  const status = vmGuardStatus(opts(home));
  assert.equal(status.claude.installed, false);
  assert.equal(status.codex.installed, false);
  const claude = readJson(path.join(home, '.claude', 'settings.json'));
  assert.ok(allCommands(claude).includes(OTHER_HOOK.command), 'unrelated hooks stay');
  assert.ok(!allCommands(claude).some((c) => String(c).includes('claude-vm-block.sh')), 'legacy entries are not restored');
  assert.ok(!allCommands(claude).some((c) => String(c).includes(VM_GUARD_MARKER)));
});

test('install without a VM on a clean machine writes no guard file', (t) => {
  const home = sandbox(t);
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const result = installVmGuard(opts(home, { hasVm: false }));
  assert.equal(result.warnings.length, 0);
  assert.ok(!fs.existsSync(path.join(home, '.claude', 'settings.json')));
  assert.equal(vmGuardStatus(opts(home)).claude.installed, false);
});

test('VM detection follows the footprint and the AW_VM_GUARD override, and install follows detection', (t) => {
  const home = sandbox(t);
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  // Only paths under the sandbox home count, so a real VM on the machine running the tests cannot leak in.
  const inHome = (p) => p.startsWith(home) && fs.existsSync(p);
  assert.equal(machineHasTorVm({ home, env: {}, exists: inHome }), false, 'empty home has no VM');
  assert.equal(machineHasTorVm({ home, env: { AW_VM_GUARD: 'on' } }), true);
  const project = path.join(home, 'Desktop', 'workspace', ['tor', 'vm'].join('_'));
  fs.mkdirSync(project, { recursive: true });
  assert.equal(machineHasTorVm({ home, env: {}, exists: inHome }), true, 'project folder');
  assert.equal(machineHasTorVm({ home, env: { AW_VM_GUARD: 'off' }, exists: inHome }), false, 'off wins over the footprint');
  const result = installVmGuard({ home, now: NOW, platform: 'darwin', env: {} });
  assert.equal(result.apps.claude.status, 'installed');
});

test('no-VM installs leave AW skill-nudge hooks (same --harness flag) intact and still remove a guard', (t) => {
  const home = sandbox(t);
  const files = {
    codex: path.join(home, '.codex', 'hooks.json'),
    cursor: path.join(home, '.cursor', 'hooks.json'),
    copilot: path.join(home, '.copilot', 'hooks', 'aw-hooks.json'),
  };
  write(files.codex, mergeCodexNudgeHook({ hooks: {} }));
  write(files.cursor, mergeCursorNudgeHook({}));
  write(files.copilot, mergeCopilotNudgeHook({}));
  // A guard installed earlier (VM present) sits next to the nudge entries in each file.
  installVmGuard(opts(home, { apps: ['codex', 'cursor', 'copilot'] }));
  const count = (file, text) => fs.readFileSync(file, 'utf8').split(text).length - 1;
  for (const file of Object.values(files)) {
    assert.ok(count(file, NUDGE_MARKER) >= 1, 'nudge present before');
    assert.ok(count(file, VM_GUARD_MARKER) >= 1, 'guard present before');
  }
  const nudges = Object.fromEntries(Object.entries(files).map(([app, file]) => [app, count(file, NUDGE_MARKER)]));
  for (let run = 0; run < 2; run += 1) {
    installVmGuard(opts(home, { hasVm: false, apps: ['codex', 'cursor', 'copilot'] }));
    for (const [app, file] of Object.entries(files)) {
      assert.equal(count(file, NUDGE_MARKER), nudges[app], `${app} nudge survives no-VM install #${run + 1}`);
      assert.equal(count(file, VM_GUARD_MARKER), 0, `${app} guard removed`);
    }
  }
});
