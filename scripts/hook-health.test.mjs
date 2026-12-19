import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmod, copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  copilotHealthEntry,
  cursorHealthEntry,
  mergeCopilotHealthHook,
  mergeCursorHealthHook,
  removeCopilotHealthHook,
  removeCursorHealthHook,
  cursorHealthHookInstalled,
  copilotHealthHookInstalled,
  ANTIGRAVITY_HEALTH_BUNDLE,
  HEALTH_EVENT,
  HEALTH_HOOK_PATH,
  HEALTH_MARKER,
  antigravityHealthCommand,
  antigravityHealthHookInstalled,
  codexHealthEntry,
  codexHealthHookInstalled,
  healthCommand,
  healthHookInstalled,
  isHealthHookCommand,
  mergeAntigravityHealthHook,
  mergeCodexHealthHook,
  mergeHealthHook,
  parseAddedSettingsDoc,
  recordAddedHook,
  removeAddedHook,
  removeAntigravityHealthHook,
  removeCodexHealthHook,
  removeHealthHook,
} from './lib/health-hook-install.mjs';
import {
  VALID_EVENTS,
  applySafeFixes,
  checkNodeVersionRequirement,
  checkPythonVersionRequirement,
  detectIdleWorkerProcesses,
  classifyWorkerCommand,
  discoverHookConfigs,
  formatHealthNotice,
  formatHealthText,
  isAwOwnedCommand,
  parseHookCommand,
  parsePsElapsedSeconds,
  runHookHealth,
  scanClaudeTranscriptErrors,
} from './lib/hook-health.mjs';
import { runHealthHookSessionStart } from './aw-health-hook.mjs';
import {
  applyHooks,
  applyUserHooks,
  copilotProjectCommand,
  hookCommand,
  opencodeUserPluginDir,
  renderOpenCodePluginIndex,
  renderOpenCodePluginPackageJson,
  stableNodePath,
} from './lib/memory/hook-install.mjs';
import { OPENCODE_RTK_CONFIG_FILENAME, RTK_MARKER, copilotRtkEntry } from './lib/rtk-wiring.mjs';
import {
  NUDGE_HOOK_PATH,
  antigravityNudgeCommand,
  mergeAntigravityNudgeHook,
} from './lib/skill-nudge-install.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const fixturesDir = join(repo, 'scripts', 'fixtures', 'hook-health');
const awSkillsCli = join(repo, 'scripts', 'aw-skills.mjs');
const healthHookCli = join(repo, 'scripts', 'aw-health-hook.mjs');

async function makeSandbox(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aw-hook-health-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const home = join(root, 'home');
  const project = join(root, 'project');
  const bin = join(root, 'bin');
  await mkdir(home, { recursive: true });
  await mkdir(project, { recursive: true });
  await mkdir(bin, { recursive: true });
  return { root, home, project, bin };
}

async function writeStubExec(binDir, name, scriptBody) {
  const file = join(binDir, name);
  await writeFile(file, `#!/bin/sh\n${scriptBody}\n`, 'utf8');
  await chmod(file, 0o755);
  return file;
}

function runAwSkills(args, env = {}) {
  return spawnSync(process.execPath, [awSkillsCli, ...args], {
    encoding: 'utf8',
    cwd: repo,
    env: { ...process.env, ...env },
  });
}

test('parseHookCommand resolves shell wrappers, variables, tilde, bare CLIs, and statusLine', () => {
  const home = '/Users/alice';
  const projectDir = '/Users/alice/work/repo';
  const env = { HOME: home, CLAUDE_PROJECT_DIR: projectDir };

  const awMem = parseHookCommand(
    'b="${AW_MEMORY_BIN:-/opt/aw/scripts/aw-memory.mjs}"; [ -f "$b" ] || exit 0; exec node "$b" hook session-start',
    { home, projectDir, env },
  );
  assert.equal(awMem.interpreter, 'node');
  assert.equal(awMem.scriptPath, '/opt/aw/scripts/aw-memory.mjs');

  const awHealth = parseHookCommand(
    'f="${AW_HEALTH_HOOK:-/opt/aw/scripts/aw-health-hook.mjs}"; [ -f "$f" ] || exit 0; exec node "$f"',
    { home, projectDir, env },
  );
  assert.equal(awHealth.interpreter, 'node');
  assert.equal(awHealth.scriptPath, '/opt/aw/scripts/aw-health-hook.mjs');

  const tildePy = parseHookCommand('python3 ~/hooks/check.py', { home, projectDir, env });
  assert.equal(tildePy.interpreter, 'python3');
  assert.equal(tildePy.scriptPath, '/Users/alice/hooks/check.py');

  const projScript = parseHookCommand('bash "$CLAUDE_PROJECT_DIR/scripts/guard.sh"', { home, projectDir, env });
  assert.equal(projScript.interpreter, 'bash');
  assert.equal(projScript.scriptPath, '/Users/alice/work/repo/scripts/guard.sh');

  const homeScript = parseHookCommand('sh $HOME/.claude/claude-vm-block.sh', { home, projectDir, env });
  assert.equal(homeScript.interpreter, 'sh');
  assert.equal(homeScript.scriptPath, '/Users/alice/.claude/claude-vm-block.sh');

  const rtk = parseHookCommand('rtk hook claude', { home, projectDir, env });
  assert.equal(rtk.interpreter, 'rtk');
  assert.equal(rtk.scriptPath, null);

  const statusLine = parseHookCommand('/Users/alice/.claude/statusline.py', { home, projectDir, env });
  assert.equal(statusLine.scriptPath, '/Users/alice/.claude/statusline.py');
});

test('parseHookCommand handles Antigravity fallback braces, aw-memory set -- node wrapper, and $(git rev-parse --show-toplevel)', async (t) => {
  const { home, project } = await makeSandbox(t);
  const repoScripts = join(project, 'scripts');
  await mkdir(repoScripts, { recursive: true });
  await mkdir(join(project, '.claude'), { recursive: true });
  await mkdir(join(project, '.agents'), { recursive: true });
  await writeFile(join(repoScripts, 'docs-impact.mjs'), 'console.log("ok");\n');
  await writeFile(join(repoScripts, 'aw-memory.mjs'), 'console.log("ok");\n');

  // 1. Antigravity || { printf '{}\n'; exit 0; } fallback block must not yield interpreter '}'
  const agCmd = antigravityHealthCommand(HEALTH_HOOK_PATH, { platform: 'darwin', runtime: process.execPath });
  const parsedAg = parseHookCommand(agCmd, { home, projectDir: project });
  assert.equal(parsedAg.interpreter, process.execPath);
  assert.equal(parsedAg.scriptPath, HEALTH_HOOK_PATH);

  // 2. aw-memory wrapper with `set -- node "$b"; exec "$@" hook ...` must not yield interpreter '$@'
  const awMemCmd = `d="\${CLAUDE_PROJECT_DIR:-$PWD}"; if [ ! -d "$d/.aw/memory" ]; then r=$(git -C "$d" rev-parse --show-toplevel 2>/dev/null || printf '%s' "$d"); [ -d "$r/.aw/memory" ] || exit 0; fi; if [ -n "\${AW_MEMORY_BIN:-}" ] && [ -f "$AW_MEMORY_BIN" ]; then set -- node "$AW_MEMORY_BIN"; elif b="\${AW_MEMORY_BIN:-${join(repoScripts, 'aw-memory.mjs')}}"; [ -f "$b" ]; then set -- node "$b"; else exit 0; fi; exec "$@" hook session-start`;
  const parsedMem = parseHookCommand(awMemCmd, { home, projectDir: project });
  assert.equal(parsedMem.interpreter, 'node');
  assert.equal(parsedMem.scriptPath, join(repoScripts, 'aw-memory.mjs'));

  // 3a. $(git rev-parse --show-toplevel ...) in .claude/settings.json resolves to projectDir
  const stopCmd = 'root="$(git rev-parse --show-toplevel 2>/dev/null)" || exit 0; f="$root/scripts/docs-impact.mjs"; [ -f "$f" ] || exit 0; node "$f" --hook stop || exit 0';
  const parsedStop = parseHookCommand(stopCmd, { home, projectDir: project });
  assert.equal(parsedStop.interpreter, 'node');
  assert.equal(parsedStop.scriptPath, join(repoScripts, 'docs-impact.mjs'));

  // 3b. Dynamic unexpanded $(...) must not report missing_script
  const dynamicCmd = 'node "$(some-other-tool --path)/run.mjs"';
  const parsedDynamic = parseHookCommand(dynamicCmd, { home, projectDir: project });
  assert.equal(parsedDynamic.interpreter, 'node');
  assert.equal(parsedDynamic.scriptPath, null);

  // 3c. Antigravity project .agents/hooks.json resolves ../scripts/... relative to dirname(config.path)
  await writeFile(join(project, '.claude', 'settings.json'), JSON.stringify({
    hooks: {
      SessionStart: [{ hooks: [{ type: 'command', command: awMemCmd }] }],
      Stop: [{ hooks: [{ type: 'command', command: stopCmd }] }],
    },
  }));
  await writeFile(join(project, '.agents', 'hooks.json'), JSON.stringify({
    'docs-impact': {
      Stop: [{ type: 'command', command: 'node "../scripts/docs-impact.mjs" --hook stop --antigravity || echo {}' }],
    },
  }));

  const report = await runHookHealth({ home, projectDir: project });
  assert.equal(report.healthy, true, `expected healthy report, got issues: ${JSON.stringify(report.issues)}`);
});

test('parseHookCommand handles inline env VAR=val prefixes and committed aw-memory project hooks (gate: false) without missing_script', async (t) => {
  const { home, project } = await makeSandbox(t);
  await mkdir(join(project, '.claude'), { recursive: true });
  await writeFile(join(project, 'x.py'), 'print("ok")\n');
  await writeFile(join(project, 'script.mjs'), 'console.log("ok");\n');

  const inlinePy = parseHookCommand('PYTHONPATH=/lib python3 x.py', { home, projectDir: project });
  assert.equal(inlinePy.interpreter, 'python3');
  assert.equal(inlinePy.scriptPath, join(project, 'x.py'));

  const inlineMulti = parseHookCommand('FOO=1 BAR="a b" exec node script.mjs', { home, projectDir: project });
  assert.equal(inlineMulti.interpreter, 'node');
  assert.equal(inlineMulti.scriptPath, join(project, 'script.mjs'));

  // Real committed aw-memory project hook (gate: false) has `[ -f "$p" ]` and `exec "$@"`
  const committedAwHook = hookCommand('session-start', undefined, { gate: false });
  const parsedCommitted = parseHookCommand(committedAwHook, { home, projectDir: project });
  assert.equal(parsedCommitted.interpreter, 'node');
  assert.equal(parsedCommitted.scriptPath, null);

  const settingsPath = join(project, '.claude', 'settings.json');
  await writeFile(settingsPath, `${JSON.stringify({
    hooks: {
      SessionStart: [{ hooks: [{ type: 'command', command: committedAwHook }] }],
    },
  }, null, 2)}\n`);

  const report = await runHookHealth({ home, projectDir: project });
  assert.equal(report.healthy, true, `expected committed aw-memory project hook healthy, got: ${JSON.stringify(report.issues)}`);

  const fixResult = await applySafeFixes(report, { home, projectDir: project });
  assert.equal(fixResult.fixed.length, 0);
  const after = JSON.parse(await readFile(settingsPath, 'utf8'));
  assert.equal(after.hooks.SessionStart[0].hooks[0].command, committedAwHook);
});

