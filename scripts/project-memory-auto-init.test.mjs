import { execFile as execFileCallback, spawn, spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromRepoRoot } from './lib/paths.mjs';
import {
  USER_NON_GIT_CHOICES_FILENAME,
  machineContext,
  nonGitChoicesPath,
} from './lib/memory/ai-config.mjs';
import {
  SESSION_START_USER_GATE,
  USER_GATE,
  applyHooks,
  hookCommand,
  readPin,
} from './lib/memory/hook-install.mjs';
import { isExcludedAutoInitPath } from '../packages/mnema/lib/memory/auto-init.mjs';

const execFile = promisify(execFileCallback);
const CLI = fromRepoRoot('scripts', 'aw-memory.mjs');
const MCP = fromRepoRoot('scripts', 'aw-memory-mcp.mjs');
const unixOnly = { skip: process.platform === 'win32' ? 'POSIX sh hook gates are Unix-only here' : false };

function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(AW_MEMORY_|AW_HOME|AW_USER_SETTINGS|MNEMA_|CLAUDE_PROJECT_DIR|CLAUDE_SESSION_ID)/.test(key)) {
      delete env[key];
    }
  }
  return { ...env, AW_MEMORY_DISCOVERY: 'off', ...extra };
}

async function makeSandbox(t, prefix = 'aw-auto-init-') {
  const base = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  t.after(() => rm(base, { recursive: true, force: true }));
  const home = join(base, 'home');
  await mkdir(home, { recursive: true });
  return { base, home };
}

async function git(cwd, ...args) {
  return execFile(
    'git',
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args],
    { cwd },
  );
}

function runCli(args, { cwd, env, input } = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    env,
    input,
    encoding: 'utf8',
    timeout: 60_000,
  });
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
    throw error;
  }
}

