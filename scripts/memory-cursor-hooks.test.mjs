import { execFile as execFileCallback, spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromRepoRoot } from './lib/paths.mjs';
import {
  CURSOR_HOOKS_PATH,
  CURSOR_MCP_PATH,
  CURSOR_RULE_PATH,
  applyCursorExtras,
  applyHooks,
  applyUserHooks,
  cursorProjectCommand,
  cursorUserSettingsPath,
  renderHookChanges,
} from './lib/memory/hook-install.mjs';
import { detectEnvironment } from './lib/memory/setup-detect.mjs';
import { MEMORY_DATA_NOTICE } from '../packages/mnema/lib/memory/projections.mjs';
import { sessionStartDeltaLine } from '../packages/mnema/lib/memory/hooks.mjs';

const execFile = promisify(execFileCallback);
const CLI = fromRepoRoot('scripts', 'aw-memory.mjs');
const AW_SKILLS_CLI = fromRepoRoot('scripts', 'aw-skills.mjs');
const unixOnly = { skip: process.platform === 'win32' ? 'POSIX exec bits and ":" PATH required' : false };

function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(AW_MEMORY_|AW_HOME|AW_USER_SETTINGS|AW_CURSOR_USER_SETTINGS|CURSOR_HOOKS_PATH|MNEMA_|CLAUDE_PROJECT_DIR|CLAUDE_SESSION_ID)/.test(key)) {
      delete env[key];
    }
  }
  return { ...env, AW_MEMORY_DISCOVERY: 'off', ...extra };
}