test('codexHealthEntry emits PowerShell commandWindows with psQuote escaping', () => {
  const entry = codexHealthEntry("C:\\Users\\O'Brien\\aw-health-hook.mjs", {
    runtime: "C:\\Program Files\\O'Brien\\node.exe",
  });
  assert.equal(entry.timeout, 5);
  assert.match(entry.command, /--codex \|\| exit 0 # AW_HEALTH_HOOK$/);
  assert.match(
    entry.commandWindows,
    /^if \(\(Test-Path -LiteralPath 'C:\\Users\\O''Brien\\aw-health-hook\.mjs' -PathType Leaf\) -and \(Test-Path -LiteralPath 'C:\\Program Files\\O''Brien\\node\.exe' -PathType Leaf\)\) \{ & 'C:\\Program Files\\O''Brien\\node\.exe' 'C:\\Users\\O''Brien\\aw-health-hook\.mjs' --codex \}; exit 0 # AW_HEALTH_HOOK$/,
  );
});

test('Claude fixture with python3 x.py (Path | None) + stub python3 3.9.18 flags interpreter_too_old', async (t) => {
  const { home, project, bin } = await makeSandbox(t);
  await writeStubExec(bin, 'python3', 'echo "Python 3.9.18"');
  await writeStubExec(bin, 'rtk', 'exit 0');
  await copyFile(join(fixturesDir, 'x.py'), join(project, 'x.py'));
  await writeFile(join(project, 'claude-vm-block.sh'), '#!/bin/sh\nexit 0\n');
  await writeFile(join(project, 'statusline.py'), '#!/usr/bin/env python3\nprint("ok")\n');
  await mkdir(join(home, '.claude'), { recursive: true });
  await copyFile(join(fixturesDir, 'claude-broken.json'), join(home, '.claude', 'settings.json'));

  const report = await runHookHealth({
    home,
    projectDir: project,
    env: { ...process.env, HOME: home, PATH: `${bin}:/usr/bin:/bin` },
  });

  assert.equal(report.healthy, false);
  const pyIssue = report.issues.find((i) => i.code === 'interpreter_too_old');
  assert.ok(pyIssue, `expected interpreter_too_old in ${JSON.stringify(report.issues)}`);
  assert.equal(pyIssue.app, 'claude');
  assert.equal(pyIssue.awOwned, false);
  assert.match(pyIssue.message, /3\.9\.18/);
  assert.equal(report.issues.some((i) => i.command.includes('rtk')), false);
  assert.equal(report.issues.some((i) => i.command.includes('claude-vm-block.sh')), false);
  assert.equal(report.issues.some((i) => i.command.includes('statusline.py')), false);
});

test('flags missing_script, invalid_event, and invalid_json', async (t) => {
  const { home, project } = await makeSandbox(t);
  await mkdir(join(home, '.claude'), { recursive: true });
  await mkdir(join(home, '.codex'), { recursive: true });
  await mkdir(join(home, '.gemini', 'config'), { recursive: true });

  await writeFile(join(home, '.claude', 'settings.json'), JSON.stringify({
    hooks: {
      SessionStart: [{ hooks: [{ type: 'command', command: `node ${join(project, 'missing.mjs')}` }] }],
      BogusClaudeEvent: [{ hooks: [{ type: 'command', command: 'echo hi' }] }],
    },
  }));
  await writeFile(join(home, '.codex', 'hooks.json'), '{not-valid-json');
  await writeFile(join(home, '.gemini', 'config', 'hooks.json'), JSON.stringify({
    'custom-bundle': {
      BogusAntigravityEvent: [{ type: 'command', command: 'echo {}' }],
    },
  }));

  const report = await runHookHealth({ home, projectDir: project });
  assert.equal(report.healthy, false);
  const codes = new Set(report.issues.map((i) => i.code));
  assert.equal(codes.has('missing_script'), true);
  assert.equal(codes.has('invalid_event'), true);
  assert.equal(codes.has('invalid_json'), true);
});

test('Copilot validates event names, checks bash/powershell entries, ignores aw-added-settings.json, and OpenCode stays unverified', async (t) => {
  const { home, project } = await makeSandbox(t);
  await mkdir(join(home, '.copilot', 'hooks'), { recursive: true });
  await mkdir(join(project, '.github', 'hooks'), { recursive: true });
  await mkdir(join(home, '.config', 'opencode'), { recursive: true });

  await writeFile(join(home, '.copilot', 'hooks', 'custom.json'), JSON.stringify({
    AnyUnverifiedEventName: [{ type: 'command', bash: `node ${join(project, 'nope.mjs')}` }],
  }));
  await writeFile(join(home, '.copilot', 'hooks', 'aw-added-settings.json'), JSON.stringify({
    hooks: {
      'aw-rtk': { event: 'preToolUse', marker: 'AW_RTK_HOOK', command: 'rtk hook copilot' },
    },
  }));
  await writeFile(join(project, '.github', 'hooks', 'aw-hooks.json'), JSON.stringify({
    version: 1,
    hooks: {
      sessionStart: [{ type: 'command', bash: `node ${join(project, 'missing-copilot.mjs')} # AW_COPILOT_USER_MEMORY_HOOK`, powershell: 'exit 0 # AW_COPILOT_USER_MEMORY_HOOK' }],
      userPromptTransformed: [{ type: 'command', bash: 'echo ok' }],
      preToolUse: [{ type: 'command', bash: 'rtk hook copilot' }],
      errorOccurred: [{ type: 'command', bash: 'echo err' }],
    },
  }));
  await writeFile(join(home, '.config', 'opencode', 'opencode.jsonc'), '{\n  // comment\n  "plugin": [],\n}\n');

  const report = await runHookHealth({ home, projectDir: project });
  assert.equal(report.issues.some((i) => i.app === 'copilot' && i.code === 'invalid_event' && i.event === 'AnyUnverifiedEventName'), true);
  assert.equal(report.issues.some((i) => i.app === 'copilot' && i.code === 'invalid_event' && i.event === 'aw-rtk'), false);
  assert.equal(report.issues.some((i) => i.app === 'copilot' && i.code === 'invalid_event' && ['sessionStart', 'userPromptTransformed', 'preToolUse', 'errorOccurred'].includes(i.event)), false);
  assert.equal(report.issues.some((i) => i.app === 'copilot' && i.code === 'missing_script' && i.details?.scriptPath?.endsWith('nope.mjs')), true);
  const awMissing = report.issues.find((i) => i.app === 'copilot' && i.code === 'missing_script' && i.details?.scriptPath?.endsWith('missing-copilot.mjs'));
  assert.ok(awMissing);
  assert.equal(awMissing.awOwned, true);
  assert.equal(report.notices.some((n) => n.app === 'copilot' && n.code === 'unguarded_external_rtk_hook'), true);
  assert.equal(report.issues.some((i) => i.app === 'opencode'), false);

  const fixResult = await applySafeFixes(report, { home, projectDir: project });
  assert.equal(fixResult.fixed.some((f) => f.path.endsWith('aw-hooks.json') && f.action === 'removed_broken_aw_hook'), true);
  const fixedCopilot = JSON.parse(await readFile(join(project, '.github', 'hooks', 'aw-hooks.json'), 'utf8'));
  assert.equal(fixedCopilot.hooks.sessionStart, undefined);
  assert.equal(fixedCopilot.hooks.userPromptTransformed.length, 1);

  await writeFile(join(home, '.config', 'opencode', 'opencode.jsonc'), '{ broken jsonc');
  const bad = await runHookHealth({ home, projectDir: project });
  assert.equal(bad.issues.some((i) => i.app === 'opencode' && i.code === 'invalid_json'), true);
});

test('--fix-safe modifies ONLY AW-owned entries, pins newer interpreter, removes broken AW missing_script with backup, and leaves rtk/claude-vm-block/statusline untouched', async (t) => {
  const { home, project, bin } = await makeSandbox(t);
  await writeStubExec(bin, 'python3', 'echo "Python 3.9.18"');
  await writeStubExec(bin, 'python3.12', 'echo "Python 3.12.4"');
  const stubAwPy = join(project, 'aw-helper.py');
  await copyFile(join(fixturesDir, 'x.py'), stubAwPy);

  await mkdir(join(home, '.claude'), { recursive: true });
  const settingsPath = join(home, '.claude', 'settings.json');
  const addedPath = join(home, '.claude', 'aw-added-settings.json');

  const brokenAwPython = `python3 "${stubAwPy}" # AW_HEALTH_HOOK`;
  const missingAwNudge = `f="\${AW_SKILLS_NUDGE_HOOK:-${join(project, 'gone-nudge.mjs')}}"; [ -f "$f" ] || exit 0; exec node "$f"`;
  const userPython = `python3 "${join(project, 'user-x.py')}"`;
  const userRtk = 'rtk hook claude';
  const userVm = `bash "${join(project, 'claude-vm-block.sh')}"`;
  const userStatus = `${join(project, 'statusline.py')}`;

  await copyFile(join(fixturesDir, 'x.py'), join(project, 'user-x.py'));

  const initialSettings = {
    statusLine: { type: 'command', command: userStatus },
    hooks: {
      SessionStart: [
        {
          hooks: [
            { type: 'command', command: brokenAwPython },
            { type: 'command', command: userPython },
            { type: 'command', command: userRtk },
          ],
        },
      ],
      PostToolBatch: [
        {
          hooks: [{ type: 'command', command: missingAwNudge }],
        },
      ],
      PreToolUse: [
        {
          matcher: 'Bash',
          hooks: [{ type: 'command', command: userVm }],
        },
      ],
    },
  };
  await writeFile(settingsPath, `${JSON.stringify(initialSettings, null, 2)}\n`);
  await writeFile(addedPath, `${JSON.stringify({
    skillOverrides: { 'claude-api': 'name-only' },
    hooks: {
      'aw-nudge': { event: 'PostToolBatch', marker: 'AW_SKILLS_NUDGE_HOOK', command: missingAwNudge },
    },
  }, null, 2)}\n`);

  const env = { ...process.env, HOME: home, PATH: `${bin}:/usr/bin:/bin` };
  const report = await runHookHealth({ home, projectDir: project, env });
  const fixResult = await applySafeFixes(report, { home, projectDir: project, env });

  assert.equal(fixResult.fixed.length >= 2, true);
  assert.equal(fixResult.backups.length, 1);
  const backups = (await readdir(join(home, '.claude'))).filter((n) => n.includes('.aw-backup-'));
  assert.equal(backups.length, 1);

  const after = JSON.parse(await readFile(settingsPath, 'utf8'));
  // Non-AW entries are completely untouched
  assert.equal(after.statusLine.command, userStatus);
  assert.equal(after.hooks.PreToolUse[0].hooks[0].command, userVm);
  const sessionCmds = after.hooks.SessionStart[0].hooks.map((h) => h.command);
  assert.equal(sessionCmds.includes(userPython), true);
  assert.equal(sessionCmds.includes(userRtk), true);
  // AW Python entry pinned to python3.12
  const fixedAwCmd = sessionCmds.find((c) => c.includes('AW_HEALTH_HOOK'));
  assert.ok(fixedAwCmd, 'AW python hook still present');
  assert.match(fixedAwCmd, /python3\.12/);
  // Broken AW missing_script entry removed
  assert.equal(after.hooks.PostToolBatch, undefined);
  // aw-added-settings.json preserves skillOverrides and drops removed aw-nudge
  const afterAdded = JSON.parse(await readFile(addedPath, 'utf8'));
  assert.deepEqual(afterAdded.skillOverrides, { 'claude-api': 'name-only' });
  assert.equal(afterAdded.hooks, undefined);
});

test('aw-health-hook.mjs fast path on healthy cache (<20ms), unhealthy once-per-24h user-only output, corrupt/unwritable fail-open', async (t) => {
  const { root, home, project } = await makeSandbox(t);
  const cachePath = join(root, 'cache', 'health.json');
  await mkdir(dirname(cachePath), { recursive: true });
  const now = Date.now();

  // 1. Healthy warm cache (<24h): emits "" on Claude/Codex and "{}\n" on Antigravity, <20ms in-process
  await writeFile(cachePath, JSON.stringify({ checkedAtMs: now - 1000, healthy: true, notice: '', lastNotifiedAtMs: null }));

  const t0 = performance.now();
  const warmClaude = await runHealthHookSessionStart({
    argv: [],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: cachePath },
    stdinText: JSON.stringify({ session_id: 's1', hook_event_name: 'SessionStart' }),
    now,
  });
  const elapsedMs = performance.now() - t0;
  assert.equal(warmClaude.exitCode, 0);
  assert.equal(warmClaude.stdout, '');
  assert.equal(elapsedMs < 20, true, `expected warm cache hit <20ms, got ${elapsedMs.toFixed(2)}ms`);

  const warmAg = await runHealthHookSessionStart({
    argv: ['--antigravity'],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: cachePath },
    stdinText: JSON.stringify({ conversationId: 'c1', hookEventName: 'SessionStart' }),
    now,
  });
  assert.equal(warmAg.exitCode, 0);
  assert.equal(warmAg.stdout, '{}\n');

  // 2. Unhealthy warm cache: emits user-only notice <=300 chars once per 24h
  const notice = 'AW hook health: 1 issue(s) (missing_script). Run \'aw-skills doctor hooks\' to inspect or \'--fix-safe\'.';
  await writeFile(cachePath, JSON.stringify({ checkedAtMs: now - 1000, healthy: false, notice, lastNotifiedAtMs: null }));

  const unhealthyClaude = await runHealthHookSessionStart({
    argv: [],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: cachePath },
    stdinText: JSON.stringify({ session_id: 's1' }),
    now,
  });
  assert.equal(unhealthyClaude.exitCode, 0);
  const claudeOut = JSON.parse(unhealthyClaude.stdout);
  assert.deepEqual(Object.keys(claudeOut), ['systemMessage']);
  assert.equal(claudeOut.additionalContext, undefined);
  assert.equal(claudeOut.hookSpecificOutput, undefined);
  assert.equal(claudeOut.systemMessage.length <= 300, true);

  // Second run same day emits ""
  const secondSameDay = await runHealthHookSessionStart({
    argv: [],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: cachePath },
    stdinText: JSON.stringify({ session_id: 's1' }),
    now: now + 60_000,
  });
  assert.equal(secondSameDay.exitCode, 0);
  assert.equal(secondSameDay.stdout, '');

  // Antigravity strict schema on unhealthy notification
  await writeFile(cachePath, JSON.stringify({ checkedAtMs: now - 1000, healthy: false, notice, lastNotifiedAtMs: null }));
  const unhealthyAg = await runHealthHookSessionStart({
    argv: ['--antigravity'],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: cachePath },
    stdinText: JSON.stringify({ conversationId: 'c1', hookEventName: 'SessionStart' }),
    now,
  });
  assert.equal(unhealthyAg.exitCode, 0);
  const agOut = JSON.parse(unhealthyAg.stdout);
  assert.deepEqual(Object.keys(agOut), ['injectSteps']);
  assert.equal(agOut.injectSteps.length, 1);
  assert.deepEqual(Object.keys(agOut.injectSteps[0]), ['systemMessage']);
  assert.deepEqual(Object.keys(agOut.injectSteps[0].systemMessage).sort(), ['metadata', 'systemMessage']);
  assert.equal(agOut.injectSteps[0].systemMessage.systemMessage, '');
  assert.deepEqual(Object.keys(agOut.injectSteps[0].systemMessage.metadata), ['user_markdown']);
  assert.equal(agOut.injectSteps[0].systemMessage.metadata.user_markdown.length <= 300, true);

  // Second Antigravity run same day emits "{}\n"
  const agSecond = await runHealthHookSessionStart({
    argv: ['--antigravity'],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: cachePath },
    stdinText: JSON.stringify({ conversationId: 'c1', hookEventName: 'SessionStart' }),
    now: now + 60_000,
  });
  assert.equal(agSecond.exitCode, 0);
  assert.equal(agSecond.stdout, '{}\n');

  // 3. Corrupt cache JSON + unwritable cache dir: fail-open, exits 0 with valid output
  await writeFile(cachePath, '{corrupt json');
  const blockedFile = join(root, 'not-a-dir');
  await writeFile(blockedFile, 'file');
  const unwritableCache = join(blockedFile, 'health.json');
  const corruptRun = await runHealthHookSessionStart({
    argv: [],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: unwritableCache },
    stdinText: '{}',
    now,
    healthOptions: { home, projectDir: project, psRunner: () => '' },
  });
  assert.equal(corruptRun.exitCode, 0);
  assert.equal(corruptRun.stdout, '');

  const corruptAg = await runHealthHookSessionStart({
    argv: ['--antigravity'],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: unwritableCache },
    stdinText: '{}',
    now,
    healthOptions: { home, projectDir: project, psRunner: () => '' },
  });
  assert.equal(corruptAg.exitCode, 0);
  assert.equal(corruptAg.stdout, '{}\n');

  // CLI subprocess check with AW_HOOK_HEALTH=off (and AW_HEALTH_HOOK stays the path override, not an off switch)
  const offCli = spawnSync(process.execPath, [healthHookCli, '--antigravity'], {
    encoding: 'utf8',
    input: '{}',
    env: { ...process.env, HOME: home, AW_HOOK_HEALTH: 'off' },
  });
  assert.equal(offCli.status, 0);
  assert.equal(offCli.stdout, '{}\n');

  const pathVarNotOff = await runHealthHookSessionStart({
    argv: [],
    env: { HOME: home, AW_HEALTH_HOOK: 'off', AW_HEALTH_CACHE_PATH: join(root, 'off-check.json') },
    stdinText: '{}',
    now,
    healthOptions: { home, projectDir: project, psRunner: () => '' },
  });
  assert.equal(pathVarNotOff.exitCode, 0);
  // Ran health check and populated cache rather than short-circuiting on AW_HEALTH_HOOK=off
  const populated = JSON.parse(await readFile(join(root, 'off-check.json'), 'utf8'));
  assert.equal(populated.checkedAtMs, now);
});

