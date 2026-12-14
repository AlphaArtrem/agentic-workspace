import { execFile as execFileCallback, spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromRepoRoot } from './lib/paths.mjs';
import {
  HOOK_TARGETS,
  OPENCODE_HOOKS_PATH,
  OPENCODE_PLUGIN_DIR_NAME,
  OPENCODE_PROJECT_HOOK_MARKER,
  OPENCODE_USER_HOOK_MARKER,
  applyHooks,
  applyUserHooks,
  hookStatus,
  inspectOpenCodePlugin,
  opencodeUserConfigDir,
  opencodeUserPluginDir,
  renderHookChanges,
  renderOpenCodePluginIndex,
  renderOpenCodePluginPackageJson,
} from './lib/memory/hook-install.mjs';
import { APP_IDS, detectEnvironment } from './lib/memory/setup-detect.mjs';

const execFile = promisify(execFileCallback);
const CLI = fromRepoRoot('scripts', 'aw-memory.mjs');
const unixOnly = { skip: process.platform === 'win32' ? 'POSIX exec bits and ":" PATH required' : false };

function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(AW_MEMORY_|AW_HOME|AW_OPENCODE_|MNEMA_|OPENCODE_CONFIG_DIR|OPENCODE_DB_PATH|XDG_CONFIG_HOME|CLAUDE_PROJECT_DIR|CLAUDE_SESSION_ID)/.test(key)) {
      delete env[key];
    }
  }
  return { ...env, AW_MEMORY_DISCOVERY: 'off', ...extra };
}

async function fixture(t, prefix = 'aw-opencode-hooks-') {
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

async function createOpenCodeDb(dbPath, { sessions = [], parts = [] } = {}) {
  await mkdir(dirname(dbPath), { recursive: true });
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('CREATE TABLE IF NOT EXISTS session_v2 (id TEXT PRIMARY KEY, directory TEXT, time_created INTEGER, time_updated INTEGER);');
    db.exec('CREATE TABLE IF NOT EXISTS session_message (id TEXT PRIMARY KEY, session_id TEXT, seq INTEGER, type TEXT, data TEXT, time_created INTEGER);');
    db.exec('CREATE TABLE IF NOT EXISTS session_part (id TEXT PRIMARY KEY, session_id TEXT, message_id TEXT, ordinal INTEGER, call_id TEXT, type TEXT, data TEXT, time_created INTEGER, time_updated INTEGER);');
    const insertSession = db.prepare('INSERT INTO session_v2 (id, directory, time_created, time_updated) VALUES (?, ?, ?, ?);');
    for (const s of sessions) {
      insertSession.run(s.id, s.directory ?? '', s.time_created ?? 1000, s.time_updated ?? 2000);
    }
    const insertPart = db.prepare('INSERT INTO session_part (id, session_id, message_id, ordinal, call_id, type, data, time_created, time_updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);');
    for (const p of parts) {
      insertPart.run(
        p.id,
        p.session_id,
        p.message_id ?? 'msg-1',
        p.ordinal ?? 0,
        p.call_id ?? null,
        p.type ?? 'tool',
        typeof p.data === 'string' ? p.data : JSON.stringify(p.data ?? {}),
        p.time_created ?? 1000,
        p.time_updated ?? 1000,
      );
    }
  } finally {
    db.close();
  }
}