async function fixture(t, prefix = 'aw-cursor-hooks-') {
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

function assertValidCursorSchema(eventName, payload) {
  assert.equal(typeof payload, 'object');
  assert.ok(payload !== null && !Array.isArray(payload));
  const allowedByEvent = {
    preCompact: ['user_message'],
    subagentStart: ['permission', 'user_message'],
    preToolUse: ['permission', 'user_message', 'agent_message', 'additional_context'],
    beforeSubmitPrompt: ['continue', 'user_message', 'additional_context'],
    sessionStart: ['env', 'continue', 'user_message', 'additional_context'],
    stop: ['followup_message'],
  };
  const allowed = allowedByEvent[eventName];
  assert.ok(allowed, `unknown Cursor event ${eventName}`);
  for (const key of Object.keys(payload)) {
    assert.ok(allowed.includes(key), `unexpected key "${key}" for Cursor ${eventName}: ${JSON.stringify(payload)}`);
  }
  if (eventName === 'preToolUse') {
    assert.ok(['allow', 'deny', 'ask'].includes(payload.permission), `invalid permission ${payload.permission}`);
  }
}

test('Cursor hooks install/uninstall is byte-stable, sets preToolUse matcher, and preserves existing hooks', async (t) => {
  const root = await fixture(t);
  const home = join(root, 'home');
  await mkdir(home, { recursive: true });
  const env = cleanEnv({ HOME: home, AW_HOME: home });
  await execFile('git', ['init', '-q'], { cwd: root });
  assert.equal(runAw(['init'], { cwd: root, env }).status, 0);

  const hooksFile = join(root, CURSOR_HOOKS_PATH);
  const existing = {
    version: 1,
    hooks: {
      beforeShellExecution: [{ command: './scripts/other-guard.sh', timeout: 5 }],
    },
  };
  await mkdir(join(root, '.cursor'), { recursive: true });
  await writeFile(hooksFile, `${JSON.stringify(existing, null, 2)}\n`, 'utf8');

  const first = await applyHooks(root, { action: 'install', targets: ['cursor'], env, home });
  assert.equal(first.changes[0].result, 'updated');
  const installedBytes = await readFile(hooksFile, 'utf8');
  const parsed = JSON.parse(installedBytes);
  assert.equal(parsed.version, 1);
  assert.deepEqual(
    Object.keys(parsed.hooks).sort(),
    ['beforeShellExecution', 'beforeSubmitPrompt', 'preCompact', 'preToolUse', 'sessionStart', 'stop'],
  );
  assert.equal(parsed.hooks.beforeShellExecution.length, 1);
  assert.equal(parsed.hooks.beforeShellExecution[0].command, './scripts/other-guard.sh');
  assert.equal(parsed.hooks.preToolUse.length, 1);
  assert.equal(parsed.hooks.preToolUse[0].matcher, 'Shell|Write|Edit|StrReplace|MultiEdit|EditNotebook|Read|Grep|Glob|Delete|ApplyPatch|apply_patch');
  assert.match(parsed.hooks.preToolUse[0].command, /hook pre-tool-use --cursor/);
  assert.equal(parsed.hooks.beforeSubmitPrompt.length, 1);
  assert.equal(parsed.hooks.beforeSubmitPrompt[0].matcher, undefined);
  assert.match(parsed.hooks.beforeSubmitPrompt[0].command, /hook user-prompt-submit --cursor/);

  const second = await applyHooks(root, { action: 'install', targets: ['cursor'], env, home });
  assert.equal(second.changes[0].result, 'unchanged');
  assert.equal(await readFile(hooksFile, 'utf8'), installedBytes);

  const removed = await applyHooks(root, { action: 'uninstall', targets: ['cursor'], env, home });
  assert.equal(removed.changes[0].result, 'removed');
  assert.deepEqual(JSON.parse(await readFile(hooksFile, 'utf8')), existing);
});

test('Cursor user hooks install/uninstall, env path overrides, and legacy beforeShellExecution upgrade', async (t) => {
  const dir = await fixture(t);
  const settingsPath = join(dir, '.cursor', 'hooks.json');
  const installed = await applyUserHooks({ action: 'install', target: 'cursor', settingsPath, bin: CLI });
  assert.equal(installed.changes[0].result, 'created');
  const parsed = JSON.parse(await readFile(settingsPath, 'utf8'));
  assert.match(parsed.hooks.sessionStart[0].command, /--cursor-user/);
  assert.equal(parsed.hooks.preToolUse[0].matcher, 'Shell|Write|Edit|StrReplace|MultiEdit|EditNotebook|Read|Grep|Glob|Delete|ApplyPatch|apply_patch');

  const rendered = renderHookChanges(installed, { cursorUser: true });
  assert.match(rendered, new RegExp(`Cursor user hooks use the installed Node runtime and \`${CLI.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\`\\.`));

  const unchanged = await applyUserHooks({ action: 'install', target: 'cursor', settingsPath, bin: CLI });
  assert.equal(unchanged.changes[0].result, 'unchanged');

  const removed = await applyUserHooks({ action: 'uninstall', target: 'cursor', settingsPath, bin: CLI });
  assert.equal(removed.changes[0].result, 'removed');
  assert.equal(JSON.parse(await readFile(settingsPath, 'utf8')).hooks, undefined);

  // Env path overrides
  assert.equal(cursorUserSettingsPath({ AW_CURSOR_USER_SETTINGS: join(dir, 'aw-cursor.json') }), join(dir, 'aw-cursor.json'));
  assert.equal(cursorUserSettingsPath({ MNEMA_CURSOR_USER_SETTINGS: join(dir, 'mnema-cursor.json') }), join(dir, 'mnema-cursor.json'));
  assert.equal(cursorUserSettingsPath({ CURSOR_HOOKS_PATH: join(dir, 'env-cursor.json') }), join(dir, 'env-cursor.json'));
  assert.equal(cursorUserSettingsPath({ HOME: dir }), join(dir, '.cursor', 'hooks.json'));

  // Legacy beforeShellExecution upgrade: owned-only removed, third-party kept
  await writeFile(settingsPath, `${JSON.stringify({
    version: 1,
    hooks: {
      beforeShellExecution: [
        { command: './third-party-guard.sh', timeout: 5 },
        { command: 'node /old/aw-memory.mjs hook pre-tool-use --cursor-user # AW_CURSOR_USER_MEMORY_HOOK', timeout: 10 },
        { command: 'node /old/mnema.mjs hook pre-tool-use --cursor-user # MNEMA_CURSOR_USER_HOOK', timeout: 10 },
      ],
    },
  }, null, 2)}\n`, 'utf8');
  const upgraded = await applyUserHooks({ action: 'install', target: 'cursor', settingsPath, bin: CLI });
  assert.equal(upgraded.changes[0].result, 'updated');
  const upgradedDoc = JSON.parse(await readFile(settingsPath, 'utf8'));
  assert.deepEqual(upgradedDoc.hooks.beforeShellExecution, [{ command: './third-party-guard.sh', timeout: 5 }]);
  assert.equal(upgradedDoc.hooks.preToolUse[0].matcher, 'Shell|Write|Edit|StrReplace|MultiEdit|EditNotebook|Read|Grep|Glob|Delete|ApplyPatch|apply_patch');
  assert.ok(upgradedDoc.hooks.beforeSubmitPrompt);

  // When only owned beforeShellExecution existed, key is deleted cleanly
  await writeFile(settingsPath, `${JSON.stringify({
    version: 1,
    hooks: {
      beforeShellExecution: [
        { command: 'node /old/aw-memory.mjs hook pre-tool-use --cursor-user # AW_CURSOR_USER_MEMORY_HOOK', timeout: 10 },
      ],
    },
  }, null, 2)}\n`, 'utf8');
  const upgradedClean = await applyUserHooks({ action: 'install', target: 'cursor', settingsPath, bin: CLI });
  assert.equal(upgradedClean.changes[0].result, 'updated');
  const upgradedCleanDoc = JSON.parse(await readFile(settingsPath, 'utf8'));
  assert.equal(upgradedCleanDoc.hooks.beforeShellExecution, undefined);
});

test('aw-memory Cursor runtime enforces schema contracts, tool normalization, docs-access, and budgets end-to-end', async (t) => {
  const base = await fixture(t);
  const home = join(base, 'home');
  const root = join(base, 'repo');
  await mkdir(home, { recursive: true });
  await mkdir(join(root, 'docs'), { recursive: true });
  await execFile('git', ['init', '-q'], { cwd: root });

  const env = cleanEnv({ HOME: home, AW_HOME: home });
  assert.equal(runAw(['init'], { cwd: root, env }).status, 0);
  assert.equal(runAw(['stage', 'cursor contract stage'], { cwd: root, env }).status, 0);
  await writeFile(join(root, 'docs', 'guide.md'), '# Guide\nfoo\n', 'utf8');
  await writeFile(join(root, '.aw', 'memory', 'policy.yaml'), JSON.stringify({
    version: 1,
    mode: 'block-capable',
    blocked_commands: ['rm -rf *'],
    human_only_commands: ['git push --force'],
    domains: [{ name: 'config', outcome: 'needs_human', reason: 'config paths need review', paths: ['config/**'] }],
    // Block is set here: Cursor's user-level SessionStart never rewrites policy.yaml (SSOT self-heal is trusted-only).
    context: { docs_access: 'block', human_docs: ['docs/**'] },
    upkeep: { enabled: false, catch_up_hours: 0 },
  }, null, 2), 'utf8');

  // sessionStart (startup) + resume delta
  const start = runAw(['hook', 'session-start', '--cursor-user'], {
    cwd: root,
    env,
    input: JSON.stringify({
      hook_event_name: 'sessionStart',
      source: 'startup',
      conversation_id: 'cursor-aw-1',
      workspace_roots: [root],
    }),
  });
  assert.equal(start.status, 0, start.stderr);
  const startOut = JSON.parse(start.stdout);
  assertValidCursorSchema('sessionStart', startOut);
  assert.ok(startOut.additional_context.includes(MEMORY_DATA_NOTICE));
  assert.match(startOut.additional_context, /cursor contract stage/);

  const resume = runAw(['hook', 'session-start', '--cursor-user'], {
    cwd: root,
    env,
    input: JSON.stringify({
      hook_event_name: 'sessionStart',
      source: 'resume',
      conversation_id: 'cursor-aw-1',
      workspace_roots: [root],
    }),
  });
  assert.equal(resume.status, 0, resume.stderr);
  const resumeOut = JSON.parse(resume.stdout);
  assertValidCursorSchema('sessionStart', resumeOut);
  assert.equal(resumeOut.additional_context, sessionStartDeltaLine('aw-memory'));

  // preToolUse Shell -> Bash (allow / ask / deny)
  const allow = runAw(['hook', 'pre-tool-use', '--cursor'], {
    cwd: root,
    env,
    input: JSON.stringify({
      hook_event_name: 'preToolUse',
      conversation_id: 'cursor-aw-1',
      tool_name: 'Shell',
      tool_input: { command: 'npm test' },
      cwd: root,
      workspace_roots: [root],
    }),
  });
  assert.equal(allow.status, 0, allow.stderr);
  const allowOut = JSON.parse(allow.stdout);
  assertValidCursorSchema('preToolUse', allowOut);
  assert.deepEqual(allowOut, { permission: 'allow' });

  const ask = runAw(['hook', 'pre-tool-use', '--cursor'], {
    cwd: root,
    env,
    input: JSON.stringify({
      hook_event_name: 'preToolUse',
      conversation_id: 'cursor-aw-1',
      tool_name: 'Shell',
      tool_input: { command: 'git push --force origin main' },
      cwd: root,
      workspace_roots: [root],
    }),
  });
  assert.equal(ask.status, 0, ask.stderr);
  const askOut = JSON.parse(ask.stdout);
  assertValidCursorSchema('preToolUse', askOut);
  assert.equal(askOut.permission, 'ask');
  assert.match(askOut.agent_message, /needs_human/);

  const deny = runAw(['hook', 'pre-tool-use', '--cursor'], {
    cwd: root,
    env,
    input: JSON.stringify({
      hook_event_name: 'preToolUse',
      conversation_id: 'cursor-aw-1',
      tool_name: 'Shell',
      tool_input: { command: 'rm -rf build' },
      cwd: root,
      workspace_roots: [root],
    }),
  });
  assert.equal(deny.status, 0, deny.stderr);
  const denyOut = JSON.parse(deny.stdout);
  assertValidCursorSchema('preToolUse', denyOut);
  assert.equal(denyOut.permission, 'deny');
  assert.match(denyOut.user_message, /block/);

  // Write -> Edit guarded on protected paths (even without cwd when workspace_roots + session_id present)
  const writeProtected = runAw(['hook', 'pre-tool-use', '--cursor-user'], {
    cwd: base,
    env,
    input: JSON.stringify({
      hook_event_name: 'preToolUse',
      session_id: 'cursor-sess-1',
      conversation_id: 'cursor-aw-2',
      workspace_roots: [root],
      tool_name: 'Write',
      tool_input: { path: join(root, 'config', 'secrets.json') },
    }),
  });
  assert.equal(writeProtected.status, 0, writeProtected.stderr);
  const writeOut = JSON.parse(writeProtected.stdout);
  assertValidCursorSchema('preToolUse', writeOut);
  assert.equal(writeOut.permission, 'ask');
  assert.match(writeOut.agent_message, /config\//);

  // Read with { path } -> blocked on human doc (policy docs_access: block)
  const readDoc = runAw(['hook', 'pre-tool-use', '--cursor'], {
    cwd: root,
    env,
    input: JSON.stringify({
      hook_event_name: 'preToolUse',
      conversation_id: 'cursor-aw-3',
      tool_name: 'Read',
      tool_input: { path: join(root, 'docs', 'guide.md') },
      cwd: root,
      workspace_roots: [root],
    }),
  });
  assert.equal(readDoc.status, 0, readDoc.stderr);
  const readOut = JSON.parse(readDoc.stdout);
  assertValidCursorSchema('preToolUse', readOut);
  assert.equal(readOut.permission, 'deny');
  assert.match(readOut.agent_message, /docs\/guide\.md/);

  // Grep with { file_path } -> blocked on human doc
  const grepDoc = runAw(['hook', 'pre-tool-use', '--cursor'], {
    cwd: root,
    env,
    input: JSON.stringify({
      hook_event_name: 'preToolUse',
      conversation_id: 'cursor-aw-4',
      tool_name: 'Grep',
      tool_input: { pattern: 'foo', file_path: join(root, 'docs', 'guide.md') },
      cwd: root,
      workspace_roots: [root],
    }),
  });
  assert.equal(grepDoc.status, 0, grepDoc.stderr);
  const grepOut = JSON.parse(grepDoc.stdout);
  assertValidCursorSchema('preToolUse', grepOut);
  assert.equal(grepOut.permission, 'deny');
  assert.match(grepOut.agent_message, /docs\/guide\.md/);

  // Unasked Write to internal human doc is denied; Write to built product_docs (Docusaurus) is allowed
  const writeDoc = runAw(['hook', 'pre-tool-use', '--cursor'], {
    cwd: root,
    env,
    input: JSON.stringify({
      hook_event_name: 'preToolUse',
      conversation_id: 'cursor-aw-write-block',
      tool_name: 'Write',
      tool_input: { path: join(root, 'docs', 'guide.md') },
      cwd: root,
      workspace_roots: [root],
    }),
  });
  assert.equal(writeDoc.status, 0, writeDoc.stderr);
  const writeDocOut = JSON.parse(writeDoc.stdout);
  assertValidCursorSchema('preToolUse', writeDocOut);
  assert.equal(writeDocOut.permission, 'deny');
  assert.match(writeDocOut.agent_message, /docs\/guide\.md/);

  await mkdir(join(root, 'website', 'docs'), { recursive: true });
  await writeFile(join(root, 'website', 'docusaurus.config.js'), 'module.exports = { title: "Docs" };\n', 'utf8');
  await writeFile(join(root, 'website', 'docs', 'page.md'), '# Page\n', 'utf8');
  const writeProductDoc = runAw(['hook', 'pre-tool-use', '--cursor'], {
    cwd: root,
    env,
    input: JSON.stringify({
      hook_event_name: 'preToolUse',
      conversation_id: 'cursor-aw-write-product',
      tool_name: 'Write',
      tool_input: { path: join(root, 'website', 'docs', 'page.md') },
      cwd: root,
      workspace_roots: [root],
    }),
  });
  assert.equal(writeProductDoc.status, 0, writeProductDoc.stderr);
  const writeProductDocOut = JSON.parse(writeProductDoc.stdout);
  assertValidCursorSchema('preToolUse', writeProductDocOut);
  assert.deepEqual(writeProductDocOut, { permission: 'allow' });

  // beforeSubmitPrompt requesting docs allows subsequent Read silently
  const prompt = runAw(['hook', 'user-prompt-submit', '--cursor'], {
    cwd: root,
    env,
    input: JSON.stringify({
      hook_event_name: 'beforeSubmitPrompt',
      conversation_id: 'cursor-aw-5',
      workspace_roots: [root],
      prompt: 'Please read docs/guide.md and summarize it.',
    }),
  });
  assert.equal(prompt.status, 0, prompt.stderr);
  const promptOut = JSON.parse(prompt.stdout);
  assertValidCursorSchema('beforeSubmitPrompt', promptOut);
  assert.ok((promptOut.additional_context ?? '').length <= 3000);

  const allowedRead = runAw(['hook', 'pre-tool-use', '--cursor'], {
    cwd: root,
    env,
    input: JSON.stringify({
      hook_event_name: 'preToolUse',
      conversation_id: 'cursor-aw-5',
      tool_name: 'Read',
      tool_input: { path: join(root, 'docs', 'guide.md') },
      cwd: root,
      workspace_roots: [root],
    }),
  });
  assert.deepEqual(JSON.parse(allowedRead.stdout), { permission: 'allow' });

  // preCompact emits { user_message }, never instruction
  const compact = runAw(['hook', 'pre-compact', '--cursor'], {
    cwd: root,
    env,
    input: JSON.stringify({
      hook_event_name: 'preCompact',
      conversation_id: 'cursor-aw-1',
      workspace_roots: [root],
    }),
  });
  assert.equal(compact.status, 0, compact.stderr);
  const compactOut = JSON.parse(compact.stdout);
  assertValidCursorSchema('preCompact', compactOut);
  assert.equal(compactOut.instruction, undefined);
  assert.match(compactOut.user_message, /Not yet in memory/);

  // subagentStart emits user_message without additional_context
  const subagent = runAw(['hook', 'subagent-start', '--cursor'], {
    cwd: root,
    env,
    input: JSON.stringify({
      hook_event_name: 'subagentStart',
      conversation_id: 'cursor-aw-1',
      workspace_roots: [root],
    }),
  });
  assert.equal(subagent.status, 0, subagent.stderr);
  const subagentOut = JSON.parse(subagent.stdout);
  assertValidCursorSchema('subagentStart', subagentOut);
  assert.equal(subagentOut.additional_context, undefined);
  assert.match(subagentOut.user_message, /cursor contract stage/);

  // stop emits valid empty JSON
  const stop = runAw(['hook', 'stop', '--cursor'], {
    cwd: root,
    env,
    input: JSON.stringify({
      hook_event_name: 'stop',
      conversation_id: 'cursor-aw-1',
      workspace_roots: [root],
    }),
  });
  assert.equal(stop.status, 0, stop.stderr);
  const stopOut = JSON.parse(stop.stdout);
  assertValidCursorSchema('stop', stopOut);
  assert.deepEqual(stopOut, {});
});

test('aw-memory doctor --harness cursor --json checks hooks, rtk, global_files, scheduler, and hook_errors', async (t) => {
  const base = await fixture(t, 'aw-cursor-doctor-');
  const home = join(base, 'home');
  const repo = join(base, 'repo');
  const cursorDir = join(home, '.cursor');
  const agentsRoot = join(home, '.agents');
  const binDir = join(base, 'bin');
  await mkdir(home, { recursive: true });
  await mkdir(repo, { recursive: true });
  await mkdir(cursorDir, { recursive: true });
  await mkdir(join(agentsRoot, 'skills'), { recursive: true });
  await mkdir(join(agentsRoot, 'references'), { recursive: true });
  await mkdir(binDir, { recursive: true });

  await execFile('git', ['init', '-q'], { cwd: repo });
  await symlink(join(agentsRoot, 'skills'), join(cursorDir, 'skills'));
  await symlink(join(agentsRoot, 'references'), join(cursorDir, 'references'));

  const fakeRtk = join(binDir, 'rtk');
  await writeFile(fakeRtk, '#!/bin/sh\nexit 0\n', 'utf8');
  await chmod(fakeRtk, 0o755);

  const cursorHooksPath = join(cursorDir, 'hooks.json');
  const env = cleanEnv({
    HOME: home,
    AW_HOME: home,
    AW_MEMORY_BIN: CLI,
    AW_CURSOR_USER_SETTINGS: cursorHooksPath,
    PATH: `${binDir}:${process.env.PATH ?? ''}`,
  });

  assert.equal(runAw(['init'], { cwd: repo, env }).status, 0);
  assert.equal(runAw(['hooks', 'install', '--user', '--targets', 'cursor', '--settings', cursorHooksPath], { cwd: repo, env }).status, 0);

  const rtkInstall = spawnSync(
    process.execPath,
    [AW_SKILLS_CLI, 'hooks', 'install', '--user', '--rtk', '--target', 'cursor', '--settings', cursorHooksPath],
    { cwd: repo, env, encoding: 'utf8' },
  );
  assert.equal(rtkInstall.status, 0, rtkInstall.stderr);

  const docRes = runAw(['doctor', '--harness', 'cursor', '--json'], { cwd: repo, env });
  assert.equal(docRes.status, 0, docRes.stderr);
  const report = JSON.parse(docRes.stdout);
  assert.equal(report.harness, 'cursor');
  assert.equal(report.checks.hooks.ok, true);
  assert.equal(report.checks.hooks.installed, true);
  assert.equal(report.checks.rtk.ok, true);
  assert.equal(report.checks.rtk.hook_configured, true);
  assert.equal(report.checks.global_files.ok, true);

  // Removing skills symlink makes global_files fail
  await rm(join(cursorDir, 'skills'));
  const failRes = runAw(['doctor', '--harness', 'cursor', '--json'], { cwd: repo, env });
  assert.equal(failRes.status, 0, failRes.stderr);
  const failReport = JSON.parse(failRes.stdout);
  assert.equal(failReport.checks.global_files.ok, false);
  assert.equal(failReport.healthy, false);
});

test('setup-detect detects Cursor via cursor-agent, grok-build, and Grok Build.app', unixOnly, async (t) => {
  const base = await fixture(t, 'aw-cursor-detect-');
  const fakeExec = async (dir, name) => {
    const p = join(dir, name);
    await writeFile(p, '#!/bin/sh\nexit 0\n', 'utf8');
    await chmod(p, 0o755);
    return p;
  };
  const makeCtx = async (sub) => {
    const root = join(base, sub);
    const home = join(root, 'home');
    const bin = join(root, 'bin');
    const apps = join(root, 'Applications');
    await mkdir(home, { recursive: true });
    await mkdir(bin, { recursive: true });
    await mkdir(apps, { recursive: true });
    return {
      home,
      bin,
      apps,
      opts: {
        home,
        platform: 'darwin',
        env: { HOME: home, PATH: bin, AW_MEMORY_DISCOVERY: 'off' },
        systemDirs: [],
        systemAppDirs: [apps],
        probeLocalModels: false,
      },
    };
  };

  const c1 = await makeCtx('agent');
  const agentBin = await fakeExec(c1.bin, 'cursor-agent');
  const d1 = await detectEnvironment(c1.opts);
  assert.deepEqual(d1.apps.cursor.cli, { found: true, path: agentBin });
  assert.equal(d1.apps.cursor.detected, true);

  const c2 = await makeCtx('grok');
  const grokBin = await fakeExec(c2.bin, 'grok-build');
  const d2 = await detectEnvironment(c2.opts);
  assert.deepEqual(d2.apps.cursor.cli, { found: true, path: grokBin });
  assert.equal(d2.apps.cursor.detected, true);

  // cursor is preferred when both cursor and grok-build exist
  const cursorBin = await fakeExec(c2.bin, 'cursor');
  const d3 = await detectEnvironment(c2.opts);
  assert.deepEqual(d3.apps.cursor.cli, { found: true, path: cursorBin });

  const c3 = await makeCtx('grok-app');
  const grokApp = join(c3.apps, 'Grok Build.app');
  await mkdir(grokApp, { recursive: true });
  const d4 = await detectEnvironment(c3.opts);
  assert.deepEqual(d4.apps.cursor.desktop, { found: true, path: grokApp });
  assert.equal(d4.apps.cursor.detected, true);
});