test('aw-skills hooks install/uninstall/status --health across claude, codex, antigravity preserves aw-added-settings.json and user hooks', async (t) => {
  const { home } = await makeSandbox(t);
  const claudeSettings = join(home, '.claude', 'settings.json');
  const codexHooks = join(home, '.codex', 'hooks.json');
  const agHooks = join(home, '.gemini', 'config', 'hooks.json');

  await mkdir(dirname(claudeSettings), { recursive: true });
  await mkdir(dirname(codexHooks), { recursive: true });
  await mkdir(dirname(agHooks), { recursive: true });

  await writeFile(claudeSettings, JSON.stringify({
    hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo user-claude' }] }] },
  }));
  await writeFile(codexHooks, JSON.stringify({
    hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo user-codex' }] }] },
  }));
  await writeFile(agHooks, JSON.stringify({
    'user-bundle': { SessionStart: [{ type: 'command', command: 'echo {}' }] },
  }));

  // First run apply --user to populate aw-added-settings.json skillOverrides
  const applyRes = runAwSkills(['apply', '--user', '--settings', claudeSettings], { HOME: home, AW_HOME: home });
  assert.equal(applyRes.status, 0, applyRes.stderr);
  const addedClaudePath = join(dirname(claudeSettings), 'aw-added-settings.json');
  const beforeHooks = JSON.parse(await readFile(addedClaudePath, 'utf8'));
  assert.ok(beforeHooks.skillOverrides);

  // Install --health on claude, codex, antigravity
  for (const [target, settingsPath] of [['claude', claudeSettings], ['codex', codexHooks], ['antigravity', agHooks]]) {
    const inst = runAwSkills(['hooks', 'install', '--user', '--health', '--target', target, '--settings', settingsPath], { HOME: home, AW_HOME: home });
    assert.equal(inst.status, 0, inst.stderr);
    const again = runAwSkills(['hooks', 'install', '--user', '--health', '--target', target, '--settings', settingsPath], { HOME: home, AW_HOME: home });
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /No change/);
    const st = runAwSkills(['hooks', 'status', '--user', '--health', '--target', target, '--settings', settingsPath, '--json'], { HOME: home, AW_HOME: home });
    assert.equal(st.status, 0, st.stderr);
    assert.equal(JSON.parse(st.stdout).installed, true);
  }

  // Verify aw-added-settings.json has both skillOverrides and hooks['aw-health']
  const afterHealthAdded = JSON.parse(await readFile(addedClaudePath, 'utf8'));
  assert.deepEqual(afterHealthAdded.skillOverrides, beforeHooks.skillOverrides);
  assert.equal(afterHealthAdded.hooks['aw-health'].marker, HEALTH_MARKER);

  // Re-running apply and apply --remove must preserve hooks in aw-added-settings.json!
  assert.equal(runAwSkills(['apply', '--user', '--settings', claudeSettings], { HOME: home, AW_HOME: home }).status, 0);
  const afterApplyAgain = JSON.parse(await readFile(addedClaudePath, 'utf8'));
  assert.equal(afterApplyAgain.hooks['aw-health'].marker, HEALTH_MARKER);

  assert.equal(runAwSkills(['apply', '--user', '--remove', '--settings', claudeSettings], { HOME: home, AW_HOME: home }).status, 0);
  const afterApplyRemove = JSON.parse(await readFile(addedClaudePath, 'utf8'));
  assert.equal(afterApplyRemove.skillOverrides, undefined);
  assert.equal(afterApplyRemove.hooks['aw-health'].marker, HEALTH_MARKER);

  // Uninstall --health removes hooks from settings & cleans aw-added-settings.json while leaving user hooks untouched
  for (const [target, settingsPath] of [['claude', claudeSettings], ['codex', codexHooks], ['antigravity', agHooks]]) {
    const uninst = runAwSkills(['hooks', 'uninstall', '--user', '--health', '--target', target, '--settings', settingsPath], { HOME: home, AW_HOME: home });
    assert.equal(uninst.status, 0, uninst.stderr);
    const st = runAwSkills(['hooks', 'status', '--user', '--health', '--target', target, '--settings', settingsPath, '--json'], { HOME: home, AW_HOME: home });
    assert.equal(JSON.parse(st.stdout).installed, false);
  }

  assert.deepEqual(JSON.parse(await readFile(claudeSettings, 'utf8')).hooks.SessionStart, [{ hooks: [{ type: 'command', command: 'echo user-claude' }] }]);
  assert.deepEqual(JSON.parse(await readFile(codexHooks, 'utf8')).hooks.SessionStart, [{ hooks: [{ type: 'command', command: 'echo user-codex' }] }]);
  assert.deepEqual(JSON.parse(await readFile(agHooks, 'utf8')), { 'user-bundle': { SessionStart: [{ type: 'command', command: 'echo {}' }] } });
  await assert.rejects(readFile(addedClaudePath, 'utf8'), { code: 'ENOENT' });
});

test('Claude transcript scan aggregates hook_non_blocking_error counts without leaking prompt/stderr and separates retired vs configured hooks', async (t) => {
  const { home } = await makeSandbox(t);
  const projectsDir = join(home, '.claude', 'projects', 'demo');
  await mkdir(projectsDir, { recursive: true });
  await copyFile(join(fixturesDir, 'claude-transcript.jsonl'), join(projectsDir, 'sess1.jsonl'));

  const configuredCommands = new Set(['python3 /tmp/active-hook.py']);
  const errors = await scanClaudeTranscriptErrors({
    claudeProjectsDir: join(home, '.claude', 'projects'),
    configuredCommands,
  });

  const serialized = JSON.stringify(errors);
  assert.equal(serialized.includes('SECRET_PROMPT_TEXT_MUST_NOT_LEAK'), false);
  assert.equal(serialized.includes('SECRET_STDERR_MUST_NOT_LEAK'), false);
  assert.equal(serialized.includes('RETIRED_STDERR_SECRET'), false);

  const active = errors.find((e) => e.command.includes('active-hook.py'));
  const retired = errors.find((e) => e.command.includes('context_guard.py'));
  assert.ok(active);
  assert.equal(active.count, 2);
  assert.equal(active.configured, true);
  assert.equal(active.active, true);
  assert.equal(active.hookEvent, 'SessionStart');

  assert.ok(retired);
  assert.equal(retired.count, 1);
  assert.equal(retired.configured, false);
  assert.equal(retired.active, false);
});

test('aw-skills doctor hooks CLI outputs JSON and text reports and applies --fix-safe', async (t) => {
  const { home, project, bin } = await makeSandbox(t);
  await writeStubExec(bin, 'python3', 'echo "Python 3.9.18"');
  await writeStubExec(bin, 'python3.12', 'echo "Python 3.12.4"');
  const awScript = join(project, 'aw-script.py');
  await copyFile(join(fixturesDir, 'x.py'), awScript);

  await mkdir(join(home, '.claude'), { recursive: true });
  await writeFile(join(home, '.claude', 'settings.json'), JSON.stringify({
    hooks: {
      SessionStart: [{ hooks: [{ type: 'command', command: `python3 "${awScript}" # AW_HEALTH_HOOK` }] }],
    },
  }));

  const env = { HOME: home, AW_HOME: home, PATH: `${bin}:/usr/bin:/bin` };
  const docJson = runAwSkills(['doctor', 'hooks', '--project', project, '--json'], env);
  assert.equal(docJson.status, 0, docJson.stderr);
  const before = JSON.parse(docJson.stdout);
  assert.equal(before.healthy, false);
  assert.equal(before.issues.some((i) => i.code === 'interpreter_too_old'), true);

  const fixJson = runAwSkills(['doctor', 'hooks', '--project', project, '--fix-safe', '--json'], env);
  assert.equal(fixJson.status, 0, fixJson.stderr);
  const after = JSON.parse(fixJson.stdout);
  assert.equal(after.healthy, true);
  assert.equal(after.fixResult.fixed.length, 1);
});

test('parseHookCommand handles Windows .exe interpreters and guarded bare CLIs without false scripts', () => {
  const winParsed = parseHookCommand('node.exe "C:\\aw\\scripts\\aw-health-hook.mjs" --codex', { home: '/h', projectDir: '/p' });
  assert.equal(winParsed.interpreter, 'node.exe');
  assert.equal(winParsed.scriptPath, 'C:\\aw\\scripts\\aw-health-hook.mjs');

  const guardedBare = parseHookCommand('[ -f /tmp/flag ] && rtk hook claude', { home: '/h', projectDir: '/p' });
  assert.equal(guardedBare.interpreter, 'rtk');
  assert.equal(guardedBare.scriptPath, null);
});

