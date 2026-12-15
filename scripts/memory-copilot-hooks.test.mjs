import { execFile as execFileCallback, spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromRepoRoot } from './lib/paths.mjs';
import {
  COPILOT_HOOKS_PATH,
  applyHooks,
  applyUserHooks,
  copilotProjectCommand,
  copilotUserSettingsPath,
  hookCommandBin,
  hookStatus,
  renderHookChanges,
} from './lib/memory/hook-install.mjs';
import { detectEnvironment } from './lib/memory/setup-detect.mjs';
import { MEMORY_DATA_NOTICE } from '../packages/mnema/lib/memory/projections.mjs';
import { PROMPT_CONTEXT_BUDGET, sessionStartDeltaLine } from '../packages/mnema/lib/memory/hooks.mjs';

const execFile = promisify(execFileCallback);
const CLI = fromRepoRoot('scripts', 'aw-memory.mjs');
const AW_SKILLS_CLI = fromRepoRoot('scripts', 'aw-skills.mjs');
const unixOnly = { skip: process.platform === 'win32' ? 'POSIX exec bits and ":" PATH required' : false };

function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(AW_MEMORY_|AW_HOME|AW_USER_SETTINGS|AW_COPILOT_USER_SETTINGS|COPILOT_HOOKS_PATH|MNEMA_|CLAUDE_PROJECT_DIR|CLAUDE_SESSION_ID)/.test(key)) {
      delete env[key];
    }
  }
  return { ...env, AW_MEMORY_DISCOVERY: 'off', ...extra };
}

async function fixture(t, prefix = 'aw-copilot-hooks-') {
  const dir = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function runAw(args, { cwd, env, input } = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    env,
    input,
    encoding: 'utf8',
    timeout: 60_000,
  });
}

test('Copilot project hooks install/uninstall in .github/hooks/aw-hooks.json uses aw-memory names and preserves sibling hooks', async (t) => {
  const root = await fixture(t);
  const home = join(root, 'home');
  await mkdir(home, { recursive: true });
  const env = cleanEnv({ HOME: home, AW_HOME: home });
  await execFile('git', ['init', '-q'], { cwd: root });
  assert.equal(runAw(['init'], { cwd: root, env }).status, 0);

  const hooksFile = join(root, COPILOT_HOOKS_PATH);
  const existing = {
    version: 1,
    hooks: {
      preToolUse: [{ type: 'command', bash: './scripts/other-guard.sh', powershell: '.\\scripts\\other-guard.ps1', timeoutSec: 5 }],
    },
  };
  await mkdir(join(root, '.github', 'hooks'), { recursive: true });
  await writeFile(hooksFile, `${JSON.stringify(existing, null, 2)}\n`, 'utf8');

  const first = await applyHooks(root, { action: 'install', targets: ['copilot'] });
  assert.equal(first.changes[0].target, 'copilot');
  assert.equal(first.changes[0].path, COPILOT_HOOKS_PATH);
  assert.equal(first.changes[0].result, 'updated');
  const installedBytes = await readFile(hooksFile, 'utf8');
  const parsed = JSON.parse(installedBytes);
  assert.equal(parsed.version, 1);
  assert.deepEqual(
    Object.keys(parsed.hooks),
    // Claude-named events Copilot CLI accepts: subagent card, subagent record nudge, pre-compaction capture.
    ['preToolUse', 'sessionStart', 'userPromptSubmitted', 'postToolUse', 'agentStop', 'sessionEnd', 'SubagentStart', 'SubagentStop', 'PreCompact'],
  );
  assert.equal(parsed.hooks.preToolUse.length, 2);
  assert.equal(parsed.hooks.preToolUse[0].bash, './scripts/other-guard.sh');

  for (const [eventName, hookEvent, timeoutSec] of [
    ['sessionStart', 'session-start', 10],
    ['userPromptSubmitted', 'user-prompt-submit', 10],
    ['preToolUse', 'pre-tool-use', 10],
    ['postToolUse', 'post-tool-use', 10],
    ['agentStop', 'stop', 30],
    ['sessionEnd', 'session-end', 30],
  ]) {
    const entry = parsed.hooks[eventName].at(-1);
    assert.equal(entry.type, 'command');
    assert.equal(entry.command, undefined);
    assert.equal(entry.timeoutSec, timeoutSec);
    assert.match(entry.bash, new RegExp(`hook ${hookEvent} --copilot\\b`));
    assert.match(entry.bash, /AW_MEMORY_BIN/);
    assert.match(entry.bash, /aw-memory-bin/);
    assert.doesNotMatch(entry.bash, /mnema/i);
    assert.match(entry.powershell, new RegExp(`hook ${hookEvent} --copilot\\b`));
    assert.match(entry.powershell, /\$env:AW_MEMORY_BIN/);
    assert.match(entry.powershell, /aw-memory-bin/);
    assert.doesNotMatch(entry.powershell, /mnema/i);
  }

  const second = await applyHooks(root, { action: 'install', targets: ['copilot'] });
  assert.equal(second.changes[0].result, 'unchanged');
  assert.equal(await readFile(hooksFile, 'utf8'), installedBytes);

  const status = await hookStatus(root, { env, home });
  const copilotEntry = status.targets.find((item) => item.target === 'copilot');
  assert.equal(copilotEntry.installed, true);

  const removed = await applyHooks(root, { action: 'uninstall', targets: ['copilot'] });
  assert.equal(removed.changes[0].result, 'removed');
  assert.deepEqual(JSON.parse(await readFile(hooksFile, 'utf8')), existing);
});