class McpClient {
  constructor(args, { env, cwd, t } = {}) {
    this.child = spawn(process.execPath, [MCP, ...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
      ...(env ? { env } : {}),
      ...(cwd ? { cwd } : {}),
    });
    this.nextId = 1;
    this.pending = new Map();
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      if (!line.trim()) return;
      const msg = JSON.parse(line);
      const waiter = this.pending.get(msg.id);
      if (waiter) {
        this.pending.delete(msg.id);
        waiter(msg);
      }
    });
    if (t) {
      t.after(() => {
        if (this.child.exitCode === null && !this.child.killed) {
          this.child.kill('SIGKILL');
        }
      });
    }
  }

  request(method, params) {
    const id = this.nextId++;
    const promise = new Promise((resolve) => this.pending.set(id, resolve));
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    return promise;
  }

  async initialize() {
    const res = await this.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'aw-auto-init-test', version: '0.0.0' },
    });
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    return res;
  }

  async listTools() {
    const res = await this.request('tools/list', {});
    assert.equal(res.error, undefined);
    return res.result.tools;
  }

  async call(name, args = {}) {
    const res = await this.request('tools/call', { name, arguments: args });
    assert.equal(res.error, undefined, `tools/call ${name} protocol error: ${JSON.stringify(res.error)}`);
    return res.result;
  }

  async close() {
    this.child.stdin.end();
    await new Promise((resolve) => {
      if (this.child.exitCode !== null) return resolve();
      const timer = setTimeout(() => {
        if (this.child.exitCode === null) this.child.kill('SIGKILL');
        resolve();
      }, 3000);
      timer.unref();
      this.child.once('close', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

test('(a) git repo in $TMPDIR does not auto-init by default and SESSION_START_USER_GATE fast-exits without Node', unixOnly, async (t) => {
  const { base, home } = await makeSandbox(t);
  const repo = join(base, 'tmp-repo');
  await mkdir(repo, { recursive: true });
  await git(repo, 'init', '-q', '-b', 'main');

  const env = cleanEnv({ HOME: home, AW_HOME: home });
  const hookRes = runCli(['hook', 'session-start'], {
    cwd: repo,
    env,
    input: JSON.stringify({ session_id: 's-tmp-off', cwd: repo, source: 'startup' }),
  });
  assert.equal(hookRes.status, 0, hookRes.stderr);
  assert.equal(hookRes.stdout, '');
  assert.equal(await exists(join(repo, '.aw')), false);

  const client = new McpClient(['--root', repo], { env, t });
  try {
    await client.initialize();
    const statusRes = await client.call('mnema_status');
    assert.equal(statusRes.isError, undefined);
    assert.equal(statusRes.structuredContent.initialized, false);
    assert.equal(statusRes.structuredContent.auto_initialized, false);
    assert.equal(statusRes.structuredContent.excluded, true);
    assert.equal(statusRes.structuredContent.status, 'excluded');

    const bootRes = await client.call('mnema_boot', {});
    assert.equal(bootRes.isError, true);
    assert.equal(bootRes.structuredContent.diagnostics[0].code, 'ledger.missing');
  } finally {
    await client.close();
  }
  assert.equal(await exists(join(repo, '.aw')), false);

  // SESSION_START_USER_GATE exits 0 without starting Node when in $TMPDIR without ALLOW_TMP.
  const nodeBin = join(base, 'node-bin');
  await mkdir(nodeBin, { recursive: true });
  await symlink(process.execPath, join(nodeBin, 'node'));
  const marker = join(base, 'node-ran');
  const stub = join(base, 'stub.mjs');
  await writeFile(stub, `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'ran');\n`, 'utf8');
  const cmd = hookCommand('session-start', stub, { gate: true });
  assert.ok(cmd.startsWith(SESSION_START_USER_GATE));

  const gateBlocked = spawnSync('/bin/sh', ['-c', cmd], {
    cwd: repo,
    encoding: 'utf8',
    env: { HOME: home, PATH: `${nodeBin}:/usr/bin:/bin`, CLAUDE_PROJECT_DIR: repo, AW_MEMORY_BIN: stub },
  });
  assert.equal(gateBlocked.status, 0, gateBlocked.stderr);
  assert.equal(gateBlocked.stdout, '');
  assert.equal(await exists(marker), false, 'gate fast-exited without starting Node');

  // With AW_MEMORY_AUTO_INIT_ALLOW_TMP=1, the gate lets session-start through.
  const gateAllowed = spawnSync('/bin/sh', ['-c', cmd], {
    cwd: repo,
    encoding: 'utf8',
    env: {
      HOME: home,
      PATH: `${nodeBin}:/usr/bin:/bin`,
      CLAUDE_PROJECT_DIR: repo,
      AW_MEMORY_BIN: stub,
      AW_MEMORY_AUTO_INIT_ALLOW_TMP: '1',
    },
  });
  assert.equal(gateAllowed.status, 0, gateAllowed.stderr);
  assert.equal(await exists(marker), true, 'AW_MEMORY_AUTO_INIT_ALLOW_TMP=1 passes the shell gate');

  // Existing .aw/memory and .mnema stores inside $TMPDIR pass SESSION_START_USER_GATE without ALLOW_TMP.
  for (const [label, storeRel] of [['aw', join('.aw', 'memory')], ['mnema', '.mnema']]) {
    const existingRepo = join(base, `existing-${label}`);
    await mkdir(join(existingRepo, storeRel), { recursive: true });
    await git(existingRepo, 'init', '-q', '-b', 'main');
    const existingMarker = join(base, `node-ran-${label}`);
    const existingStub = join(base, `stub-${label}.mjs`);
    await writeFile(existingStub, `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(existingMarker)}, 'ran');\n`, 'utf8');
    const existingCmd = hookCommand('session-start', existingStub, { gate: true });
    const res = spawnSync('/bin/sh', ['-c', existingCmd], {
      cwd: existingRepo,
      encoding: 'utf8',
      env: { HOME: home, PATH: `${nodeBin}:/usr/bin:/bin`, CLAUDE_PROJECT_DIR: existingRepo, AW_MEMORY_BIN: existingStub },
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(await exists(existingMarker), true, `existing ${storeRel} passes SESSION_START_USER_GATE without ALLOW_TMP`);
  }
});

test('(b) AW_MEMORY_AUTO_INIT_ALLOW_TMP=1 auto-initializes across Claude, Codex, Antigravity, and Cursor user hooks', unixOnly, async (t) => {
  const { base, home } = await makeSandbox(t);
  const awHome = join(base, 'aw-home');
  await mkdir(awHome, { recursive: true });

  // 1. Claude user gate (trusted): subdir auto-initializes main checkout, writes team files/pin/shim, registers in AW_HOME.
  const claudeRepo = join(base, 'claude-repo');
  const claudeSub = join(claudeRepo, 'packages', 'api');
  await mkdir(claudeSub, { recursive: true });
  await git(claudeRepo, 'init', '-q', '-b', 'main');
  await writeFile(join(claudeRepo, 'README.md'), '# Demo\n', 'utf8');
  await git(claudeRepo, 'add', 'README.md');
  await git(claudeRepo, 'commit', '-q', '-m', 'init');

  const nodeBin = join(base, 'node-bin');
  await mkdir(nodeBin, { recursive: true });
  await symlink(process.execPath, join(nodeBin, 'node'));

  const claudeCmd = hookCommand('session-start', CLI, { gate: true });
  const claudeEnv = cleanEnv({
    HOME: home,
    AW_HOME: awHome,
    PATH: `${nodeBin}:/usr/bin:/bin`,
    CLAUDE_PROJECT_DIR: claudeSub,
    AW_MEMORY_AUTO_INIT_ALLOW_TMP: '1',
    AW_MEMORY_DISCOVERY: 'on',
  });
  const claudeOut = spawnSync('/bin/sh', ['-c', claudeCmd], {
    cwd: claudeSub,
    input: JSON.stringify({ session_id: 's-claude-sub', cwd: claudeSub, source: 'startup' }),
    encoding: 'utf8',
    env: claudeEnv,
    timeout: 60_000,
  });
  assert.equal(claudeOut.status, 0, claudeOut.stderr);
  const claudePayload = JSON.parse(claudeOut.stdout);
  assert.equal(claudePayload.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(claudePayload.hookSpecificOutput.additionalContext, /aw-memory/);
  assert.equal(await exists(join(claudeRepo, '.aw', 'memory', 'events.jsonl')), true);
  assert.equal(await exists(join(claudeSub, '.aw')), false, 'must init repo root, not subdir');
  assert.equal(await exists(join(claudeRepo, '.aw', 'memory', '.gitignore')), true);
  assert.equal(await exists(join(claudeRepo, '.gitattributes')), true);
  assert.equal(await exists(join(claudeRepo, '.git', 'aw-memory-bin')), true);
  assert.equal(await exists(join(claudeRepo, '.aw', 'bin', 'aw-memory')), true);

  const registry = JSON.parse(await readFile(join(awHome, '.aw-memory', 'projects.json'), 'utf8'));
  assert.ok(registry.projects.some((p) => p.root === claudeRepo), 'registered in AW_HOME/.aw-memory/projects.json');
  assert.equal(await exists(join(home, '.aw-memory', 'projects.json')), false, 'AW_HOME overrides HOME');

  // 2. Linked worktree (trusted): fresh repo with worktree auto-initializes main checkout, not worktree.
  const wtMain = join(base, 'wt-main');
  await mkdir(wtMain, { recursive: true });
  await git(wtMain, 'init', '-q', '-b', 'main');
  await writeFile(join(wtMain, 'README.md'), '# WT\n', 'utf8');
  await git(wtMain, 'add', 'README.md');
  await git(wtMain, 'commit', '-q', '-m', 'init');
  const wtDir = join(base, 'wt-branch');
  await git(wtMain, 'worktree', 'add', '-q', wtDir, '-b', 'wt-auto');

  const wtOut = spawnSync('/bin/sh', ['-c', claudeCmd], {
    cwd: wtDir,
    input: JSON.stringify({ session_id: 's-wt', cwd: wtDir, source: 'startup' }),
    encoding: 'utf8',
    env: { ...claudeEnv, CLAUDE_PROJECT_DIR: wtDir, AW_MEMORY_DISCOVERY: 'off' },
    timeout: 60_000,
  });
  assert.equal(wtOut.status, 0, wtOut.stderr);
  assert.equal(await exists(join(wtMain, '.aw', 'memory', 'events.jsonl')), true);
  assert.equal(await exists(join(wtDir, '.aw')), false, 'must not create store inside linked worktree');
  const registryAfterOff = JSON.parse(await readFile(join(awHome, '.aw-memory', 'projects.json'), 'utf8'));
  assert.equal(registryAfterOff.projects.some((p) => p.root === wtMain), false, 'AW_MEMORY_DISCOVERY=off skips registry');

  // 3. Codex user, Antigravity user, Cursor user (untrusted user hooks ignore CLAUDE_PROJECT_DIR and auto-init store at repo root).
  const decoyDir = join(base, 'decoy-dir');
  await mkdir(decoyDir, { recursive: true });
  await git(decoyDir, 'init', '-q', '-b', 'main');

  const untrustedCases = [
    {
      name: 'codex',
      args: ['hook', 'session-start', '--codex-user'],
      makeInput: (dir) => JSON.stringify({ session_id: 's-codex', cwd: dir, source: 'startup' }),
      checkStdout: (stdout) => assert.match(JSON.parse(stdout).hookSpecificOutput.additionalContext, /aw-memory/),
    },
    {
      name: 'antigravity',
      args: ['hook', 'session-start', '--antigravity-user'],
      makeInput: (dir) => JSON.stringify({ conversationId: 'c-agy', hookEventName: 'SessionStart', cwd: dir }),
      checkStdout: (stdout) => assert.match(JSON.parse(stdout).injectSteps[0].systemMessage.systemMessage, /aw-memory/),
    },
    {
      name: 'cursor',
      args: ['hook', 'session-start', '--cursor-user'],
      makeInput: (dir) => JSON.stringify({ session_id: 's-cur', cwd: dir }),
      checkStdout: (stdout) => assert.match(JSON.parse(stdout).additional_context, /aw-memory/),
    },
  ];

  for (const item of untrustedCases) {
    const repo = join(base, `repo-${item.name}`);
    const sub = join(repo, 'src');
    await mkdir(sub, { recursive: true });
    await git(repo, 'init', '-q', '-b', 'main');
    const res = runCli(item.args, {
      cwd: home,
      env: cleanEnv({
        HOME: home,
        AW_HOME: awHome,
        CLAUDE_PROJECT_DIR: decoyDir,
        AW_MEMORY_AUTO_INIT_ALLOW_TMP: '1',
      }),
      input: item.makeInput(sub),
    });
    assert.equal(res.status, 0, `${item.name} stderr: ${res.stderr}`);
    item.checkStdout(res.stdout);
    assert.equal(await exists(join(repo, '.aw', 'memory', 'events.jsonl')), true, `${item.name} created .aw/memory at main root`);
    assert.equal(await exists(join(sub, '.aw')), false, `${item.name} did not init subdir`);
    assert.equal(await exists(join(repo, '.git', 'aw-memory-bin')), false, `${item.name} untrusted skips pin`);
    assert.equal(await exists(join(repo, '.aw', 'bin', 'aw-memory')), false, `${item.name} untrusted skips shim`);
  }
  assert.equal(await exists(join(decoyDir, '.aw')), false, 'untrusted user hooks must ignore CLAUDE_PROJECT_DIR');
});

test('(c) legacy .mnema/ repos (events.jsonl or policy.yaml) never create .aw/memory/ on session-start, mnema_boot, or mnema_status', async (t) => {
  const { base, home } = await makeSandbox(t);
  const env = cleanEnv({ HOME: home, AW_HOME: home, AW_MEMORY_AUTO_INIT_ALLOW_TMP: '1' });

  const eventsOnly = join(base, 'legacy-events');
  await mkdir(join(eventsOnly, '.mnema'), { recursive: true });
  await git(eventsOnly, 'init', '-q', '-b', 'main');
  await writeFile(join(eventsOnly, '.mnema', 'events.jsonl'), '', 'utf8');

  const policyOnly = join(base, 'legacy-policy');
  await mkdir(join(policyOnly, '.mnema'), { recursive: true });
  await git(policyOnly, 'init', '-q', '-b', 'main');
  await writeFile(join(policyOnly, '.mnema', 'policy.yaml'), 'version: 1\n', 'utf8');

  for (const { repo, hasLedger } of [
    { repo: eventsOnly, hasLedger: true },
    { repo: policyOnly, hasLedger: false },
  ]) {
    const hookRes = runCli(['hook', 'session-start'], {
      cwd: repo,
      env,
      input: JSON.stringify({ session_id: 's-leg', cwd: repo, source: 'startup' }),
    });
    assert.equal(hookRes.status, 0, hookRes.stderr);
    assert.equal(await exists(join(repo, '.aw')), false);

    const client = new McpClient(['--root', repo], { env, t });
    try {
      await client.initialize();
      const statusRes = await client.call('mnema_status');
      assert.equal(statusRes.isError, undefined);
      assert.equal(statusRes.structuredContent.initialized, true);
      assert.equal(statusRes.structuredContent.store_dir, '.mnema');

      const bootRes = await client.call('mnema_boot', {});
      if (hasLedger) {
        assert.equal(bootRes.isError, undefined);
        assert.match(bootRes.content[0].text, /Project Memory Boot Context/);
        assert.match(bootRes.content[0].text, /memory empty/);
      } else {
        assert.equal(bootRes.isError, true);
        assert.equal(bootRes.structuredContent.diagnostics[0].code, 'ledger.missing');
        assert.match(bootRes.structuredContent.diagnostics[0].path, /\.mnema/);
      }
    } finally {
      await client.close();
    }
    assert.equal(await exists(join(repo, '.aw')), false);
  }
});

test('(d) non-git folder emits <=450-char directive, bootstrap-repo initializes git+memory, and --decline silences prompts', async (t) => {
  const { base, home } = await makeSandbox(t);
  const awHome = join(base, 'aw-home');
  await mkdir(awHome, { recursive: true });
  const env = cleanEnv({
    HOME: home,
    AW_HOME: awHome,
    AW_MEMORY_AUTO_INIT_ALLOW_TMP: '1',
    AW_MEMORY_DISCOVERY: 'on',
  });

  const nonGit = join(base, 'notes-folder');
  await mkdir(nonGit, { recursive: true });

  const promptRes = runCli(['hook', 'session-start'], {
    cwd: nonGit,
    env,
    input: JSON.stringify({ session_id: 's-ng-1', cwd: nonGit, source: 'startup' }),
  });
  assert.equal(promptRes.status, 0, promptRes.stderr);
  const directive = JSON.parse(promptRes.stdout).hookSpecificOutput.additionalContext;
  assert.ok(directive.length <= 450, `directive must be <= 450 chars, got ${directive.length}`);
  assert.match(directive, /aw-memory bootstrap-repo --name/);
  assert.match(directive, /aw-memory bootstrap-repo --decline/);
  assert.equal(await exists(join(nonGit, '.git')), false);
  assert.equal(await exists(join(nonGit, '.aw')), false);

  // Decline writes non-git-choices.json in AW_HOME and silences future session-start prompts.
  const declineRes = runCli(['bootstrap-repo', '--decline', '--path', nonGit, '--json'], { cwd: base, env });
  assert.equal(declineRes.status, 0, declineRes.stderr);
  const declineJson = JSON.parse(declineRes.stdout);
  assert.equal(declineJson.action, 'declined');
  assert.equal(declineJson.declined, true);

  const choicesPath = nonGitChoicesPath(machineContext({ env }));
  assert.equal(choicesPath, join(awHome, '.aw-memory', USER_NON_GIT_CHOICES_FILENAME));
  const choices = JSON.parse(await readFile(choicesPath, 'utf8'));
  assert.equal(choices.choices[nonGit].declined, true);

  const silencedRes = runCli(['hook', 'session-start'], {
    cwd: nonGit,
    env,
    input: JSON.stringify({ session_id: 's-ng-2', cwd: nonGit, source: 'startup' }),
  });
  assert.equal(silencedRes.status, 0, silencedRes.stderr);
  assert.equal(silencedRes.stdout, '');

  // Bootstrap --name initializes git -b main, .aw/memory/, team files, projects.json, and clears decline.
  const bootRes = runCli(['bootstrap-repo', '--name', 'demo', '--path', nonGit, '--json'], { cwd: base, env });
  assert.equal(bootRes.status, 0, bootRes.stderr);
  const bootJson = JSON.parse(bootRes.stdout);
  assert.equal(bootJson.action, 'bootstrapped');
  assert.equal(bootJson.name, 'demo');
  assert.equal(bootJson.store_dir, '.aw/memory');
  assert.equal((await readFile(join(nonGit, '.git', 'HEAD'), 'utf8')).trim(), 'ref: refs/heads/main');
  assert.equal(await exists(join(nonGit, '.aw', 'memory', 'events.jsonl')), true);
  assert.equal(await exists(join(nonGit, '.aw', 'memory', '.gitignore')), true);
  assert.equal(await exists(join(nonGit, '.gitattributes')), true);
  assert.equal(await exists(join(nonGit, '.git', 'aw-memory-bin')), true);
  assert.equal(await exists(join(nonGit, '.aw', 'bin', 'aw-memory')), true);

  const registry = JSON.parse(await readFile(join(awHome, '.aw-memory', 'projects.json'), 'utf8'));
  assert.ok(registry.projects.some((p) => p.root === nonGit));
  const choicesAfter = JSON.parse(await readFile(choicesPath, 'utf8'));
  assert.equal(choicesAfter.choices[nonGit], undefined);
});

test('(e) MCP parity: tools/list, mnema_boot, mnema_status, and mnema_bootstrap_repo match CLI --json and respect gates', async (t) => {
  const { base, home } = await makeSandbox(t);
  const envAllow = cleanEnv({ HOME: home, AW_HOME: home, AW_MEMORY_AUTO_INIT_ALLOW_TMP: '1' });
  const envDefault = cleanEnv({ HOME: home, AW_HOME: home });

  // tools/list + mnema_status parity on uninitialized git repo
  const repoA = join(base, 'mcp-repo-a');
  const repoB = join(base, 'mcp-repo-b');
  await mkdir(repoA, { recursive: true });
  await mkdir(repoB, { recursive: true });
  await git(repoA, 'init', '-q', '-b', 'main');
  await git(repoB, 'init', '-q', '-b', 'main');

  const cliStatus = JSON.parse(runCli(['status', '--root', repoA, '--json'], { cwd: repoA, env: envAllow }).stdout);
  assert.equal(cliStatus.initialized, true);
  assert.equal(cliStatus.auto_initialized, true);
  assert.equal(cliStatus.store_dir, '.aw/memory');

  const clientB = new McpClient(['--root', repoB], { env: envAllow, t });
  try {
    await clientB.initialize();
    const tools = await clientB.listTools();
    const names = new Set(tools.map((tool) => tool.name));
    assert.ok(names.has('mnema_status'));
    assert.ok(names.has('mnema_bootstrap_repo'));

    const mcpStatus = await clientB.call('mnema_status');
    assert.equal(mcpStatus.isError, undefined);
    assert.equal(mcpStatus.structuredContent.initialized, true);
    assert.equal(mcpStatus.structuredContent.auto_initialized, true);
    assert.equal(mcpStatus.structuredContent.store_dir, cliStatus.store_dir);
    assert.equal(mcpStatus.structuredContent.status, cliStatus.status);
    assert.deepEqual(mcpStatus.structuredContent.counts, cliStatus.counts);
  } finally {
    await clientB.close();
  }

  // mnema_boot auto-initializes uninitialized git repo when allowed
  const repoBoot = join(base, 'mcp-repo-boot');
  await mkdir(repoBoot, { recursive: true });
  await git(repoBoot, 'init', '-q', '-b', 'main');
  const clientBoot = new McpClient(['--root', repoBoot], { env: envAllow, t });
  try {
    await clientBoot.initialize();
    const res = await clientBoot.call('mnema_boot', {});
    assert.equal(res.isError, undefined);
    assert.equal(await exists(join(repoBoot, '.aw', 'memory', 'events.jsonl')), true);
  } finally {
    await clientBoot.close();
  }

  // mnema_bootstrap_repo parity with CLI bootstrap-repo --json
  const plainCli = join(base, 'plain-cli');
  const plainMcp = join(base, 'plain-mcp');
  await mkdir(plainCli, { recursive: true });
  await mkdir(plainMcp, { recursive: true });
  const cliBoot = JSON.parse(runCli(['bootstrap-repo', '--path', plainCli, '--name', 'parity', '--json'], { cwd: base, env: envAllow }).stdout);
  const clientNg = new McpClient(['--root', plainMcp], { env: envAllow, t });
  try {
    await clientNg.initialize();
    const mcpBoot = await clientNg.call('mnema_bootstrap_repo', { name: 'parity' });
    assert.equal(mcpBoot.isError, undefined);
    assert.equal(mcpBoot.structuredContent.action, cliBoot.action);
    assert.equal(mcpBoot.structuredContent.name, cliBoot.name);
    assert.equal(mcpBoot.structuredContent.store_dir, cliBoot.store_dir);
    assert.equal(mcpBoot.structuredContent.git, cliBoot.git);
  } finally {
    await clientNg.close();
  }

  // mnema_bootstrap_repo { decline: true } parity with CLI --decline --json
  const declineCli = join(base, 'plain-decline-cli');
  const declineMcp = join(base, 'plain-decline-mcp');
  await mkdir(declineCli, { recursive: true });
  await mkdir(declineMcp, { recursive: true });
  const cliDec = JSON.parse(runCli(['bootstrap-repo', '--path', declineCli, '--decline', '--json'], { cwd: base, env: envAllow }).stdout);
  const clientDec = new McpClient(['--root', declineMcp], { env: envAllow, t });
  try {
    await clientDec.initialize();
    const mcpDec = await clientDec.call('mnema_bootstrap_repo', { decline: true });
    assert.equal(mcpDec.isError, undefined);
    assert.equal(mcpDec.structuredContent.action, cliDec.action);
    assert.equal(mcpDec.structuredContent.declined, cliDec.declined);
    assert.equal(mcpDec.structuredContent.declined, true);
    const savedChoices = JSON.parse(await readFile(nonGitChoicesPath(machineContext({ env: envAllow })), 'utf8'));
    assert.equal(savedChoices.choices[declineMcp].declined, true);
  } finally {
    await clientDec.close();
  }

  // Default $TMPDIR gate + excluded path block via MCP
  const excludedDir = join(base, 'app', 'node_modules', 'pkg');
  await mkdir(excludedDir, { recursive: true });
  const clientExcl = new McpClient(['--root', excludedDir], { env: envAllow, t });
  try {
    await clientExcl.initialize();
    const st = await clientExcl.call('mnema_status');
    assert.equal(st.structuredContent.status, 'excluded');
    assert.equal(st.structuredContent.excluded, true);
    const bs = await clientExcl.call('mnema_bootstrap_repo', { name: 'nope' });
    assert.equal(bs.isError, true);
    assert.equal(bs.structuredContent.diagnostics[0].code, 'bootstrap.excluded_path');
  } finally {
    await clientExcl.close();
  }

  const uninitTmp = join(base, 'uninit-no-tmp-flag');
  await mkdir(uninitTmp, { recursive: true });
  await git(uninitTmp, 'init', '-q', '-b', 'main');
  const clientGate = new McpClient(['--root', uninitTmp], { env: envDefault, t });
  try {
    await clientGate.initialize();
    const st = await clientGate.call('mnema_status');
    assert.equal(st.structuredContent.status, 'excluded');
    assert.equal(st.structuredContent.initialized, false);
    const bt = await clientGate.call('mnema_boot', {});
    assert.equal(bt.isError, true);
    assert.equal(bt.structuredContent.diagnostics[0].code, 'ledger.missing');
  } finally {
    await clientGate.close();
  }
});

test('(f) excluded paths ($HOME, ~/.cache, node_modules, *.utm, tor_vm/shared, /Users/vault) never auto-init or emit non-git prompts', async (t) => {
  const { base, home } = await makeSandbox(t);
  const env = cleanEnv({ HOME: home, AW_HOME: home, AW_MEMORY_AUTO_INIT_ALLOW_TMP: '1' });

  const cacheSub = join(home, '.cache', 'pip');
  const nodeModSub = join(base, 'proj', 'node_modules', 'pkg');
  const utmDir = join(base, 'vm.utm');
  const torShared = join(base, 'tor_vm', 'shared');
  for (const dir of [cacheSub, nodeModSub, utmDir, torShared]) {
    await mkdir(dir, { recursive: true });
  }
  await git(home, 'init', '-q', '-b', 'main');
  await git(utmDir, 'init', '-q', '-b', 'main');

  for (const dir of [home, cacheSub, nodeModSub, utmDir, torShared]) {
    const res = runCli(['hook', 'session-start'], {
      cwd: dir,
      env,
      input: JSON.stringify({ session_id: 's-excl', cwd: dir, source: 'startup' }),
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, '', `expected empty stdout for ${dir}`);
    assert.equal(await exists(join(dir, '.aw')), false, `must not create .aw in ${dir}`);

    const st = JSON.parse(runCli(['status', '--root', dir, '--json'], { cwd: dir, env }).stdout);
    assert.equal(st.excluded, true, `status excluded for ${dir}`);
    assert.equal(st.status, 'excluded');
    assert.equal(st.initialized, false);
  }

  // /Users/vault check without touching the real filesystem path.
  assert.equal(isExcludedAutoInitPath('/Users/vault/proj', { env, allowTmp: true }), true);

  if (process.platform !== 'win32') {
    const cmd = hookCommand('session-start', CLI, { gate: true });
    for (const dir of [home, cacheSub, nodeModSub, utmDir, torShared, '/Users/vault/proj']) {
      const gated = spawnSync('/bin/sh', ['-c', cmd], {
        cwd: base,
        encoding: 'utf8',
        env: { HOME: home, PATH: '/usr/bin:/bin', CLAUDE_PROJECT_DIR: dir, AW_MEMORY_AUTO_INIT_ALLOW_TMP: '1' },
      });
      assert.equal(gated.status, 0, gated.stderr);
      assert.equal(gated.stdout, '', `shell gate must fast-exit for ${dir}`);
    }
    assert.ok(USER_GATE.includes('.aw/memory'));
  }
});

test('(g) applyShim and gitCommonDir refuse symlinks safely', async (t) => {
  const { base } = await makeSandbox(t);

  // 1. Symlinked .aw/bin/aw-memory target is skipped without modifying decoy.
  const decoyFile = join(base, 'decoy-shim');
  await writeFile(decoyFile, 'keep-me\n', 'utf8');
  const symTargetProj = join(base, 'sym-shim-target');
  await mkdir(join(symTargetProj, '.aw', 'bin'), { recursive: true });
  await symlink(decoyFile, join(symTargetProj, '.aw', 'bin', 'aw-memory'));
  const symTargetRes = await applyHooks(symTargetProj, { targets: ['claude'], userSettings: join(base, 'no-user.json') });
  assert.equal(symTargetRes.shim.result, 'skipped');
  assert.match(symTargetRes.shim.reason, /symlink/);
  assert.equal(await readFile(decoyFile, 'utf8'), 'keep-me\n');

  // 2. Symlinked .aw/bin directory is skipped without writing into outside dir.
  const outsideBinDir = join(base, 'outside-bin');
  await mkdir(outsideBinDir, { recursive: true });
  const symDirProj = join(base, 'sym-shim-dir');
  await mkdir(join(symDirProj, '.aw'), { recursive: true });
  await symlink(outsideBinDir, join(symDirProj, '.aw', 'bin'));
  const symDirRes = await applyHooks(symDirProj, { targets: ['claude'], userSettings: join(base, 'no-user.json') });
  assert.equal(symDirRes.shim.result, 'skipped');
  assert.match(symDirRes.shim.reason, /symlink/);
  assert.equal(await exists(join(outsideBinDir, 'aw-memory')), false);

  // 3. Symlinked .git is refused by gitCommonDir (readPin returns null, applyPin skips).
  const victim = join(base, 'victim-git');
  await mkdir(victim, { recursive: true });
  await git(victim, 'init', '-q', '-b', 'main');
  const attackerGit = join(base, 'attacker-git');
  await mkdir(attackerGit, { recursive: true });
  await symlink(join(victim, '.git'), join(attackerGit, '.git'));
  assert.equal(await readPin(attackerGit), null);
  const gitSymRes = await applyHooks(attackerGit, { targets: ['claude'], userSettings: join(base, 'no-user.json') });
  assert.equal(gitSymRes.pin.result, 'skipped');
  assert.equal(await exists(join(victim, '.git', 'aw-memory-bin')), false);

  // 4. Worktree .git file with symlinked commondir is refused by gitCommonDir.
  const wtFake = join(base, 'wt-fake');
  const fakeGitDir = join(base, 'fake-gitdir');
  await mkdir(wtFake, { recursive: true });
  await mkdir(fakeGitDir, { recursive: true });
  await writeFile(join(wtFake, '.git'), `gitdir: ${fakeGitDir}\n`, 'utf8');
  await symlink(join(victim, '.git'), join(fakeGitDir, 'commondir'));
  assert.equal(await readPin(wtFake), null);
  const commondirRes = await applyHooks(wtFake, { targets: ['claude'], userSettings: join(base, 'no-user.json') });
  assert.equal(commondirRes.pin.result, 'skipped');
  assert.equal(await exists(join(victim, '.git', 'aw-memory-bin')), false);
});