test('runHookHealth flags claude_auto_memory_enabled in notices without breaking healthy or applySafeFixes', async (t) => {
  // 1. No ~/.claude dir -> no notice
  {
    const { home, project } = await makeSandbox(t);
    const report = await runHookHealth({ home, projectDir: project, env: { HOME: home, PATH: process.env.PATH }, psRunner: () => '' });
    assert.equal(report.healthy, true);
    assert.deepEqual(report.notices, []);
    assert.equal(report.summary.noticeCount, 0);
    assert.equal(formatHealthNotice(report), '');
  }

  // 2. ~/.claude dir exists without settings.json -> notice present, healthy stays true
  {
    const { home, project } = await makeSandbox(t);
    await mkdir(join(home, '.claude'), { recursive: true });
    const report = await runHookHealth({ home, projectDir: project, env: { HOME: home, PATH: process.env.PATH }, psRunner: () => '' });
    assert.equal(report.healthy, true);
    assert.equal(report.summary.noticeCount, 1);
    assert.equal(report.notices.length, 1);
    assert.equal(report.notices[0].code, 'claude_auto_memory_enabled');
    assert.equal(report.notices[0].severity, 'notice');
    assert.equal(report.notices[0].app, 'claude');
    assert.equal(report.notices[0].awOwned, false);
    assert.equal(report.notices[0].path, join(home, '.claude', 'settings.json'));
    const notice = formatHealthNotice(report);
    assert.equal(notice.length > 0 && notice.length <= 300, true);
    assert.match(notice, /claude_auto_memory_enabled/);
    assert.match(formatHealthText(report), /Notices \(1\):/);
    assert.match(formatHealthText(report), /claude_auto_memory_enabled/);
  }

  // 3. settings.json with autoMemoryEnabled absent or true -> notice present; applySafeFixes does NOT alter it
  for (const settingObj of [{}, { autoMemoryEnabled: true }]) {
    const { home, project, bin } = await makeSandbox(t);
    await mkdir(join(home, '.claude'), { recursive: true });
    const settingsPath = join(home, '.claude', 'settings.json');
    const awScript = join(project, 'aw-script.py');
    await copyFile(join(fixturesDir, 'x.py'), awScript);
    await writeStubExec(bin, 'python3', 'echo "Python 3.9.18"');
    await writeStubExec(bin, 'python3.12', 'echo "Python 3.12.4"');
    await writeFile(settingsPath, JSON.stringify({
      ...settingObj,
      hooks: {
        SessionStart: [{ hooks: [{ type: 'command', command: `python3 "${awScript}" # AW_HEALTH_HOOK` }] }],
      },
    }));

    const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin` };
    const report = await runHookHealth({ home, projectDir: project, env, psRunner: () => '' });
    assert.equal(report.healthy, false);
    assert.equal(report.notices.length, 1);
    assert.equal(report.notices[0].code, 'claude_auto_memory_enabled');
    assert.equal(report.summary.noticeCount, 1);

    const fixResult = await applySafeFixes(report, { env });
    assert.equal(fixResult.fixed.length, 1);
    const afterDoc = JSON.parse(await readFile(settingsPath, 'utf8'));
    if ('autoMemoryEnabled' in settingObj) {
      assert.equal(afterDoc.autoMemoryEnabled, true);
    } else {
      assert.equal('autoMemoryEnabled' in afterDoc, false);
    }
  }

  // 4. settings.json with autoMemoryEnabled: false -> no notice
  {
    const { home, project } = await makeSandbox(t);
    await mkdir(join(home, '.claude'), { recursive: true });
    await writeFile(join(home, '.claude', 'settings.json'), JSON.stringify({ autoMemoryEnabled: false }));
    const report = await runHookHealth({ home, projectDir: project, env: { HOME: home, PATH: process.env.PATH }, psRunner: () => '' });
    assert.equal(report.healthy, true);
    assert.deepEqual(report.notices, []);
    assert.equal(report.summary.noticeCount, 0);
    assert.equal(formatHealthNotice(report), '');
  }

  // 5. settings.json with invalid JSON -> invalid_json issue only, no duplicate notice
  {
    const { home, project } = await makeSandbox(t);
    await mkdir(join(home, '.claude'), { recursive: true });
    await writeFile(join(home, '.claude', 'settings.json'), '{not-valid-json');
    const report = await runHookHealth({ home, projectDir: project, env: { HOME: home, PATH: process.env.PATH }, psRunner: () => '' });
    assert.equal(report.healthy, false);
    assert.equal(report.issues.some((i) => i.code === 'invalid_json'), true);
    assert.deepEqual(report.notices, []);
  }
});

test('runHealthHookSessionStart emits claude_auto_memory_enabled user-only notice once per 24h on Claude/Codex and Antigravity', async (t) => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const { root, home, project } = await makeSandbox(t);
  await mkdir(join(home, '.claude'), { recursive: true });
  await writeFile(join(home, '.claude', 'settings.json'), JSON.stringify({}));
  const now = Date.now();

  // Claude/Codex: 1st call notifies, 2nd same-day call is silent, >24h call notifies again
  const claudeCache = join(root, 'cache-claude', 'health.json');
  const claudeFirst = await runHealthHookSessionStart({
    argv: [],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: claudeCache },
    stdinText: JSON.stringify({ session_id: 's1', hook_event_name: 'SessionStart' }),
    now,
    healthOptions: { home, projectDir: project, psRunner: () => '' },
  });
  assert.equal(claudeFirst.exitCode, 0);
  const claudeOut = JSON.parse(claudeFirst.stdout);
  assert.deepEqual(Object.keys(claudeOut), ['systemMessage']);
  assert.equal(claudeOut.additionalContext, undefined);
  assert.equal(claudeOut.hookSpecificOutput, undefined);
  assert.equal(claudeOut.systemMessage.length <= 300, true);
  assert.match(claudeOut.systemMessage, /claude_auto_memory_enabled/);

  const claudeSecond = await runHealthHookSessionStart({
    argv: [],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: claudeCache },
    stdinText: JSON.stringify({ session_id: 's1', hook_event_name: 'SessionStart' }),
    now: now + 60_000,
    healthOptions: { home, projectDir: project, psRunner: () => '' },
  });
  assert.equal(claudeSecond.exitCode, 0);
  assert.equal(claudeSecond.stdout, '');

  const claudeNextDay = await runHealthHookSessionStart({
    argv: [],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: claudeCache },
    stdinText: JSON.stringify({ session_id: 's1', hook_event_name: 'SessionStart' }),
    now: now + DAY_MS + 1000,
    healthOptions: { home, projectDir: project, psRunner: () => '' },
  });
  assert.equal(claudeNextDay.exitCode, 0);
  const claudeOut2 = JSON.parse(claudeNextDay.stdout);
  assert.match(claudeOut2.systemMessage, /claude_auto_memory_enabled/);

  // Antigravity: 1st call notifies with strict schema, 2nd same-day call is "{}\n", warm cache >24h notifies again
  const agCache = join(root, 'cache-ag', 'health.json');
  const agFirst = await runHealthHookSessionStart({
    argv: ['--antigravity'],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: agCache },
    stdinText: JSON.stringify({ conversationId: 'c1', hookEventName: 'SessionStart' }),
    now,
    healthOptions: { home, projectDir: project, psRunner: () => '' },
  });
  assert.equal(agFirst.exitCode, 0);
  const agOut = JSON.parse(agFirst.stdout);
  assert.deepEqual(Object.keys(agOut), ['injectSteps']);
  assert.equal(agOut.injectSteps.length, 1);
  assert.deepEqual(Object.keys(agOut.injectSteps[0]), ['systemMessage']);
  assert.deepEqual(Object.keys(agOut.injectSteps[0].systemMessage).sort(), ['metadata', 'systemMessage']);
  assert.equal(agOut.injectSteps[0].systemMessage.systemMessage, '');
  assert.deepEqual(Object.keys(agOut.injectSteps[0].systemMessage.metadata), ['user_markdown']);
  assert.equal(agOut.injectSteps[0].systemMessage.metadata.user_markdown.length <= 300, true);
  assert.match(agOut.injectSteps[0].systemMessage.metadata.user_markdown, /claude_auto_memory_enabled/);

  const agSecond = await runHealthHookSessionStart({
    argv: ['--antigravity'],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: agCache },
    stdinText: JSON.stringify({ conversationId: 'c1', hookEventName: 'SessionStart' }),
    now: now + 60_000,
    healthOptions: { home, projectDir: project, psRunner: () => '' },
  });
  assert.equal(agSecond.exitCode, 0);
  assert.equal(agSecond.stdout, '{}\n');

  const agNextDay = await runHealthHookSessionStart({
    argv: ['--antigravity'],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: agCache },
    stdinText: JSON.stringify({ conversationId: 'c1', hookEventName: 'SessionStart' }),
    now: now + DAY_MS + 1000,
    healthOptions: { home, projectDir: project, psRunner: () => '' },
  });
  assert.equal(agNextDay.exitCode, 0);
  const agOut2 = JSON.parse(agNextDay.stdout);
  assert.match(agOut2.injectSteps[0].systemMessage.metadata.user_markdown, /claude_auto_memory_enabled/);

  // Warm cache fast path with healthy: true and non-empty notice notifies once per 24h
  const warmCache = join(root, 'cache-warm', 'health.json');
  await mkdir(dirname(warmCache), { recursive: true });
  const warmNotice = 'AW notice: Claude auto-memory is enabled (claude_auto_memory_enabled). Run AW installer with --claude-auto-memory off to import & disable.';
  await writeFile(warmCache, JSON.stringify({
    checkedAtMs: now - 1000,
    healthy: true,
    notice: warmNotice,
    lastNotifiedAtMs: null,
  }));
  const warmFirst = await runHealthHookSessionStart({
    argv: [],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: warmCache },
    stdinText: JSON.stringify({ session_id: 's1', hook_event_name: 'SessionStart' }),
    now,
  });
  assert.equal(warmFirst.exitCode, 0);
  assert.equal(JSON.parse(warmFirst.stdout).systemMessage, warmNotice);
  const warmSecond = await runHealthHookSessionStart({
    argv: [],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: warmCache },
    stdinText: JSON.stringify({ session_id: 's1', hook_event_name: 'SessionStart' }),
    now: now + 60_000,
  });
  assert.equal(warmSecond.exitCode, 0);
  assert.equal(warmSecond.stdout, '');
});

test('runHookHealth flags unguarded external rtk hook in notices without affecting healthy or applySafeFixes', async (t) => {
  // 1. Unguarded external rtk hook -> advisory notice, healthy stays true, applySafeFixes leaves config untouched
  {
    const { home, project, bin } = await makeSandbox(t);
    await writeStubExec(bin, 'rtk', 'exit 0');
    await mkdir(join(home, '.claude'), { recursive: true });
    const settingsPath = join(home, '.claude', 'settings.json');
    const initialDoc = {
      autoMemoryEnabled: false,
      hooks: {
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'rtk hook claude' }] }],
      },
    };
    const initialRaw = `${JSON.stringify(initialDoc, null, 2)}\n`;
    await writeFile(settingsPath, initialRaw);

    const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin` };
    const report = await runHookHealth({ home, projectDir: project, env, psRunner: () => '' });
    assert.equal(report.healthy, true);
    assert.deepEqual(report.issues, []);
    const notice = report.notices.find((n) => n.code === 'unguarded_external_rtk_hook');
    assert.ok(notice, `expected unguarded_external_rtk_hook in ${JSON.stringify(report.notices)}`);
    assert.equal(notice.severity, 'notice');
    assert.equal(notice.awOwned, false);
    assert.equal(notice.app, 'claude');
    assert.equal(notice.path, settingsPath);
    assert.equal(report.summary.noticeCount, report.notices.length);

    const fixResult = await applySafeFixes(report, { env });
    assert.deepEqual(fixResult.fixed, []);
    assert.equal(await readFile(settingsPath, 'utf8'), initialRaw);
  }

  // 2. Guarded external rtk hooks and AW-owned rtk hooks do NOT emit unguarded_external_rtk_hook
  const guardedCommands = [
    'command -v rtk >/dev/null 2>&1 && rtk hook claude',
    'which rtk >/dev/null && rtk hook claude',
    'type rtk >/dev/null 2>&1 && rtk hook claude',
    'where rtk >nul 2>nul && rtk hook claude',
    'if (Get-Command rtk -ErrorAction SilentlyContinue) { & rtk hook claude }',
    'test -x /usr/local/bin/rtk && /usr/local/bin/rtk hook claude',
    'test -f /usr/local/bin/rtk && /usr/local/bin/rtk hook claude',
    '[ -x /usr/local/bin/rtk ] && /usr/local/bin/rtk hook claude',
    '[ -f /usr/local/bin/rtk ] && /usr/local/bin/rtk hook claude',
    'command -v rtk >/dev/null 2>&1 && rtk hook claude || exit 0 # AW_RTK_HOOK',
  ];
  for (const cmd of guardedCommands) {
    const { home, project, bin } = await makeSandbox(t);
    await writeStubExec(bin, 'rtk', 'exit 0');
    await mkdir(join(home, '.claude'), { recursive: true });
    await writeFile(join(home, '.claude', 'settings.json'), JSON.stringify({
      autoMemoryEnabled: false,
      hooks: {
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: cmd }] }],
      },
    }));
    const report = await runHookHealth({
      home,
      projectDir: project,
      env: { HOME: home, PATH: `${bin}:/usr/bin:/bin` },
      psRunner: () => '',
    });
    assert.equal(
      report.notices.some((n) => n.code === 'unguarded_external_rtk_hook'),
      false,
      `did not expect unguarded_external_rtk_hook for: ${cmd}`,
    );
  }
});

test('parsePsElapsedSeconds parses MM:SS, HH:MM:SS, D-HH:MM:SS and rejects invalid inputs', () => {
  assert.equal(parsePsElapsedSeconds('00:00'), 0);
  assert.equal(parsePsElapsedSeconds('05:30'), 330);
  assert.equal(parsePsElapsedSeconds('120:01'), 7201);
  assert.equal(parsePsElapsedSeconds('02:00:00'), 7200);
  assert.equal(parsePsElapsedSeconds('02:00:01'), 7201);
  assert.equal(parsePsElapsedSeconds('  1-02:03:04  '), 93784);
  assert.equal(parsePsElapsedSeconds('2-00:00:00'), 172800);

  for (const bad of ['', '   ', '-01:00', '1--02:00:00', 'abc', '10', '1:2', '1:2:3:4', '10:60', '01:60:00', '01:00:60', '1-24:00:00', null, undefined, 123]) {
    assert.equal(parsePsElapsedSeconds(bad), null, `expected null for ${String(bad)}`);
  }
});