test('OpenCode user & project plugin install/uninstall uses AW names, respects AW_HOME isolation, backs up safely, and never clobbers opencode.jsonc', async (t) => {
  const dir = await fixture(t);
  const home = join(dir, 'home');
  const outerHome = join(dir, 'outer-home');
  const root = join(dir, 'repo');
  await mkdir(home, { recursive: true });
  await mkdir(outerHome, { recursive: true });
  await mkdir(root, { recursive: true });
  await execFile('git', ['init', '-q'], { cwd: root });
  const initEnv = cleanEnv({ HOME: home, AW_HOME: home });
  assert.equal(runAw(['init'], { cwd: root, env: initEnv }).status, 0);

  assert.ok(HOOK_TARGETS.includes('opencode'));
  assert.ok(APP_IDS.includes('opencode'));
  assert.equal(OPENCODE_PLUGIN_DIR_NAME, 'aw-memory');
  assert.equal(OPENCODE_HOOKS_PATH, '.opencode/plugins/aw-memory');

  // opencodeUserConfigDir precedence: AW_OPENCODE_CONFIG_DIR > MNEMA_OPENCODE_CONFIG_DIR > OPENCODE_CONFIG_DIR > home > AW_HOME!==HOME > XDG_CONFIG_HOME
  assert.equal(opencodeUserConfigDir({ HOME: outerHome, AW_HOME: home, XDG_CONFIG_HOME: join(outerHome, '.xdg') }), join(home, '.config', 'opencode'));
  assert.equal(opencodeUserConfigDir({ USERPROFILE: home, AW_HOME: home, XDG_CONFIG_HOME: join(dir, 'win-xdg') }), join(dir, 'win-xdg', 'opencode'));
  assert.equal(opencodeUserConfigDir({ HOME: home, XDG_CONFIG_HOME: join(dir, 'xdg') }), join(dir, 'xdg', 'opencode'));
  assert.equal(opencodeUserConfigDir({ AW_OPENCODE_CONFIG_DIR: join(dir, 'aw-oc') }), join(dir, 'aw-oc'));
  assert.equal(opencodeUserConfigDir({ MNEMA_OPENCODE_CONFIG_DIR: join(dir, 'mnema-oc') }), join(dir, 'mnema-oc'));
  assert.equal(opencodeUserConfigDir({ OPENCODE_CONFIG_DIR: join(dir, 'oc') }), join(dir, 'oc'));
  assert.equal(opencodeUserPluginDir({ HOME: home }), join(home, '.config', 'opencode', 'plugins', 'aw-memory'));

  const userConfigDir = opencodeUserConfigDir({ HOME: home });
  await mkdir(userConfigDir, { recursive: true });
  const jsoncPath = join(userConfigDir, 'opencode.jsonc');
  const jsoncBytes = '{\n  // keep me\n  "model": "anthropic/claude-sonnet-4-5",\n}\n';
  await writeFile(jsoncPath, jsoncBytes, 'utf8');

  const userPlugin = opencodeUserPluginDir({ HOME: home });
  const installed = await applyUserHooks({ action: 'install', target: 'opencode', bin: CLI, env: process.env, home });
  assert.equal(installed.changes[0].result, 'created');
  assert.equal(installed.changes[0].path, userPlugin);
  assert.equal(await readFile(jsoncPath, 'utf8'), jsoncBytes);

  const pkgText = await readFile(join(userPlugin, 'package.json'), 'utf8');
  const pkg = JSON.parse(pkgText);
  assert.equal(pkg.name, 'aw-memory-opencode-plugin');
  assert.equal(pkg.type, 'module');
  assert.deepEqual(pkg.exports, { '.': './index.mjs', './server': './index.mjs' });
  assert.doesNotMatch(pkgText, /mnema/i);

  const idxText = await readFile(join(userPlugin, 'index.mjs'), 'utf8');
  assert.ok(idxText.includes(OPENCODE_USER_HOOK_MARKER));
  assert.ok(idxText.includes('--opencode-user'));
  assert.ok(idxText.includes('AW_MEMORY_AUTO_INIT_ALLOW_TMP'));
  assert.ok(idxText.includes('AW_MEMORY_BIN'));
  assert.ok(idxText.indexOf("'.aw', 'memory'") < idxText.indexOf("'.mnema'"));
  assert.doesNotMatch(idxText, /(?<![/.'])\bmnema\b/i);
  assert.doesNotMatch(idxText, /AlphaArtrem/);

  const inspected = await inspectOpenCodePlugin(userPlugin, { user: true });
  assert.equal(inspected.installed, true);
  assert.deepEqual(inspected.bins, [CLI]);
  assert.equal(inspected.missing.length, 0);

  const unchanged = await applyUserHooks({ action: 'install', target: 'opencode', bin: CLI, env: process.env, home });
  assert.equal(unchanged.changes[0].result, 'unchanged');

  // Overwrite triggers .aw-backup- in plugins/ (outside pluginDir)
  await writeFile(join(userPlugin, 'index.mjs'), '// old\n', 'utf8');
  const updated = await applyUserHooks({ action: 'install', target: 'opencode', bin: CLI, env: process.env, home });
  assert.equal(updated.changes[0].result, 'updated');
  const parentEntries = await readdir(dirname(userPlugin));
  assert.ok(parentEntries.some((f) => f.startsWith('aw-memory-index.mjs.aw-backup-')));
  const pluginDirFiles = await readdir(userPlugin);
  assert.deepEqual(pluginDirFiles.sort(), ['index.mjs', 'package.json']);

  const summary = renderHookChanges(installed, { opencodeUser: true });
  assert.match(summary, /OpenCode user hooks/);

  const removed = await applyUserHooks({ action: 'uninstall', target: 'opencode', bin: CLI, env: process.env, home });
  assert.equal(removed.changes[0].result, 'removed');
  await assert.rejects(stat(userPlugin));
  assert.equal(await readFile(jsoncPath, 'utf8'), jsoncBytes);

  // Project-level install & hookStatus
  const projInstall = await applyHooks(root, { action: 'install', targets: ['opencode'] });
  assert.equal(projInstall.changes[0].result, 'created');
  assert.equal(projInstall.changes[0].path, OPENCODE_HOOKS_PATH);
  const projIdx = await readFile(join(root, OPENCODE_HOOKS_PATH, 'index.mjs'), 'utf8');
  assert.ok(projIdx.includes(OPENCODE_PROJECT_HOOK_MARKER));
  assert.ok(projIdx.includes('"--opencode"'));

  const status = await hookStatus(root, { env: initEnv, home });
  const ocStatus = status.targets.find((item) => item.target === 'opencode');
  assert.equal(ocStatus.installed, true);

  const projUnchanged = await applyHooks(root, { action: 'install', targets: ['opencode'] });
  assert.equal(projUnchanged.changes[0].result, 'unchanged');

  const projRemoved = await applyHooks(root, { action: 'uninstall', targets: ['opencode'] });
  assert.equal(projRemoved.changes[0].result, 'removed');
  await assert.rejects(stat(join(root, OPENCODE_HOOKS_PATH)));
});

test('Generated OpenCode plugin index.mjs executes mock v2.5.1 ctx with RTK rewrite, guard throw, advisory notes, and tmp isolation', unixOnly, async (t) => {
  const dir = await fixture(t);
  const home = join(dir, 'home');
  const root = join(dir, 'repo');
  const freshTmpRepo = join(dir, 'fresh-tmp-repo');
  const fakeBinDir = join(dir, 'fake-bin');
  await mkdir(home, { recursive: true });
  await mkdir(root, { recursive: true });
  await mkdir(freshTmpRepo, { recursive: true });
  await mkdir(fakeBinDir, { recursive: true });
  await execFile('git', ['init', '-q'], { cwd: root });
  await execFile('git', ['init', '-q'], { cwd: freshTmpRepo });

  const env = cleanEnv({ HOME: home, AW_HOME: home });
  assert.equal(runAw(['init'], { cwd: root, env }).status, 0);
  await mkdir(join(root, 'docs'), { recursive: true });
  await writeFile(join(root, 'docs', 'guide.md'), '# Guide\n', 'utf8');
  await mkdir(join(root, 'website', 'docs'), { recursive: true });
  await writeFile(join(root, 'website', 'docusaurus.config.js'), 'module.exports = { title: "Docs" };\n', 'utf8');
  await writeFile(join(root, 'website', 'docs', 'page.md'), '# Page\n', 'utf8');
  await writeFile(join(root, '.aw', 'memory', 'policy.yaml'), `${JSON.stringify({
    version: 1,
    mode: 'block-capable',
    blocked_commands: ['rm -rf *'],
    human_only_commands: ['git push --force'],
    context: { boot: 'lite', docs_access: 'block', human_docs: ['docs/**'] },
    upkeep: { enabled: false, catch_up_hours: 0 },
  }, null, 2)}\n`, 'utf8');

  // Fake rtk binary testing rtk 0.51.0 exit 3 ("git status"), exit 0 ("git diff"), and exit 1 no-op ("echo hi")
  const rtkPath = join(fakeBinDir, 'rtk');
  await writeFile(rtkPath, '#!/bin/sh\nif [ "$1" = "rewrite" ]; then\n  shift\n  case "$*" in\n    "git diff"*) printf "rtk %s" "$*"; exit 0 ;;\n    git*) printf "rtk %s" "$*"; exit 3 ;;\n    *) exit 1 ;;\n  esac\nfi\nexit 1\n', 'utf8');
  await chmod(rtkPath, 0o755);

  const pluginDir = join(dir, 'plugin');
  await mkdir(pluginDir, { recursive: true });
  await writeFile(join(pluginDir, 'package.json'), renderOpenCodePluginPackageJson(), 'utf8');
  await writeFile(join(pluginDir, 'index.mjs'), renderOpenCodePluginIndex({ bin: CLI, user: true, env: process.env }), 'utf8');
  await writeFile(join(pluginDir, 'rtk.json'), `${JSON.stringify({ enabled: true })}\n`, 'utf8');

  const prevPath = process.env.PATH;
  const prevAllowTmp = process.env.AW_MEMORY_AUTO_INIT_ALLOW_TMP;
  const prevAwHome = process.env.AW_HOME;
  const prevHome = process.env.HOME;
  const prevDisc = process.env.AW_MEMORY_DISCOVERY;
  process.env.PATH = `${fakeBinDir}${delimiter}${prevPath ?? ''}`;
  process.env.AW_HOME = home;
  process.env.HOME = home;
  process.env.AW_MEMORY_DISCOVERY = 'off';
  delete process.env.AW_MEMORY_AUTO_INIT_ALLOW_TMP;
  t.after(() => {
    process.env.PATH = prevPath;
    if (prevAllowTmp === undefined) delete process.env.AW_MEMORY_AUTO_INIT_ALLOW_TMP;
    else process.env.AW_MEMORY_AUTO_INIT_ALLOW_TMP = prevAllowTmp;
    if (prevAwHome === undefined) delete process.env.AW_HOME;
    else process.env.AW_HOME = prevAwHome;
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevDisc === undefined) delete process.env.AW_MEMORY_DISCOVERY;
    else process.env.AW_MEMORY_DISCOVERY = prevDisc;
  });

  const mod = await import(`${pathToFileURL(join(pluginDir, 'index.mjs')).href}?t=${Date.now()}`);
  assert.equal(mod.default.id, 'aw-memory');

  const registered = { session: {}, tool: {}, shell: {} };
  let idleFired = false;
  const ctx = {
    location: { directory: root },
    session: {
      hook(name, fn) { registered.session[name] = fn; },
      async get() { return { location: { directory: root } }; },
    },
    tool: { hook(name, fn) { registered.tool[name] = fn; } },
    shell: { hook(name, fn) { registered.shell[name] = fn; } },
    event: {
      async subscribe({ signal }) {
        return {
          async *[Symbol.asyncIterator]() {
            yield { type: 'session.idle', properties: { sessionID: 'ses-aw-live-1' } };
            idleFired = true;
            await new Promise((resolvePromise) => {
              if (signal.aborted) resolvePromise();
              else signal.addEventListener('abort', resolvePromise, { once: true });
            });
          },
        };
      },
    },
  };

  const cleanup = await mod.default.setup(ctx);
  assert.equal(typeof cleanup, 'function');

  // Without AW_MEMORY_AUTO_INIT_ALLOW_TMP=1, uninitialized repo in /tmp is excluded from auto-init
  const blockedTmpPayload = { sessionID: 'ses-tmp-isolated', directory: freshTmpRepo, system: [], messages: [{ role: 'user', content: 'hi' }] };
  await registered.session.context(blockedTmpPayload);
  assert.equal(blockedTmpPayload.system.length, 0);
  await assert.rejects(stat(join(freshTmpRepo, '.aw', 'memory')));

  // With AW_MEMORY_AUTO_INIT_ALLOW_TMP=1, boot context works on initialized repo and fresh tmp repo auto-inits
  process.env.AW_MEMORY_AUTO_INIT_ALLOW_TMP = '1';
  const contextPayload = {
    sessionID: 'ses-aw-live-1',
    system: [],
    messages: [{ role: 'user', content: [{ type: 'text', text: 'check README.md please' }] }],
  };
  await registered.session.context(contextPayload);
  assert.ok(contextPayload.system.length >= 1);
  assert.ok(contextPayload.system.some((p) => p.type === 'text' && p.text.includes('aw-memory')));

  // User-mode pre-tool-use returns advisory note (allow + additionalContext -> pendingNotes), while project plugin throws
  const bashCtx = { sessionID: 'ses-aw-live-1', tool: 'bash', input: { command: 'git status' } };
  await registered.tool['execute.before'](bashCtx);
  assert.equal(bashCtx.input.command, 'rtk git status');

  const advisoryCtx = { sessionID: 'ses-aw-live-1', tool: 'bash', input: { command: 'rm -rf /tmp/x' } };
  await registered.tool['execute.before'](advisoryCtx);
  const turn2 = { sessionID: 'ses-aw-live-1', system: [], messages: [{ role: 'user', content: 'next' }] };
  await registered.session.context(turn2);
  assert.ok(turn2.system.some((p) => /rm -rf|blocked/i.test(p.text)));

  // User-mode docs_access: 'block' emits { decision: 'allow', additionalContext } advisory on docs/guide.md,
  // while product_docs (website/docs/page.md) is allowed cleanly without advisory.
  for (const [tool, sid] of [['read', 'ses-oc-cli-read'], ['write', 'ses-oc-cli-write']]) {
    const cliAdv = runAw(['hook', 'pre-tool-use', '--opencode-user'], {
      cwd: root,
      env: cleanEnv({ HOME: home, AW_HOME: home }),
      input: JSON.stringify({ sessionID: sid, cwd: root, tool, input: { filePath: join(root, 'docs', 'guide.md') } }),
    });
    assert.equal(cliAdv.status, 0, cliAdv.stderr);
    const cliAdvOut = JSON.parse(cliAdv.stdout);
    assert.equal(cliAdvOut.decision, 'allow');
    assert.match(cliAdvOut.additionalContext, /docs\/guide\.md/);
  }
  const cliProduct = runAw(['hook', 'pre-tool-use', '--opencode-user'], {
    cwd: root,
    env: cleanEnv({ HOME: home, AW_HOME: home }),
    input: JSON.stringify({ sessionID: 'ses-oc-cli-prod', cwd: root, tool: 'write', input: { filePath: join(root, 'website', 'docs', 'page.md') } }),
  });
  assert.equal(cliProduct.status, 0, cliProduct.stderr);
  assert.deepEqual(JSON.parse(cliProduct.stdout), { decision: 'allow' });

  await registered.tool['execute.before']({ sessionID: 'ses-oc-plugin-docs', tool: 'read', input: { filePath: join(root, 'docs', 'guide.md') } });
  const docsTurn = { sessionID: 'ses-oc-plugin-docs', system: [], messages: [{ role: 'user', content: 'next' }] };
  await registered.session.context(docsTurn);
  assert.ok(docsTurn.system.some((p) => /docs\/guide\.md/.test(p.text)));

  await registered.tool['execute.before']({ sessionID: 'ses-oc-plugin-prod', tool: 'write', input: { filePath: join(root, 'website', 'docs', 'page.md') } });
  const prodTurn = { sessionID: 'ses-oc-plugin-prod', system: [], messages: [{ role: 'user', content: 'next' }] };
  await registered.session.context(prodTurn);
  assert.equal(prodTurn.system.some((p) => /website\/docs\/page\.md/.test(p.text)), false);

  // shell.create.before rewrites with RTK (exit 0) and skips unsupported commands (exit 1)
  const shellCtx = { sessionID: 'ses-aw-live-1', command: 'git diff', cwd: root };
  await registered.shell['create.before'](shellCtx);
  assert.equal(shellCtx.command, 'rtk git diff');
  const noopShellCtx = { sessionID: 'ses-aw-live-1', command: 'echo hi', cwd: root };
  await registered.shell['create.before'](noopShellCtx);
  assert.equal(noopShellCtx.command, 'echo hi');

  // Compaction resets state & injects compactInstructions
  const compactPayload = { sessionID: 'ses-aw-live-1', system: [] };
  await registered.session.compaction(compactPayload);
  assert.ok(compactPayload.system.some((p) => p.type === 'text' && p.text.includes('Not yet in memory')));

  await new Promise((r) => setTimeout(r, 100));
  assert.equal(idleFired, true);
  cleanup();

  // Project-level plugin throws on guard deny
  const projPluginDir = join(dir, 'proj-plugin');
  await mkdir(projPluginDir, { recursive: true });
  await writeFile(join(projPluginDir, 'package.json'), renderOpenCodePluginPackageJson(), 'utf8');
  await writeFile(join(projPluginDir, 'index.mjs'), renderOpenCodePluginIndex({ bin: CLI, user: false, env: process.env }), 'utf8');
  const projMod = await import(`${pathToFileURL(join(projPluginDir, 'index.mjs')).href}?t=${Date.now()}`);
  assert.equal(projMod.default.id, 'aw-memory-project');
  const projTools = {};
  const projCleanup = await projMod.default.setup({
    location: { directory: root },
    tool: { hook(name, fn) { projTools[name] = fn; } },
  });
  await assert.rejects(
    projTools['execute.before']({ sessionID: 'ses-proj', tool: 'bash', input: { command: 'rm -rf /tmp/x' } }),
    /rm -rf|guard stopped/i,
  );
  await assert.rejects(
    projTools['execute.before']({ sessionID: 'ses-proj-docs-r', tool: 'read', input: { filePath: join(root, 'docs', 'guide.md') } }),
    /docs\/guide\.md|stopped/i,
  );
  await assert.rejects(
    projTools['execute.before']({ sessionID: 'ses-proj-docs-w', tool: 'write', input: { filePath: join(root, 'docs', 'guide.md') } }),
    /docs\/guide\.md|stopped/i,
  );
  await projTools['execute.before']({ sessionID: 'ses-proj-prod', tool: 'write', input: { filePath: join(root, 'website', 'docs', 'page.md') } });
  projCleanup();
});

test('aw-memory CLI handles OpenCode hooks install, pre-compact SQLite capture, non-git directive, and setup-detect', unixOnly, async (t) => {
  const dir = await fixture(t);
  const home = join(dir, 'home');
  const root = join(dir, 'repo');
  const nonGit = join(dir, 'non-git');
  const binDir = join(dir, 'bin');
  await mkdir(home, { recursive: true });
  await mkdir(root, { recursive: true });
  await mkdir(nonGit, { recursive: true });
  await mkdir(binDir, { recursive: true });
  await execFile('git', ['init', '-q'], { cwd: root });

  const ocBin = join(binDir, 'opencode');
  await writeFile(ocBin, '#!/bin/sh\nexit 0\n', 'utf8');
  await chmod(ocBin, 0o755);

  const env = cleanEnv({ HOME: home, AW_HOME: home, AW_MEMORY_AUTO_INIT_ALLOW_TMP: '1' });
  assert.equal(runAw(['init'], { cwd: root, env }).status, 0);
  await writeFile(join(root, '.aw', 'memory', 'policy.yaml'), `${JSON.stringify({
    version: 1,
    mode: 'block-capable',
    blocked_commands: ['rm -rf *'],
    upkeep: { enabled: false, catch_up_hours: 0 },
  }, null, 2)}\n`, 'utf8');

  const installRes = runAw(['hooks', 'install', '--user', '--targets', 'opencode', '--json'], { cwd: root, env });
  assert.equal(installRes.status, 0, installRes.stderr);
  assert.equal(JSON.parse(installRes.stdout).changes[0].result, 'created');

  // Non-git session-start emits bootstrap-repo <= 450 chars
  const nonGitRes = runAw(['hook', 'session-start', '--opencode-user'], {
    cwd: nonGit,
    env,
    input: JSON.stringify({ sessionID: 'ses-oc-nongit', cwd: nonGit }),
  });
  assert.equal(nonGitRes.status, 0, nonGitRes.stderr);
  const nonGitOut = JSON.parse(nonGitRes.stdout);
  assert.match(nonGitOut.additionalContext, /bootstrap-repo/);
  assert.ok(nonGitOut.additionalContext.length <= 450);

  // SQLite capture on pre-compact
  const dbPath = join(dir, 'opencode.db');
  await createOpenCodeDb(dbPath, {
    sessions: [{ id: 'ses-oc-cap', directory: root, time_created: 1000, time_updated: 3000 }],
    parts: [
      {
        id: 'p1',
        session_id: 'ses-oc-cap',
        ordinal: 1,
        type: 'tool',
        data: {
          type: 'tool',
          id: 'c1',
          tool: 'write',
          state: { status: 'completed', input: { filePath: join(root, 'scripts', 'oc-captured.sh') } },
        },
      },
    ],
  });

  const compactRes = runAw(['hook', 'pre-compact', '--opencode-user'], {
    cwd: root,
    env,
    input: JSON.stringify({ sessionID: 'ses-oc-cap', cwd: root, opencode_db_path: dbPath }),
  });
  assert.equal(compactRes.status, 0, compactRes.stderr);
  assert.match(JSON.parse(compactRes.stdout).compactInstructions, /Not yet in memory/);

  const inboxText = await readFile(join(root, '.aw', 'memory', 'inbox.jsonl'), 'utf8');
  assert.match(inboxText, /oc-captured\.sh/);

  const detected = await detectEnvironment({
    home,
    platform: 'darwin',
    env: { HOME: home, PATH: binDir, AW_MEMORY_DISCOVERY: 'off' },
    systemDirs: [],
    systemAppDirs: [],
    probeNetwork: false,
  });
  assert.deepEqual(detected.apps.opencode.cli, { found: true, path: ocBin });
  assert.equal(detected.apps.opencode.detected, true);
});