test('Copilot user hooks install/uninstall in ~/.copilot/hooks/aw-hooks.json uses AW gates and markers', async (t) => {
  const dir = await fixture(t);
  const home = join(dir, 'home');
  const defaultPath = copilotUserSettingsPath({ HOME: home });
  assert.equal(defaultPath, join(home, '.copilot', 'hooks', 'aw-hooks.json'));
  assert.equal(copilotUserSettingsPath({ AW_COPILOT_USER_SETTINGS: join(dir, 'aw.json') }), join(dir, 'aw.json'));
  assert.equal(copilotUserSettingsPath({ MNEMA_COPILOT_USER_SETTINGS: join(dir, 'custom.json') }), join(dir, 'custom.json'));
  assert.equal(copilotUserSettingsPath({ COPILOT_HOOKS_PATH: join(dir, 'cp.json') }), join(dir, 'cp.json'));

  const installed = await applyUserHooks({ action: 'install', target: 'copilot', settingsPath: defaultPath, bin: CLI, env: process.env, home });
  assert.equal(installed.changes[0].result, 'created');
  const parsed = JSON.parse(await readFile(defaultPath, 'utf8'));
  const sessionBash = parsed.hooks.sessionStart[0].bash;
  const preBash = parsed.hooks.preToolUse[0].bash;

  assert.ok(sessionBash.includes('AW_MEMORY_AUTO_INIT_ALLOW_TMP'));
  assert.ok(sessionBash.includes('__aw_no_home__'));
  assert.doesNotMatch(sessionBash, /__mnema_no_home__|MNEMA_AUTO_INIT_ALLOW_TMP/);
  assert.ok(preBash.indexOf('.aw/memory') < preBash.indexOf('.mnema'), 'USER_GATE checks .aw/memory before .mnema');
  assert.match(sessionBash, /--copilot-user \|\| \{ printf '%s\\n' '\{\}'; exit 0; \} # AW_COPILOT_USER_MEMORY_HOOK$/);
  assert.match(parsed.hooks.sessionStart[0].powershell, /hook session-start --copilot-user/);
  assert.match(parsed.hooks.sessionStart[0].powershell, /# AW_COPILOT_USER_MEMORY_HOOK$/);
  assert.doesNotMatch(parsed.hooks.sessionStart[0].powershell, /MNEMA_AUTO_INIT_ALLOW_TMP/);
  assert.equal(hookCommandBin(parsed.hooks.sessionStart[0]), CLI);
  assert.equal(hookCommandBin(sessionBash), CLI);

  const textSummary = renderHookChanges(installed, { copilotUser: true });
  assert.match(textSummary, /Copilot user hooks/);

  const unchanged = await applyUserHooks({ action: 'install', target: 'copilot', settingsPath: defaultPath, bin: CLI, env: process.env, home });
  assert.equal(unchanged.changes[0].result, 'unchanged');

  const removed = await applyUserHooks({ action: 'uninstall', target: 'copilot', settingsPath: defaultPath, bin: CLI, env: process.env, home });
  assert.equal(removed.changes[0].result, 'removed');
  assert.equal(JSON.parse(await readFile(defaultPath, 'utf8')).hooks, undefined);

  const projPs = copilotProjectCommand('pre-tool-use', { shell: 'powershell' });
  assert.match(projPs, /hook pre-tool-use --copilot/);
  assert.match(projPs, /aw-memory/);
});

test('AW bridge handles dual Copilot CLI + VS Code payloads, P1 auto-init, non-git directive, and budget caps', async (t) => {
  const base = await fixture(t, 'aw-copilot-runtime-');
  const home = join(base, 'home');
  const root = join(base, 'repo');
  const freshGit = join(base, 'fresh-git');
  const nonGit = join(base, 'non-git');
  await mkdir(home, { recursive: true });
  await mkdir(root, { recursive: true });
  await mkdir(freshGit, { recursive: true });
  await mkdir(nonGit, { recursive: true });
  await execFile('git', ['init', '-q', '-b', 'main'], { cwd: root });
  await execFile('git', ['init', '-q', '-b', 'main'], { cwd: freshGit });

  const env = cleanEnv({ HOME: home, AW_HOME: home });
  assert.equal(runAw(['init'], { cwd: root, env }).status, 0);
  assert.equal(runAw(['stage', 'copilot bridge stage'], { cwd: root, env }).status, 0);
  await mkdir(join(root, 'docs'), { recursive: true });
  await writeFile(join(root, 'docs', 'guide.md'), '# Guide\n', 'utf8');
  await writeFile(join(root, '.aw', 'memory', 'policy.yaml'), `${JSON.stringify({
    version: 1,
    mode: 'block-capable',
    blocked_commands: ['rm -rf *'],
    human_only_commands: ['git push --force'],
    context: { boot: 'lite', docs_access: 'block', human_docs: ['docs/**'] },
    upkeep: { enabled: false, catch_up_hours: 0 },
  }, null, 2)}\n`, 'utf8');

  // 1. CLI sessionStart (<= 4000) + unchanged resume (<= 120)
  const cliStart = runAw(['hook', 'session-start', '--copilot-user'], {
    cwd: root,
    env,
    input: JSON.stringify({ sessionId: 'aw-cop-cli-1', cwd: root, source: 'startup' }),
  });
  assert.equal(cliStart.status, 0, cliStart.stderr);
  const cliStartOut = JSON.parse(cliStart.stdout);
  assert.match(cliStartOut.additionalContext, /copilot bridge stage/);
  assert.ok(cliStartOut.additionalContext.includes(MEMORY_DATA_NOTICE));
  assert.ok(cliStartOut.additionalContext.length <= 4000);

  const cliResume = runAw(['hook', 'session-start', '--copilot-user'], {
    cwd: root,
    env,
    input: JSON.stringify({ sessionId: 'aw-cop-cli-1', cwd: root, source: 'resume' }),
  });
  assert.equal(cliResume.status, 0, cliResume.stderr);
  const cliResumeOut = JSON.parse(cliResume.stdout);
  assert.equal(cliResumeOut.additionalContext, sessionStartDeltaLine('aw-memory'));
  assert.ok(cliResumeOut.additionalContext.length <= 120);

  // 2. CLI userPromptSubmitted (<= 3000), preToolUse deny, postToolUse, agentStop, sessionEnd
  const cliPrompt = runAw(['hook', 'user-prompt-submit', '--copilot-user'], {
    cwd: root,
    env,
    input: JSON.stringify({ sessionId: 'aw-cop-cli-1', cwd: root, prompt: 'Please read docs/guide.md' }),
  });
  assert.equal(cliPrompt.status, 0, cliPrompt.stderr);
  const cliPromptOut = JSON.parse(cliPrompt.stdout);
  assert.match(cliPromptOut.additionalContext, /asked for the project docs/);
  assert.ok(cliPromptOut.additionalContext.length <= PROMPT_CONTEXT_BUDGET);

  const cliDeny = runAw(['hook', 'pre-tool-use', '--copilot'], {
    cwd: root,
    env,
    input: JSON.stringify({ sessionId: 'aw-cop-cli-1', cwd: root, toolName: 'bash', toolArgs: JSON.stringify({ command: 'rm -rf build' }) }),
  });
  assert.equal(cliDeny.status, 0, cliDeny.stderr);
  assert.equal(JSON.parse(cliDeny.stdout).permissionDecision, 'deny');

  const cliPost = runAw(['hook', 'post-tool-use', '--copilot'], {
    cwd: root,
    env,
    input: JSON.stringify({ sessionId: 'aw-cop-cli-1', cwd: root, toolName: 'edit', toolArgs: JSON.stringify({ path: join(root, 'docs', 'guide.md') }) }),
  });
  assert.equal(cliPost.status, 0, cliPost.stderr);
  assert.deepEqual(JSON.parse(cliPost.stdout), {});

  const cliStop = runAw(['hook', 'stop', '--copilot'], {
    cwd: root,
    env,
    input: JSON.stringify({ sessionId: 'aw-cop-cli-1', cwd: root }),
  });
  assert.equal(cliStop.status, 0, cliStop.stderr);
  assert.deepEqual(JSON.parse(cliStop.stdout), {});

  const cliEnd = runAw(['hook', 'session-end', '--copilot'], {
    cwd: root,
    env,
    input: JSON.stringify({ sessionId: 'aw-cop-cli-1', cwd: root }),
  });
  assert.equal(cliEnd.status, 0, cliEnd.stderr);
  assert.deepEqual(JSON.parse(cliEnd.stdout), {});

  // 3. VS Code payload shapes
  const vsStart = runAw(['hook', 'session-start', '--copilot-user'], {
    cwd: root,
    env,
    input: JSON.stringify({ session_id: 'aw-cop-vs-1', cwd: root, hookEventName: 'SessionStart', source: 'startup' }),
  });
  assert.equal(vsStart.status, 0, vsStart.stderr);
  const vsStartOut = JSON.parse(vsStart.stdout);
  assert.equal(vsStartOut.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.ok(vsStartOut.hookSpecificOutput.additionalContext.length <= 4000);

  const vsAsk = runAw(['hook', 'pre-tool-use', '--copilot'], {
    cwd: root,
    env,
    input: JSON.stringify({
      session_id: 'aw-cop-vs-1',
      cwd: root,
      hookEventName: 'PreToolUse',
      tool_name: 'run_in_terminal',
      tool_input: { command: 'git push --force origin main' },
    }),
  });
  assert.equal(vsAsk.status, 0, vsAsk.stderr);
  const vsAskOut = JSON.parse(vsAsk.stdout);
  assert.equal(vsAskOut.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(vsAskOut.hookSpecificOutput.permissionDecision, 'ask');

  // 3b. Symmetric docs_access: 'block' (read + write) and product_docs (Docusaurus) exemption
  await mkdir(join(root, 'website', 'docs'), { recursive: true });
  await writeFile(join(root, 'website', 'docusaurus.config.js'), 'module.exports = { title: "Docs" };\n', 'utf8');
  await writeFile(join(root, 'website', 'docs', 'page.md'), '# Page\n', 'utf8');

  for (const [toolName, label] of [['read', 'read'], ['write', 'write']]) {
    const projDeny = runAw(['hook', 'pre-tool-use', '--copilot'], {
      cwd: root,
      env,
      input: JSON.stringify({
        sessionId: `aw-cop-block-${label}`,
        cwd: root,
        toolName,
        toolArgs: JSON.stringify({ path: join(root, 'docs', 'guide.md') }),
      }),
    });
    assert.equal(projDeny.status, 0, projDeny.stderr);
    const projDenyOut = JSON.parse(projDeny.stdout);
    assert.equal(projDenyOut.permissionDecision, 'deny');
    assert.match(projDenyOut.permissionDecisionReason, /docs\/guide\.md/);

    const userAdv = runAw(['hook', 'pre-tool-use', '--copilot-user'], {
      cwd: root,
      env,
      input: JSON.stringify({
        sessionId: `aw-cop-user-adv-${label}`,
        cwd: root,
        toolName,
        toolArgs: JSON.stringify({ path: join(root, 'docs', 'guide.md') }),
      }),
    });
    assert.equal(userAdv.status, 0, userAdv.stderr);
    const userAdvOut = JSON.parse(userAdv.stdout);
    assert.equal(userAdvOut.permissionDecision, undefined);
    assert.match(userAdvOut.additionalContext, /docs\/guide\.md/);
  }

  for (const tool_name of ['read_file', 'create_file']) {
    const vsDeny = runAw(['hook', 'pre-tool-use', '--copilot'], {
      cwd: root,
      env,
      input: JSON.stringify({
        session_id: `aw-cop-vs-block-${tool_name}`,
        cwd: root,
        hookEventName: 'PreToolUse',
        tool_name,
        tool_input: { file_path: join(root, 'docs', 'guide.md') },
      }),
    });
    assert.equal(vsDeny.status, 0, vsDeny.stderr);
    const vsDenyOut = JSON.parse(vsDeny.stdout);
    assert.equal(vsDenyOut.hookSpecificOutput.hookEventName, 'PreToolUse');
    assert.equal(vsDenyOut.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(vsDenyOut.hookSpecificOutput.permissionDecisionReason, /docs\/guide\.md/);
  }

  for (const flags of [['--copilot'], ['--copilot-user']]) {
    const productAllow = runAw(['hook', 'pre-tool-use', ...flags], {
      cwd: root,
      env,
      input: JSON.stringify({
        sessionId: 'aw-cop-product-allow',
        cwd: root,
        toolName: 'write',
        toolArgs: JSON.stringify({ path: join(root, 'website', 'docs', 'page.md') }),
      }),
    });
    assert.equal(productAllow.status, 0, productAllow.stderr);
    assert.deepEqual(JSON.parse(productAllow.stdout), {});
  }

  // 4. P1 auto-init in fresh git repo and non-git directive <= 450
  const allowTmpEnv = cleanEnv({ HOME: home, AW_HOME: home, AW_MEMORY_AUTO_INIT_ALLOW_TMP: '1' });
  const autoStart = runAw(['hook', 'session-start', '--copilot-user'], {
    cwd: freshGit,
    env: allowTmpEnv,
    input: JSON.stringify({ sessionId: 'aw-cop-auto', cwd: freshGit, source: 'startup' }),
  });
  assert.equal(autoStart.status, 0, autoStart.stderr);
  const autoOut = JSON.parse(autoStart.stdout);
  assert.ok(autoOut.additionalContext.length > 0 && autoOut.additionalContext.length <= 4000);

  const nonGitStart = runAw(['hook', 'session-start', '--copilot-user'], {
    cwd: nonGit,
    env: allowTmpEnv,
    input: JSON.stringify({ sessionId: 'aw-cop-nongit', cwd: nonGit, source: 'startup' }),
  });
  assert.equal(nonGitStart.status, 0, nonGitStart.stderr);
  const nonGitOut = JSON.parse(nonGitStart.stdout);
  assert.match(nonGitOut.additionalContext, /bootstrap-repo/);
  assert.ok(nonGitOut.additionalContext.length <= 450);
});

test('aw-memory doctor --harness copilot validates hooks, rtk, and global_files', unixOnly, async (t) => {
  const base = await fixture(t, 'aw-copilot-doctor-');
  const home = join(base, 'home');
  const repo = join(base, 'repo');
  const binDir = join(base, 'bin');
  const copilotDir = join(home, '.copilot');
  const agentsRoot = join(home, '.agents');
  await mkdir(join(copilotDir, 'hooks'), { recursive: true });
  await mkdir(join(agentsRoot, 'skills'), { recursive: true });
  await mkdir(join(agentsRoot, 'copilot-agents'), { recursive: true });
  await mkdir(repo, { recursive: true });
  await mkdir(binDir, { recursive: true });
  await execFile('git', ['init', '-q'], { cwd: repo });

  await writeFile(join(copilotDir, 'copilot-instructions.md'), '# Global AW instructions\n', 'utf8');
  await symlink(join(agentsRoot, 'skills'), join(copilotDir, 'skills'));
  await symlink(join(agentsRoot, 'copilot-agents'), join(copilotDir, 'agents'));
  for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
    await writeFile(join(agentsRoot, 'copilot-agents', `${role}.agent.md`), `# ${role}\n`, 'utf8');
  }

  const fakeRtk = join(binDir, 'rtk');
  await writeFile(fakeRtk, '#!/bin/sh\nexit 0\n', 'utf8');
  await chmod(fakeRtk, 0o755);

  const copilotHooksPath = join(copilotDir, 'hooks', 'aw-hooks.json');
  const env = cleanEnv({
    HOME: home,
    AW_HOME: home,
    AW_MEMORY_BIN: CLI,
    AW_COPILOT_USER_SETTINGS: copilotHooksPath,
    PATH: `${binDir}:${process.env.PATH ?? ''}`,
  });

  assert.equal(runAw(['init'], { cwd: repo, env }).status, 0);
  assert.equal(runAw(['hooks', 'install', '--user', '--targets', 'copilot', '--settings', copilotHooksPath], { cwd: repo, env }).status, 0);

  const rtkInstall = spawnSync(
    process.execPath,
    [AW_SKILLS_CLI, 'hooks', 'install', '--user', '--rtk', '--target', 'copilot', '--settings', copilotHooksPath],
    { cwd: repo, env, encoding: 'utf8' },
  );
  assert.equal(rtkInstall.status, 0, rtkInstall.stderr);

  const docRes = runAw(['doctor', '--harness', 'copilot', '--json'], { cwd: repo, env });
  assert.equal(docRes.status, 0, docRes.stderr);
  const report = JSON.parse(docRes.stdout);
  assert.equal(report.harness, 'copilot');
  assert.equal(report.checks.hooks.ok, true);
  assert.equal(report.checks.hooks.installed, true);
  assert.equal(report.checks.rtk.ok, true);
  assert.equal(report.checks.rtk.hook_configured, true);
  assert.equal(report.checks.global_files.ok, true);

  await rm(join(copilotDir, 'copilot-instructions.md'));
  const failRes = runAw(['doctor', '--harness', 'copilot', '--json'], { cwd: repo, env });
  assert.equal(failRes.status, 0, failRes.stderr);
  const failReport = JSON.parse(failRes.stdout);
  assert.equal(failReport.checks.global_files.ok, false);
  assert.equal(failReport.healthy, false);
});

test('setup-detect detects GitHub Copilot CLI via copilot binary', unixOnly, async (t) => {
  const base = await fixture(t, 'aw-copilot-detect-');
  const home = join(base, 'home');
  const bin = join(base, 'bin');
  const apps = join(base, 'Applications');
  await mkdir(home, { recursive: true });
  await mkdir(bin, { recursive: true });
  await mkdir(apps, { recursive: true });

  const copilotBin = join(bin, 'copilot');
  await writeFile(copilotBin, '#!/bin/sh\nexit 0\n', 'utf8');
  await chmod(copilotBin, 0o755);

  const detected = await detectEnvironment({
    home,
    platform: 'darwin',
    env: { HOME: home, PATH: bin, AW_MEMORY_DISCOVERY: 'off' },
    systemDirs: [],
    systemAppDirs: [apps],
    probeNetwork: false,
  });
  assert.deepEqual(detected.apps.copilot.cli, { found: true, path: copilotBin });
  assert.equal(detected.apps.copilot.detected, true);
});