test('detectIdleWorkerProcesses and runHookHealth detect idle claude workers on darwin/linux without killing or affecting healthy', async (t) => {
  const darwinPs = [
    // Included: >2h (03:15:20 = 11720s) and >150 MB (204800 KB = 200 MB), macOS path with spaces
    ' 12345     1    03:15:20 204800 /Users/dev/Library/Application Support/Claude/claude-code/2.1.323/claude',
    // Included: >2h (1-01:00:00 = 90000s) and >150 MB (307200 KB = 300 MB), Linux basename
    '  9876   500  1-01:00:00 307200 claude',
    // Included: boundary >7200 (120:01 = 7201s) and >153600 (153601 KB)
    ' 22222     1      120:01 153601 /usr/local/bin/claude',
    // Excluded: elapsed === 7200 (not > 7200)
    ' 33333     1    02:00:00 250000 /usr/local/bin/claude',
    // Excluded: rssKb === 153600 (not > 153600)
    ' 44444     1    02:00:01 153600 /usr/local/bin/claude',
    // Excluded: non-matching executable names
    ' 55555     1    05:00:00 400000 /Applications/Claude.app/Contents/MacOS/Claude',
    ' 55556     1    05:00:00 400000 /Applications/Claude.app/Contents/Frameworks/Claude Helper (Renderer).app/Contents/MacOS/Claude Helper (Renderer)',
    ' 55557     1    05:00:00 400000 Claude Helper',
    ' 55558     1    05:00:00 400000 /usr/local/bin/claude-helper',
    ' 55559     1    05:00:00 400000 grep claude',
  ].join('\n');

  const detectedDarwin = detectIdleWorkerProcesses({
    platform: 'darwin',
    psRunner: () => ({ status: 0, stdout: darwinPs }),
  });
  assert.deepEqual(detectedDarwin, [
    {
      pid: 9876,
      ppid: 500,
      etime: '1-01:00:00',
      elapsedSeconds: 90000,
      rssKb: 307200,
      rssMb: 300,
      app: 'claude',
      command: 'claude',
    },
    {
      pid: 12345,
      ppid: 1,
      etime: '03:15:20',
      elapsedSeconds: 11720,
      rssKb: 204800,
      rssMb: 200,
      app: 'claude',
      command: '/Users/dev/Library/Application Support/Claude/claude-code/2.1.323/claude',
    },
    {
      pid: 22222,
      ppid: 1,
      etime: '120:01',
      elapsedSeconds: 7201,
      rssKb: 153601,
      rssMb: 150,
      app: 'claude',
      command: '/usr/local/bin/claude',
    },
  ]);

  // Tie-break sort by pid asc when rssKb is equal, and accept raw string output from psRunner (linux)
  const tiePs = [
    ' 200   1 03:00:00 200000 claude',
    ' 100   1 03:00:00 200000 /opt/claude/bin/claude',
  ].join('\n');
  const detectedLinux = detectIdleWorkerProcesses({
    platform: 'linux',
    psRunner: () => tiePs,
  });
  assert.deepEqual(detectedLinux.map((p) => p.pid), [100, 200]);

  // runHookHealth integration: healthy stays true, notice emitted, applySafeFixes makes 0 changes, formatHealthText prints process details
  const { home, project } = await makeSandbox(t);
  await mkdir(join(home, '.claude'), { recursive: true });
  const settingsPath = join(home, '.claude', 'settings.json');
  const initialSettings = `${JSON.stringify({ autoMemoryEnabled: false }, null, 2)}\n`;
  await writeFile(settingsPath, initialSettings);

  const report = await runHookHealth({
    home,
    projectDir: project,
    env: { HOME: home, PATH: process.env.PATH },
    platform: 'darwin',
    psRunner: () => ({ status: 0, stdout: darwinPs }),
  });
  assert.equal(report.healthy, true);
  assert.deepEqual(report.issues, []);
  assert.equal(report.summary.idleWorkerProcessCount, 3);
  assert.equal(report.summary.noticeCount, 1);
  assert.equal(report.idleWorkerProcesses.length, 3);
  assert.equal(report.notices.length, 1);
  const idleNotice = report.notices[0];
  assert.equal(idleNotice.code, 'idle_worker_processes');
  assert.equal(idleNotice.severity, 'notice');
  assert.equal(idleNotice.app, 'claude');
  assert.equal(idleNotice.path, null);
  assert.equal(idleNotice.awOwned, false);
  assert.equal(idleNotice.count, 3);
  assert.deepEqual(idleNotice.processes, report.idleWorkerProcesses);

  const fixResult = await applySafeFixes(report, { env: { HOME: home, PATH: process.env.PATH } });
  assert.deepEqual(fixResult.fixed, []);
  assert.deepEqual(fixResult.skipped, []);
  assert.deepEqual(fixResult.backups, []);
  assert.equal(await readFile(settingsPath, 'utf8'), initialSettings);

  const text = formatHealthText(report);
  assert.match(text, /Notices \(1\):/);
  assert.match(text, /idle_worker_processes/);
  assert.match(text, /PID 9876.*1-01:00:00.*300 MB/);
  assert.match(text, /PID 12345.*03:15:20.*200 MB/);
  assert.match(text, /PID 22222.*120:01.*150 MB/);
});

test('detectIdleWorkerProcesses counts every agent CLI by argv0 and skips desktop services', () => {
  const ps = [
    // Terminal codex: the ChatGPT app's wrapper runs the binary inside CodexCLI.app.
    ' 61001     1    03:00:00 204800 /Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex resume',
    // cursor-agent: node started with exec -a, so argv0 stays cursor-agent.
    ' 61002     1    03:00:00 204800 /opt/homebrew/bin/cursor-agent --use-system-ca /opt/cursor/dist-package/index.js',
    ' 61003     1    03:00:00 204800 /opt/homebrew/Caskroom/copilot-cli/1.0.125/copilot',
    ' 61004     1    03:00:00 204800 /Applications/OpenCode.app/Contents/Resources/opencode-cli',
    ' 61005     1    03:00:00 204800 /opt/homebrew/Caskroom/antigravity-cli/1.5.27/antigravity --model x',
    // Excluded: desktop service copies.
    ' 61006     1    03:00:00 204800 /Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex app-server --listen stdio',
    ' 61007     1    03:00:00 204800 /Users/dev/Library/Application Support/ai.opencode.desktop/cli/2.5.1-arm64/opencode-cli serve --service',
    // Excluded: a CLI named only in an argument, a wrapper around claude, unrelated names.
    ' 61008     1    03:00:00 204800 vim notes/codex',
    ' 61009     1    03:00:00 204800 /Applications/Claude.app/Contents/Helpers/disclaimer --pgroup -- /x/claude.app/Contents/MacOS/claude --',
    ' 61010     1    03:00:00 204800 /usr/local/bin/codex-helper',
    ' 61011     1    03:00:00 204800 /usr/bin/node /srv/app.js',
  ].join('\n');
  const found = detectIdleWorkerProcesses({ platform: 'darwin', psRunner: () => ({ status: 0, stdout: ps }) });
  assert.deepEqual(found.map((proc) => [proc.pid, proc.app]), [
    [61001, 'codex'],
    [61002, 'cursor-agent'],
    [61003, 'copilot'],
    [61004, 'opencode'],
    [61005, 'agy'],
  ]);
});

test('classifyWorkerCommand reads the program, not its arguments', () => {
  assert.equal(classifyWorkerCommand('claude --resume abc'), 'claude');
  assert.equal(classifyWorkerCommand('/Users/dev/Library/Application Support/Claude/claude-code/2.1.323/claude --output-format stream-json'), 'claude');
  assert.equal(classifyWorkerCommand('agy'), 'agy');
  assert.equal(classifyWorkerCommand('grep claude'), null);
  assert.equal(classifyWorkerCommand('claude-helper'), null);
  assert.equal(classifyWorkerCommand('/usr/bin/vim /tmp/claude'), null);
  assert.equal(classifyWorkerCommand('/usr/bin/python3 /x/claude'), null);
  assert.equal(classifyWorkerCommand('/bin/bash /home/u/.local/bin/claude'), null);
  assert.equal(classifyWorkerCommand('bash ~/.local/bin/claude'), null);
  assert.equal(classifyWorkerCommand('/opt/antigravity/antigravity --type=renderer --lang=en'), null);
  // Claude keeps counting every claude process, whatever the subcommand.
  assert.equal(classifyWorkerCommand('claude serve'), 'claude');
});

test('detectIdleWorkerProcesses skips win32 without calling psRunner and fails open on ps errors', async (t) => {
  let called = false;
  const winResult = detectIdleWorkerProcesses({
    platform: 'win32',
    psRunner: () => {
      called = true;
      return '123 1 05:00:00 300000 claude';
    },
  });
  assert.equal(called, false);
  assert.deepEqual(winResult, []);

  assert.deepEqual(detectIdleWorkerProcesses({
    platform: 'darwin',
    psRunner: () => { throw new Error('ps unavailable'); },
  }), []);
  assert.deepEqual(detectIdleWorkerProcesses({
    platform: 'linux',
    psRunner: () => ({ status: 1, stdout: '' }),
  }), []);
  assert.deepEqual(detectIdleWorkerProcesses({
    platform: 'darwin',
    psRunner: () => ({ status: null, stdout: '', error: new Error('ENOENT') }),
  }), []);
  assert.deepEqual(detectIdleWorkerProcesses({
    platform: 'darwin',
    psRunner: () => null,
  }), []);

  const { home, project } = await makeSandbox(t);
  const winReport = await runHookHealth({
    home,
    projectDir: project,
    env: { HOME: home, PATH: process.env.PATH },
    platform: 'win32',
    psRunner: () => {
      called = true;
      return '123 1 05:00:00 300000 claude';
    },
  });
  assert.equal(called, false);
  assert.equal(winReport.healthy, true);
  assert.equal(winReport.summary.idleWorkerProcessCount, 0);
  assert.deepEqual(winReport.idleWorkerProcesses, []);
});

test('runHealthHookSessionStart emits idle_worker_processes user-only notice once per 24h on Claude/Codex and Antigravity', async (t) => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const { root, home, project } = await makeSandbox(t);
  await mkdir(join(home, '.claude'), { recursive: true });
  await writeFile(join(home, '.claude', 'settings.json'), JSON.stringify({ autoMemoryEnabled: false }));
  const now = Date.now();
  const psRunner = () => ({ status: 0, stdout: ' 12345 1 03:15:20 204800 /usr/local/bin/claude\n' });
  const healthOptions = { home, projectDir: project, platform: 'darwin', psRunner };

  // Claude/Codex: 1st call notifies, 2nd same-day call is silent, >24h call notifies again
  const claudeCache = join(root, 'cache-idle-claude', 'health.json');
  const claudeFirst = await runHealthHookSessionStart({
    argv: [],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: claudeCache },
    stdinText: JSON.stringify({ session_id: 's1', hook_event_name: 'SessionStart' }),
    now,
    healthOptions,
  });
  assert.equal(claudeFirst.exitCode, 0);
  const claudeOut = JSON.parse(claudeFirst.stdout);
  assert.deepEqual(Object.keys(claudeOut), ['systemMessage']);
  assert.equal(claudeOut.additionalContext, undefined);
  assert.equal(claudeOut.hookSpecificOutput, undefined);
  assert.equal(claudeOut.systemMessage.length > 0 && claudeOut.systemMessage.length <= 300, true);
  assert.match(claudeOut.systemMessage, /idle_worker_processes/);

  const claudeSecond = await runHealthHookSessionStart({
    argv: [],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: claudeCache },
    stdinText: JSON.stringify({ session_id: 's1', hook_event_name: 'SessionStart' }),
    now: now + 60_000,
    healthOptions,
  });
  assert.equal(claudeSecond.exitCode, 0);
  assert.equal(claudeSecond.stdout, '');

  const claudeNextDay = await runHealthHookSessionStart({
    argv: [],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: claudeCache },
    stdinText: JSON.stringify({ session_id: 's1', hook_event_name: 'SessionStart' }),
    now: now + DAY_MS + 1000,
    healthOptions,
  });
  assert.equal(claudeNextDay.exitCode, 0);
  assert.match(JSON.parse(claudeNextDay.stdout).systemMessage, /idle_worker_processes/);

  // Antigravity: strict schema, <=300-char user_markdown once per 24h
  const agCache = join(root, 'cache-idle-ag', 'health.json');
  const agFirst = await runHealthHookSessionStart({
    argv: ['--antigravity'],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: agCache },
    stdinText: JSON.stringify({ conversationId: 'c1', hookEventName: 'SessionStart' }),
    now,
    healthOptions,
  });
  assert.equal(agFirst.exitCode, 0);
  const agOut = JSON.parse(agFirst.stdout);
  assert.deepEqual(Object.keys(agOut), ['injectSteps']);
  assert.equal(agOut.injectSteps.length, 1);
  assert.deepEqual(Object.keys(agOut.injectSteps[0]), ['systemMessage']);
  assert.deepEqual(Object.keys(agOut.injectSteps[0].systemMessage).sort(), ['metadata', 'systemMessage']);
  assert.equal(agOut.injectSteps[0].systemMessage.systemMessage, '');
  assert.deepEqual(Object.keys(agOut.injectSteps[0].systemMessage.metadata), ['user_markdown']);
  const userMd = agOut.injectSteps[0].systemMessage.metadata.user_markdown;
  assert.equal(userMd.length > 0 && userMd.length <= 300, true);
  assert.match(userMd, /idle_worker_processes/);

  const agSecond = await runHealthHookSessionStart({
    argv: ['--antigravity'],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: agCache },
    stdinText: JSON.stringify({ conversationId: 'c1', hookEventName: 'SessionStart' }),
    now: now + 60_000,
    healthOptions,
  });
  assert.equal(agSecond.exitCode, 0);
  assert.equal(agSecond.stdout, '{}\n');

  const agNextDay = await runHealthHookSessionStart({
    argv: ['--antigravity'],
    env: { HOME: home, AW_HEALTH_CACHE_PATH: agCache },
    stdinText: JSON.stringify({ conversationId: 'c1', hookEventName: 'SessionStart' }),
    now: now + DAY_MS + 1000,
    healthOptions,
  });
  assert.equal(agNextDay.exitCode, 0);
  assert.match(JSON.parse(agNextDay.stdout).injectSteps[0].systemMessage.metadata.user_markdown, /idle_worker_processes/);
});

test('runHookHealth + applySafeFixes detects broken Cellar Node path in Antigravity aw-skill-nudge and rewrites both occurrences to stableNodePath', { skip: process.platform === 'win32' }, async (t) => {
  const { home, project, bin } = await makeSandbox(t);
  const stableDir = join(bin, 'stable-node');
  await mkdir(stableDir, { recursive: true });
  const stableNode = join(stableDir, 'node');
  await symlink(process.execPath, stableNode);

  const env = { ...process.env, HOME: home, PATH: `${stableDir}:/usr/bin:/bin` };
  const expectedStable = stableNodePath({ env });
  assert.equal(expectedStable, stableNode);

  const geminiDir = join(home, '.gemini', 'config');
  await mkdir(geminiDir, { recursive: true });
  const hooksPath = join(geminiDir, 'hooks.json');
  const brokenCellarNode = join(home, 'opt', 'homebrew', 'Cellar', 'node', '23.7.0', 'bin', 'node');
  const brokenCmd = antigravityNudgeCommand(NUDGE_HOOK_PATH, {
    platform: 'darwin',
    runtime: brokenCellarNode,
  });
  assert.equal(brokenCmd.split(brokenCellarNode).length - 1, 2);

  const seeded = mergeAntigravityNudgeHook(
    { 'user-custom': { PostInvocation: [{ type: 'command', command: 'echo keep', timeout: 5 }] } },
    brokenCmd,
  );
  await writeFile(hooksPath, `${JSON.stringify(seeded, null, 2)}\n`, 'utf8');

  const report = await runHookHealth({ home, projectDir: project, env, psRunner: () => '' });
  assert.equal(report.healthy, false);
  const cellarIssues = report.issues.filter(
    (issue) => issue.app === 'antigravity' && issue.code === 'missing_interpreter' && issue.details?.interpreter === brokenCellarNode,
  );
  assert.equal(cellarIssues.length, 2, `expected 2 missing_interpreter issues, got ${JSON.stringify(report.issues)}`);
  assert.ok(cellarIssues.every((issue) => issue.awOwned === true));

  const fixResult = await applySafeFixes(report, { home, projectDir: project, env });
  assert.ok(fixResult.fixed.length >= 1, JSON.stringify(fixResult));
  assert.equal(fixResult.backups.length, 1);

  const after = JSON.parse(await readFile(hooksPath, 'utf8'));
  assert.deepEqual(after['user-custom'], seeded['user-custom']);
  const fixedCommands = [
    after['aw-skill-nudge'].PostToolUse[0].hooks[0].command,
    after['aw-skill-nudge'].PostInvocation[0].command,
  ];
  for (const cmd of fixedCommands) {
    assert.doesNotMatch(cmd, /\/Cellar\/node\/23\.7\.0\/bin\/node/);
    assert.equal(cmd.split(expectedStable).length - 1, 2, `expected 2 occurrences of ${expectedStable} in ${cmd}`);
  }

  const recheck = await runHookHealth({ home, projectDir: project, env, psRunner: () => '' });
  assert.equal(recheck.healthy, true, JSON.stringify(recheck.issues));
  assert.deepEqual(recheck.issues, []);
});

test('hook-health validates all 21 Cursor events, discovers user/project .cursor/hooks.json, and fixes broken Cellar Node in Cursor', { skip: process.platform === 'win32' }, async (t) => {
  const expectedCursorEvents = [
    'sessionStart', 'sessionEnd', 'beforeSubmitPrompt', 'preToolUse', 'postToolUse',
    'postToolUseFailure', 'preCompact', 'subagentStart', 'subagentStop', 'stop',
    'beforeShellExecution', 'afterShellExecution', 'beforeMCPExecution', 'afterMCPExecution',
    'beforeReadFile', 'afterFileEdit', 'beforeTabFileRead', 'afterTabFileEdit',
    'afterAgentResponse', 'afterAgentThought', 'workspaceOpen',
  ];
  assert.equal(VALID_EVENTS.cursor instanceof Set, true);
  assert.equal(VALID_EVENTS.cursor.size, 21);
  for (const ev of expectedCursorEvents) {
    assert.equal(VALID_EVENTS.cursor.has(ev), true, `missing Cursor event ${ev}`);
  }

  const { home, project, bin } = await makeSandbox(t);
  const stableDir = join(bin, 'stable-node');
  await mkdir(stableDir, { recursive: true });
  const stableNode = join(stableDir, 'node');
  await symlink(process.execPath, stableNode);
  const env = { ...process.env, HOME: home, AW_HOME: home, PATH: `${stableDir}:/usr/bin:/bin` };
  const expectedStable = stableNodePath({ env });
  assert.equal(expectedStable, stableNode);

  await mkdir(join(home, '.cursor'), { recursive: true });
  await mkdir(join(project, '.cursor'), { recursive: true });
  const userCursorPath = join(home, '.cursor', 'hooks.json');
  const projectCursorPath = join(project, '.cursor', 'hooks.json');
  const brokenCellarNode = join(home, 'opt', 'homebrew', 'Cellar', 'node', '23.7.0', 'bin', 'node');
  const awMemoryCli = join(repo, 'scripts', 'aw-memory.mjs');

  await writeFile(userCursorPath, JSON.stringify({
    version: 1,
    hooks: {
      sessionStart: [{
        command: `[ -f '${awMemoryCli}' ] && [ -x '${brokenCellarNode}' ] || { printf '%s\\n' '{}'; exit 0; }; '${brokenCellarNode}' '${awMemoryCli}' hook session-start --cursor-user || { printf '%s\\n' '{}'; exit 0; } # AW_CURSOR_USER_MEMORY_HOOK`,
        timeout: 10,
      }],
      BogusCursorEvent: [{ command: 'echo ok', timeout: 5 }],
    },
  }, null, 2), 'utf8');

  await writeFile(projectCursorPath, JSON.stringify({
    version: 1,
    hooks: {
      preToolUse: [{ matcher: 'Shell', command: `node ${join(project, 'missing-cursor.mjs')}`, timeout: 10 }],
    },
  }, null, 2), 'utf8');

  const discovered = await discoverHookConfigs({ home, projectDir: project, env });
  assert.equal(discovered.some((c) => c.app === 'cursor' && c.scope === 'user' && c.path === userCursorPath), true);
  assert.equal(discovered.some((c) => c.app === 'cursor' && c.scope === 'project' && c.path === projectCursorPath), true);

  const report = await runHookHealth({ home, projectDir: project, env, psRunner: () => '' });
  assert.equal(report.healthy, false);
  assert.equal(report.issues.some((i) => i.app === 'cursor' && i.code === 'invalid_event' && i.event === 'BogusCursorEvent'), true);
  assert.equal(report.issues.some((i) => i.app === 'cursor' && i.code === 'missing_script' && i.path === projectCursorPath), true);
  const cellarIssue = report.issues.find((i) => i.app === 'cursor' && i.code === 'missing_interpreter' && i.details?.interpreter === brokenCellarNode);
  assert.ok(cellarIssue, `expected Cursor Cellar Node issue, got: ${JSON.stringify(report.issues)}`);
  assert.equal(cellarIssue.awOwned, true);

  const fixResult = await applySafeFixes(report, { home, projectDir: project, env });
  assert.ok(fixResult.fixed.some((f) => f.path === userCursorPath && f.code === 'missing_interpreter'));
  const fixedUser = JSON.parse(await readFile(userCursorPath, 'utf8'));
  const fixedCmd = fixedUser.hooks.sessionStart[0].command;
  assert.doesNotMatch(fixedCmd, /\/Cellar\/node\/23\.7\.0\/bin\/node/);
  assert.equal(fixedCmd.split(expectedStable).length - 1, 2);
});

test('hook-health parses PowerShell Copilot memory/RTK commands, validates PascalCase Copilot events, and discovers COPILOT_HOOKS_PATH overrides', async (t) => {
  const { home, project } = await makeSandbox(t);
  const winUserSettings = join(home, 'win-copilot-hooks.json');
  const winBin = 'C:\\Users\\dev\\aw-memory.mjs';
  await applyUserHooks({
    action: 'install',
    target: 'copilot',
    settingsPath: winUserSettings,
    bin: winBin,
    platform: 'win32',
    env: { HOME: home },
    home,
  });
  const winDoc = JSON.parse(await readFile(winUserSettings, 'utf8'));
  const psUserParsed = parseHookCommand(winDoc.hooks.sessionStart[0].powershell, { home, projectDir: project });
  assert.equal(psUserParsed.interpreter, 'node');
  assert.equal(psUserParsed.scriptPath, winBin);

  const psProjParsed = parseHookCommand(copilotProjectCommand('pre-tool-use', { shell: 'powershell' }), { home, projectDir: project });
  assert.equal(psProjParsed.interpreter, null);
  assert.equal(psProjParsed.scriptPath, null);

  const psRtkParsed = parseHookCommand(copilotRtkEntry({ platform: 'win32' }).powershell, { home, projectDir: project });
  assert.equal(psRtkParsed.interpreter, 'rtk');
  assert.equal(psRtkParsed.scriptPath, null);

  const psGenericParsed = parseHookCommand("& 'C:\\Python312\\python.exe' 'C:\\scripts\\check.py'", { home, projectDir: project });
  assert.equal(psGenericParsed.interpreter, 'C:\\Python312\\python.exe');
  assert.equal(psGenericParsed.scriptPath, 'C:\\scripts\\check.py');

  // VS Code Copilot PascalCase event names pass VALID_EVENTS.copilot, while COPILOT_HOOKS_PATH / AW_COPILOT_USER_SETTINGS / MNEMA_COPILOT_USER_SETTINGS are discovered and deduped
  const customDir = join(home, 'custom-copilot');
  await mkdir(customDir, { recursive: true });
  await mkdir(join(home, '.copilot', 'hooks'), { recursive: true });
  const overridePath = join(customDir, 'aw-hooks.json');
  const defaultHooksPath = join(home, '.copilot', 'hooks', 'aw-hooks.json');
  const mnemaOverridePath = join(customDir, 'mnema-hooks.json');

  await writeFile(overridePath, JSON.stringify({
    version: 1,
    hooks: {
      SessionStart: [{ type: 'command', bash: 'echo ok' }],
      UserPromptSubmit: [{ type: 'command', bash: 'echo ok' }],
      PreToolUse: [{ type: 'command', bash: 'echo ok' }],
      PostToolUse: [{ type: 'command', bash: 'echo ok' }],
      Stop: [{ type: 'command', bash: 'echo ok' }],
      SessionEnd: [{ type: 'command', bash: 'echo ok' }],
    },
  }));
  await writeFile(defaultHooksPath, JSON.stringify({
    version: 1,
    hooks: {
      sessionStart: [{ type: 'command', bash: 'echo ok' }],
    },
  }));
  await writeFile(mnemaOverridePath, JSON.stringify({
    version: 1,
    hooks: {
      BogusPascalEvent: [{ type: 'command', bash: 'echo bad' }],
    },
  }));

  const env = {
    HOME: home,
    AW_HOME: home,
    PATH: '/usr/bin:/bin',
    AW_COPILOT_USER_SETTINGS: defaultHooksPath, // should deduplicate with ~/.copilot/hooks/aw-hooks.json
    MNEMA_COPILOT_USER_SETTINGS: mnemaOverridePath,
    COPILOT_HOOKS_PATH: overridePath,
  };
  const discovered = await discoverHookConfigs({ home, projectDir: project, env });
  const copilotPaths = discovered.filter((c) => c.app === 'copilot').map((c) => c.path);
  assert.equal(copilotPaths.filter((p) => p === defaultHooksPath).length, 1);
  assert.equal(copilotPaths.includes(overridePath), true);
  assert.equal(copilotPaths.includes(mnemaOverridePath), true);

  const report = await runHookHealth({ home, projectDir: project, env, psRunner: () => '' });
  assert.equal(report.issues.some((i) => i.path === overridePath && i.code === 'invalid_event'), false);
  assert.equal(report.issues.some((i) => i.path === mnemaOverridePath && i.code === 'invalid_event' && i.event === 'BogusPascalEvent'), true);
  for (const ev of ['SessionStart', 'SessionEnd', 'UserPromptSubmit', 'UserPromptTransformed', 'PreToolUse', 'PostToolUse', 'PreCompact', 'SubagentStart', 'SubagentStop', 'Stop', 'ErrorOccurred']) {
    assert.equal(VALID_EVENTS.copilot.has(ev), true, `missing PascalCase event ${ev}`);
  }
});

test('hook-health discovers and validates OpenCode user/project plugins and repairs broken/Cellar NODE_BIN with plugins/ backup', { skip: process.platform === 'win32' }, async (t) => {
  const { home, project, bin } = await makeSandbox(t);
  const stableDir = join(bin, 'stable-node');
  await mkdir(stableDir, { recursive: true });
  const stableNode = join(stableDir, 'node');
  await symlink(process.execPath, stableNode);
  const env = { ...process.env, HOME: home, AW_HOME: home, PATH: `${stableDir}:/usr/bin:/bin` };
  const expectedStable = stableNodePath({ env });
  assert.equal(expectedStable, stableNode);

  const awMemoryCli = join(repo, 'scripts', 'aw-memory.mjs');
  const userPlugin = opencodeUserPluginDir(env, home);
  const projPlugin = join(project, '.opencode', 'plugins', 'aw-memory');

  // 1. Valid user + project OpenCode plugins pass cleanly
  await applyUserHooks({ action: 'install', target: 'opencode', bin: awMemoryCli, env, home });
  await applyHooks(project, { action: 'install', targets: ['opencode'] });

  const discovered = await discoverHookConfigs({ home, projectDir: project, env });
  assert.equal(discovered.some((c) => c.app === 'opencode' && c.scope === 'user' && c.path === userPlugin), true);
  assert.equal(discovered.some((c) => c.app === 'opencode' && c.scope === 'project' && c.path === projPlugin), true);

  const healthy = await runHookHealth({ home, projectDir: project, env, psRunner: () => '' });
  assert.equal(healthy.issues.some((i) => i.app === 'opencode'), false, JSON.stringify(healthy.issues));

  // 2. Broken Cellar Node path (even if symlink exists) is flagged as missing_interpreter (awOwned: true) and repaired by applySafeFixes
  const cellarNodeDir = join(home, 'opt', 'homebrew', 'Cellar', 'node', '23.7.0', 'bin');
  await mkdir(cellarNodeDir, { recursive: true });
  const cellarNode = join(cellarNodeDir, 'node');
  await symlink(process.execPath, cellarNode);
  await writeFile(join(userPlugin, 'index.mjs'), renderOpenCodePluginIndex({
    bin: awMemoryCli,
    user: true,
    env,
    runtime: cellarNode,
  }), 'utf8');

  const cellarReport = await runHookHealth({ home, projectDir: project, env, psRunner: () => '' });
  const cellarIssue = cellarReport.issues.find((i) => i.app === 'opencode' && i.code === 'missing_interpreter' && i.details?.interpreter === cellarNode);
  assert.ok(cellarIssue, `expected OpenCode Cellar issue, got: ${JSON.stringify(cellarReport.issues)}`);
  assert.equal(cellarIssue.awOwned, true);

  const fixCellar = await applySafeFixes(cellarReport, { home, projectDir: project, env });
  assert.ok(fixCellar.fixed.some((f) => f.path === join(userPlugin, 'index.mjs') && f.action === 'pinned_interpreter'));
  const parentFiles = await readdir(dirname(userPlugin));
  assert.ok(parentFiles.some((f) => f.startsWith('aw-memory-index.mjs.aw-backup-')));
  const userPluginFiles = await readdir(userPlugin);
  assert.deepEqual(userPluginFiles.sort(), ['index.mjs', 'package.json']);
  const fixedIdx = await readFile(join(userPlugin, 'index.mjs'), 'utf8');
  assert.ok(fixedIdx.includes(`const NODE_BIN = ${JSON.stringify(expectedStable)};`));

  // 3. Too-old Node version is flagged as interpreter_too_old (awOwned: true) and repaired
  const oldNode = join(bin, 'node');
  await writeFile(oldNode, '#!/bin/sh\necho "v20.11.0"\n', 'utf8');
  await chmod(oldNode, 0o755);
  await writeFile(join(userPlugin, 'index.mjs'), renderOpenCodePluginIndex({
    bin: awMemoryCli,
    user: true,
    env,
    runtime: oldNode,
  }), 'utf8');

  const oldReport = await runHookHealth({ home, projectDir: project, env, psRunner: () => '' });
  const oldIssue = oldReport.issues.find((i) => i.app === 'opencode' && i.code === 'interpreter_too_old');
  assert.ok(oldIssue, `expected interpreter_too_old, got: ${JSON.stringify(oldReport.issues)}`);
  assert.equal(oldIssue.awOwned, true);

  const fixOld = await applySafeFixes(oldReport, { home, projectDir: project, env });
  assert.ok(fixOld.fixed.some((f) => f.path === join(userPlugin, 'index.mjs') && f.code === 'interpreter_too_old'));

  // 4. Missing CLI_BIN, missing define({ id }), and invalid package.json exports emit awOwned: true issues
  await writeFile(join(userPlugin, 'package.json'), JSON.stringify({ name: 'aw-memory-opencode-plugin', type: 'module', exports: {} }), 'utf8');
  await writeFile(join(userPlugin, 'index.mjs'), renderOpenCodePluginIndex({
    bin: join(home, 'missing-aw-memory.mjs'),
    user: true,
    env,
    runtime: expectedStable,
  }).replace(/id:\s*"aw-memory",\s*/, ''), 'utf8');

  const brokenReport = await runHookHealth({ home, projectDir: project, env, psRunner: () => '' });
  const ocIssues = brokenReport.issues.filter((i) => i.app === 'opencode');
  assert.ok(ocIssues.some((i) => i.code === 'invalid_json' && i.awOwned === true));
  assert.ok(ocIssues.some((i) => i.code === 'missing_script' && i.awOwned === true));

  // Missing index.mjs emits missing_script
  await rm(join(projPlugin, 'index.mjs'));
  await writeFile(join(projPlugin, 'package.json'), renderOpenCodePluginPackageJson(), 'utf8');
  const missingIdxReport = await runHookHealth({ home, projectDir: project, env, psRunner: () => '' });
  assert.ok(missingIdxReport.issues.some((i) => i.app === 'opencode' && i.path === join(projPlugin, 'index.mjs') && i.code === 'missing_script' && i.awOwned === true));

  // 5. Versioned Cellar formula (node@22), JSONC in opencode.json, and '$' in resolved NODE_BIN path
  await rm(projPlugin, { recursive: true, force: true });
  await writeFile(join(dirname(dirname(userPlugin)), 'opencode.json'), '{\n  // jsonc comment\n  "plugin": [],\n}\n', 'utf8');
  const cellar22Path = '/opt/homebrew/Cellar/node@22/22.15.0/bin/node';
  const dollarDir = join(bin, 'node$1dir');
  await mkdir(dollarDir, { recursive: true });
  const dollarNode = join(dollarDir, 'node');
  await symlink(process.execPath, dollarNode);
  const dollarEnv = { ...env, PATH: `${dollarDir}:/usr/bin:/bin` };

  await writeFile(join(userPlugin, 'package.json'), renderOpenCodePluginPackageJson(), 'utf8');
  await writeFile(join(userPlugin, 'index.mjs'), renderOpenCodePluginIndex({
    bin: awMemoryCli,
    user: true,
    env: dollarEnv,
    runtime: cellar22Path,
  }), 'utf8');

  const cellar22Report = await runHookHealth({ home, projectDir: project, env: dollarEnv, psRunner: () => '' });
  assert.equal(cellar22Report.issues.some((i) => i.app === 'opencode' && i.path.endsWith('opencode.json')), false);
  const cellar22Issue = cellar22Report.issues.find(
    (i) => i.app === 'opencode' && i.code === 'missing_interpreter' && i.details?.interpreter === cellar22Path,
  );
  assert.ok(cellar22Issue, `expected Cellar node@22 issue, got: ${JSON.stringify(cellar22Report.issues)}`);
  assert.equal(cellar22Issue.details?.cellarPath, true);

  const fixDollar = await applySafeFixes(cellar22Report, { home, projectDir: project, env: dollarEnv });
  assert.ok(fixDollar.fixed.some((f) => f.path === join(userPlugin, 'index.mjs') && f.action === 'pinned_interpreter'));
  const fixedDollarIdx = await readFile(join(userPlugin, 'index.mjs'), 'utf8');
  assert.ok(fixedDollarIdx.includes(`const NODE_BIN = ${JSON.stringify(dollarNode)};`));
});

test('hook-health flags empty OpenCode plugins/aw-memory directory while allowing standalone rtk.json', async (t) => {
  const { home, project, bin } = await makeSandbox(t);
  await writeStubExec(bin, 'rtk', 'echo "rtk 0.25.0"');
  const env = {
    HOME: home,
    AW_HOME: home,
    OPENCODE_CONFIG_DIR: '',
    AW_OPENCODE_CONFIG_DIR: '',
    MNEMA_OPENCODE_CONFIG_DIR: '',
    XDG_CONFIG_HOME: '',
    PATH: `${bin}:/usr/bin:/bin`,
  };
  const emptyPluginDir = opencodeUserPluginDir(env, home);
  await mkdir(emptyPluginDir, { recursive: true });

  const emptyReport = await runHookHealth({ home, projectDir: project, env, psRunner: () => '' });
  const ocIssues = emptyReport.issues.filter((i) => i.app === 'opencode');
  assert.ok(
    ocIssues.some((i) => i.code === 'invalid_json' && i.path === join(emptyPluginDir, 'package.json') && i.awOwned === true),
    `expected invalid_json for missing package.json, got: ${JSON.stringify(ocIssues)}`,
  );
  assert.ok(
    ocIssues.some((i) => i.code === 'missing_script' && i.path === join(emptyPluginDir, 'index.mjs') && i.awOwned === true),
    `expected missing_script for missing index.mjs, got: ${JSON.stringify(ocIssues)}`,
  );

  // Standalone rtk.json (installed via --rtk without memory plugin) passes cleanly.
  await writeFile(
    join(emptyPluginDir, OPENCODE_RTK_CONFIG_FILENAME),
    `${JSON.stringify({ enabled: true, marker: RTK_MARKER }, null, 2)}\n`,
    'utf8',
  );
  const rtkOnlyReport = await runHookHealth({ home, projectDir: project, env, psRunner: () => '' });
  assert.equal(rtkOnlyReport.healthy, true, `expected standalone rtk.json to pass, got: ${JSON.stringify(rtkOnlyReport.issues)}`);
});

test('discoverHookConfigs and runHookHealth honor XDG_CONFIG_HOME for OpenCode when AW_HOME is unset or equals HOME', async (t) => {
  const { home, project, bin } = await makeSandbox(t);
  await writeStubExec(bin, 'rtk', 'echo "rtk 0.25.0"');
  const xdgConfig = join(home, 'custom-xdg');
  const xdgPluginDir = join(xdgConfig, 'opencode', 'plugins', 'aw-memory');
  await mkdir(xdgPluginDir, { recursive: true });
  await writeFile(
    join(xdgPluginDir, OPENCODE_RTK_CONFIG_FILENAME),
    `${JSON.stringify({ enabled: true, marker: RTK_MARKER }, null, 2)}\n`,
    'utf8',
  );

  for (const awHomeVal of [undefined, '', home]) {
    const env = {
      HOME: home,
      XDG_CONFIG_HOME: xdgConfig,
      OPENCODE_CONFIG_DIR: '',
      AW_OPENCODE_CONFIG_DIR: '',
      MNEMA_OPENCODE_CONFIG_DIR: '',
      PATH: `${bin}:/usr/bin:/bin`,
    };
    if (awHomeVal !== undefined) env.AW_HOME = awHomeVal;

    const configs = await discoverHookConfigs({ projectDir: project, env });
    assert.equal(
      configs.some((c) => c.app === 'opencode' && c.scope === 'user' && c.path === xdgPluginDir),
      true,
      `expected XDG_CONFIG_HOME OpenCode plugin discovery for AW_HOME=${JSON.stringify(awHomeVal)}`,
    );
    const report = await runHookHealth({ projectDir: project, env, psRunner: () => '' });
    assert.equal(report.healthy, true, `expected healthy report, got: ${JSON.stringify(report.issues)}`);
  }
});

test('discoverHookConfigs honors explicit arg -> MNEMA_* -> AW_* -> legacy env -> default precedence across Claude, Codex, Cursor, and Antigravity', async (t) => {
  const { home, project } = await makeSandbox(t);
  const paths = {
    claude: {
      explicit: join(home, 'overrides', 'claude-explicit.json'),
      mnema: join(home, 'overrides', 'claude-mnema.json'),
      aw: join(home, 'overrides', 'claude-aw.json'),
      def: join(home, '.claude', 'settings.json'),
    },
    codex: {
      explicit: join(home, 'overrides', 'codex-explicit.json'),
      mnema: join(home, 'overrides', 'codex-mnema.json'),
      aw: join(home, 'overrides', 'codex-aw.json'),
      def: join(home, '.codex', 'hooks.json'),
    },
    cursor: {
      explicit: join(home, 'overrides', 'cursor-explicit.json'),
      mnema: join(home, 'overrides', 'cursor-mnema.json'),
      aw: join(home, 'overrides', 'cursor-aw.json'),
      legacy: join(home, 'overrides', 'cursor-legacy.json'),
      def: join(home, '.cursor', 'hooks.json'),
    },
    antigravity: {
      explicit: join(home, 'overrides', 'agy-explicit.json'),
      mnema: join(home, 'overrides', 'agy-mnema.json'),
      aw: join(home, 'overrides', 'agy-aw.json'),
      def: join(home, '.gemini', 'config', 'hooks.json'),
    },
  };
  for (const appPaths of Object.values(paths)) {
    for (const filePath of Object.values(appPaths)) {
      await mkdir(dirname(filePath), { recursive: true });
      await writeFile(filePath, '{"hooks":{}}\n', 'utf8');
    }
  }

  const baseEnv = {
    HOME: home,
    AW_HOME: home,
    CODEX_HOME: '',
    GEMINI_CONFIG_DIR: '',
    OPENCODE_CONFIG_DIR: '',
    AW_OPENCODE_CONFIG_DIR: '',
    MNEMA_OPENCODE_CONFIG_DIR: '',
    XDG_CONFIG_HOME: '',
    PATH: '/usr/bin:/bin',
  };

  // 1. Explicit args beat MNEMA_*, AW_*, legacy, and default.
  const allEnv = {
    ...baseEnv,
    MNEMA_USER_SETTINGS: paths.claude.mnema,
    AW_USER_SETTINGS: paths.claude.aw,
    MNEMA_CODEX_USER_SETTINGS: paths.codex.mnema,
    AW_CODEX_USER_SETTINGS: paths.codex.aw,
    MNEMA_CURSOR_USER_SETTINGS: paths.cursor.mnema,
    AW_CURSOR_USER_SETTINGS: paths.cursor.aw,
    CURSOR_HOOKS_PATH: paths.cursor.legacy,
    MNEMA_ANTIGRAVITY_USER_SETTINGS: paths.antigravity.mnema,
    AW_ANTIGRAVITY_USER_SETTINGS: paths.antigravity.aw,
  };
  const explicitRes = await discoverHookConfigs({
    home,
    projectDir: project,
    env: allEnv,
    claudeSettingsPath: paths.claude.explicit,
    codexHooksPath: paths.codex.explicit,
    cursorHooksPath: paths.cursor.explicit,
    antigravityHooksPath: paths.antigravity.explicit,
  });
  for (const app of ['claude', 'codex', 'cursor', 'antigravity']) {
    assert.equal(explicitRes.find((c) => c.app === app && c.scope === 'user')?.path, paths[app].explicit);
  }

  // 2. MNEMA_* beats AW_*, legacy, and default.
  const mnemaRes = await discoverHookConfigs({ home, projectDir: project, env: allEnv });
  for (const app of ['claude', 'codex', 'cursor', 'antigravity']) {
    assert.equal(mnemaRes.find((c) => c.app === app && c.scope === 'user')?.path, paths[app].mnema);
  }

  // 3. AW_* beats legacy and default.
  const awEnv = {
    ...baseEnv,
    AW_USER_SETTINGS: paths.claude.aw,
    AW_CODEX_USER_SETTINGS: paths.codex.aw,
    AW_CURSOR_USER_SETTINGS: paths.cursor.aw,
    CURSOR_HOOKS_PATH: paths.cursor.legacy,
    AW_ANTIGRAVITY_USER_SETTINGS: paths.antigravity.aw,
  };
  const awRes = await discoverHookConfigs({ home, projectDir: project, env: awEnv });
  for (const app of ['claude', 'codex', 'cursor', 'antigravity']) {
    assert.equal(awRes.find((c) => c.app === app && c.scope === 'user')?.path, paths[app].aw);
  }

  // 4. Legacy CURSOR_HOOKS_PATH beats default.
  const legacyRes = await discoverHookConfigs({
    home,
    projectDir: project,
    env: { ...baseEnv, CURSOR_HOOKS_PATH: paths.cursor.legacy },
  });
  assert.equal(legacyRes.find((c) => c.app === 'cursor' && c.scope === 'user')?.path, paths.cursor.legacy);
});

test('runHookHealth passes across all 6 apps installed under AW_HOME !== HOME', { skip: process.platform === 'win32' }, async (t) => {
  const { root, home: realHome, project, bin } = await makeSandbox(t);
  const awHome = join(root, 'aw-home');
  await mkdir(awHome, { recursive: true });

  const stableDir = join(bin, 'stable-node');
  await mkdir(stableDir, { recursive: true });
  const stableNode = join(stableDir, 'node');
  await symlink(process.execPath, stableNode);
  await writeStubExec(stableDir, 'rtk', 'if [ "$1" = "--version" ]; then echo "rtk 0.25.0"; else echo \'{"continue":true,"permission":"allow"}\'; fi');

  // Canary broken file in HOME to prove AW_HOME isolation.
  await mkdir(join(realHome, '.claude'), { recursive: true });
  await writeFile(join(realHome, '.claude', 'settings.json'), '{corrupt json', 'utf8');

  const env = {
    HOME: realHome,
    AW_HOME: awHome,
    CODEX_HOME: '',
    GEMINI_CONFIG_DIR: '',
    OPENCODE_CONFIG_DIR: '',
    AW_OPENCODE_CONFIG_DIR: '',
    MNEMA_OPENCODE_CONFIG_DIR: '',
    XDG_CONFIG_HOME: '',
    PATH: `${stableDir}:/usr/bin:/bin`,
  };

  const awMemoryCli = join(repo, 'scripts', 'aw-memory.mjs');
  for (const target of ['claude', 'codex', 'antigravity', 'cursor', 'copilot', 'opencode']) {
    const res = await applyUserHooks({ action: 'install', target, bin: awMemoryCli, env });
    assert.equal(res.ok, true, `memory hooks failed for ${target}: ${JSON.stringify(res)}`);
  }

  const claudeSettings = join(awHome, '.claude', 'settings.json');
  const codexHooks = join(awHome, '.codex', 'hooks.json');
  const agyHooks = join(awHome, '.gemini', 'config', 'hooks.json');
  const cursorHooks = join(awHome, '.cursor', 'hooks.json');
  const copilotHooks = join(awHome, '.copilot', 'hooks', 'aw-hooks.json');
  const opencodeDir = join(awHome, '.config', 'opencode');

  for (const args of [
    ['hooks', 'install', '--user', '--settings', claudeSettings],
    ['hooks', 'install', '--user', '--target', 'antigravity', '--settings', agyHooks],
    ['hooks', 'install', '--user', '--health', '--target', 'claude', '--settings', claudeSettings],
    ['hooks', 'install', '--user', '--health', '--target', 'codex', '--settings', codexHooks],
    ['hooks', 'install', '--user', '--health', '--target', 'antigravity', '--settings', agyHooks],
    ['hooks', 'install', '--user', '--rtk', '--target', 'claude', '--settings', claudeSettings],
    ['hooks', 'install', '--user', '--rtk', '--target', 'codex', '--settings', codexHooks],
    ['hooks', 'install', '--user', '--rtk', '--target', 'antigravity', '--settings', agyHooks],
    ['hooks', 'install', '--user', '--rtk', '--target', 'cursor', '--settings', cursorHooks],
    ['hooks', 'install', '--user', '--rtk', '--target', 'copilot', '--settings', copilotHooks],
    ['hooks', 'install', '--user', '--rtk', '--target', 'opencode'],
  ]) {
    const r = runAwSkills(args, { ...env, AW_OPENCODE_CONFIG_DIR: opencodeDir });
    assert.equal(r.status, 0, `aw-skills ${args.join(' ')} failed: ${r.stderr || r.stdout}`);
  }

  const codexConfig = JSON.parse(await readFile(codexHooks, 'utf8'));
  assert.ok(codexConfig.hooks.SubagentStop?.length > 0, 'the Codex installation includes its subagent stop event');
  const report = await runHookHealth({ projectDir: project, env, psRunner: () => '' });
  assert.equal(report.healthy, true, `expected healthy 6-app report, got issues: ${JSON.stringify(report.issues)}`);
  for (const app of ['claude', 'codex', 'antigravity', 'cursor', 'copilot', 'opencode']) {
    assert.equal(
      report.configs.some((c) => c.app === app && c.scope === 'user'),
      true,
      `expected discovered user config for ${app}`,
    );
  }
  assert.equal(await readFile(join(realHome, '.claude', 'settings.json'), 'utf8'), '{corrupt json');
});

test('parseHookCommand reads the fail-closed VM guard wrapper as its runtime and script, not its blk() helper', async () => {
  const { vmGuardCommand } = await import('./lib/vm-guard-install.mjs');
  const hookPath = '/opt/aw/scripts/aw-vm-guard-hook.mjs';
  for (const harness of ['claude', 'codex', 'cursor', 'antigravity', 'copilot']) {
    const command = vmGuardCommand(harness, hookPath, { platform: 'darwin', runtime: '/usr/local/bin/node' });
    const parsed = parseHookCommand(command, { home: '/home/u', projectDir: '/p' });
    assert.equal(parsed.interpreter, '/usr/local/bin/node', `${harness}: ${JSON.stringify(parsed)}`);
    assert.equal(parsed.scriptPath, hookPath, harness);
  }
});

test('parseHookCommand skips shell function definitions and calls to them', () => {
  const parsed = parseHookCommand("die() { echo \"bad $1\" >&2; exit 2; }; [ -f /x/h.mjs ] || die missing; node /x/h.mjs", { home: '/h', projectDir: '/p' });
  assert.equal(parsed.interpreter, 'node');
  assert.equal(parsed.scriptPath, '/x/h.mjs');
});

test('a VM guard wrapper with a missing runtime or script is still reported by its real paths', async () => {
  const { vmGuardCommand } = await import('./lib/vm-guard-install.mjs');
  const missingRuntime = parseHookCommand(
    vmGuardCommand('claude', '/opt/aw/scripts/aw-vm-guard-hook.mjs', { platform: 'darwin', runtime: '/nonexistent/node' }),
    { home: '/h', projectDir: '/p' },
  );
  // The `|| n=$(command -v node)` fallback must not hide the configured runtime.
  assert.equal(missingRuntime.interpreter, '/nonexistent/node');
  const missingScript = parseHookCommand(
    vmGuardCommand('codex', '/nonexistent/aw-vm-guard-hook.mjs', { platform: 'darwin', runtime: '/usr/bin/node' }),
    { home: '/h', projectDir: '/p' },
  );
  assert.equal(missingScript.scriptPath, '/nonexistent/aw-vm-guard-hook.mjs');
});

test('Cursor and Copilot health hook merge keeps other entries, is idempotent, and removes only AW', () => {
  const other = { command: 'echo mine' };
  const cursorDoc = { version: 1, hooks: { sessionStart: [other], preToolUse: [{ command: 'x' }] } };
  const merged = mergeCursorHealthHook(cursorDoc, cursorHealthEntry('/opt/aw/scripts/aw-health-hook.mjs', { runtime: '/usr/bin/node' }));
  assert.equal(merged.hooks.sessionStart.length, 2);
  assert.deepEqual(merged.hooks.sessionStart[0], other);
  assert.match(merged.hooks.sessionStart[1].command, /--cursor/);
  assert.equal(cursorHealthHookInstalled(merged), true);
  const again = mergeCursorHealthHook(merged, cursorHealthEntry('/opt/aw/scripts/aw-health-hook.mjs', { runtime: '/usr/bin/node' }));
  assert.deepEqual(again, merged);
  const removed = removeCursorHealthHook(merged);
  assert.deepEqual(removed, cursorDoc);
  assert.equal(cursorHealthHookInstalled(removed), false);

  const copilotDoc = { version: 1, hooks: { sessionStart: [{ type: 'command', bash: 'echo mine' }], preToolUse: [{ type: 'command', bash: 'rtk' }] } };
  const entry = copilotHealthEntry('/opt/aw/scripts/aw-health-hook.mjs', { runtime: '/usr/bin/node' });
  const cMerged = mergeCopilotHealthHook(copilotDoc, entry);
  assert.equal(cMerged.hooks.sessionStart.length, 2);
  assert.match(cMerged.hooks.sessionStart[1].bash, /--copilot/);
  assert.match(cMerged.hooks.sessionStart[1].powershell, /--copilot/);
  assert.deepEqual(mergeCopilotHealthHook(cMerged, entry), cMerged);
  assert.deepEqual(removeCopilotHealthHook(cMerged), copilotDoc);
  assert.equal(copilotHealthHookInstalled(cMerged), true);
  // Removing the only entry drops the empty hooks object but keeps version.
  assert.deepEqual(removeCopilotHealthHook(mergeCopilotHealthHook({}, entry)), { version: 1 });
});

test('cursorHealthEntry uses a cmd command on Windows and keeps the AW marker', () => {
  const win = cursorHealthEntry('C:/aw/scripts/aw-health-hook.mjs', { platform: 'win32', runtime: 'C:/node/node.exe' });
  assert.match(win.command, /^if exist "C:\/node\/node\.exe" /);
  assert.match(win.command, /--cursor \|\| echo \{\}/);
  assert.doesNotMatch(win.command, /\[ -f /, 'no POSIX test syntax on Windows');
  assert.match(win.command, /& rem AW_HEALTH_HOOK$/);
  const merged = mergeCursorHealthHook({}, win);
  assert.equal(removeCursorHealthHook(merged).hooks?.sessionStart?.length ?? 0, 0, 'uninstall still finds the Windows entry');
  const unix = cursorHealthEntry('/opt/aw/scripts/aw-health-hook.mjs', { platform: 'darwin', runtime: '/usr/bin/node' });
  assert.match(unix.command, /^\[ -f /);
});

test('aw-health-hook.mjs emits cursor/copilot context shapes and stays silent when healthy', async (t) => {
  const { root, home } = await makeSandbox(t);
  const cachePath = join(root, 'cache', 'health.json');
  await mkdir(dirname(cachePath), { recursive: true });
  const now = Date.now();
  const notice = 'AW hook health: 1 issue(s) (missing_script).';
  const env = { HOME: home, AW_HEALTH_CACHE_PATH: cachePath };
  for (const [flag, key] of [['--cursor', 'additional_context'], ['--copilot', 'additionalContext']]) {
    await writeFile(cachePath, JSON.stringify({ checkedAtMs: now - 1000, healthy: true, notice: '', lastNotifiedAtMs: null }));
    const quiet = await runHealthHookSessionStart({ argv: [flag], env, stdinText: '{"hookEventName":"SessionStart"}', now });
    assert.equal(quiet.stdout, '{}\n', 'silent output is an empty JSON object, as mnema prints');
    await writeFile(cachePath, JSON.stringify({ checkedAtMs: now - 1000, healthy: false, notice, lastNotifiedAtMs: null }));
    const loud = await runHealthHookSessionStart({ argv: [flag], env, stdinText: '{"hookEventName":"SessionStart"}', now });
    assert.deepEqual(JSON.parse(loud.stdout), { [key]: notice });
    const again = await runHealthHookSessionStart({ argv: [flag], env, stdinText: '{}', now: now + 60_000 });
    assert.equal(again.stdout, '{}\n');
  }
  // --codex keeps the systemMessage shape.
  await writeFile(cachePath, JSON.stringify({ checkedAtMs: now - 1000, healthy: false, notice, lastNotifiedAtMs: null }));
  const codex = await runHealthHookSessionStart({ argv: ['--codex'], env, stdinText: '{}', now });
  assert.deepEqual(JSON.parse(codex.stdout), { systemMessage: notice });
});

test('hook health reports the installed Cursor and Copilot health entries as healthy', async (t) => {
  const { home, project } = await makeSandbox(t);
  await mkdir(join(home, '.cursor'), { recursive: true });
  await mkdir(join(home, '.copilot', 'hooks'), { recursive: true });
  await writeFile(join(home, '.cursor', 'hooks.json'), JSON.stringify(mergeCursorHealthHook({}, cursorHealthEntry())));
  await writeFile(join(home, '.copilot', 'hooks', 'aw-hooks.json'), JSON.stringify(mergeCopilotHealthHook({}, copilotHealthEntry())));
  const report = await runHookHealth({ home, projectDir: project });
  assert.equal(report.healthy, true, `got issues: ${JSON.stringify(report.issues)}`);
});
