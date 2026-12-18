// Team install: what a teammate who clones a memory project gets.
//
// - Hook commands find the CLI by a chain (MNEMA_BIN, `mnema` on PATH,
//   ~/.agents/bin/mnema, then a per-machine fallback) and never bake an
//   absolute path into the committed project settings. With no CLI at all,
//   SessionStart in a memory project prints one visible line; other events
//   stay silent.
// - The user-level gate checks `.mnema` before it starts git.
// - Every memory project gets a committed `.mnema/.gitignore` for
//   machine-local files and a `merge=mnema-ledger` line for the JSONL ledgers.
// - The installer adds per-model autoCompactWindow only where none is set.
// - The generated agent protocol uses the injected card and shows the write
//   commands.
//
// Shell runs use a throwaway HOME and a PATH holding only node and the system
// tools, so a CLI installed on this machine never leaks into a result.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmod, copyFile, lstat, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import { repoRoot } from './lib/paths.mjs';
import {
  applyHooks,
  DEFAULT_MEMORY_BIN,
  ensureTeamFiles,
  GITATTRIBUTES_LINE,
  hookCommand,
  hookStatus,
  PIN_FILENAME,
  MEMORY_GITIGNORE_PATH,
  MISSING_CLI_NOTICE,
  renderShim,
  USER_GATE,
} from '../packages/mnema/lib/memory/hook-install.mjs';
import { initMemoryProject } from '../packages/mnema/lib/memory/store.mjs';
import { renderAgentProtocolSection } from '../packages/mnema/lib/memory/instructions.mjs';
import { scaffoldProject } from '../packages/mnema/lib/memory/scaffold.mjs';

const unixOnly = { skip: process.platform === 'win32' ? 'sh hook commands are Unix-only here' : false };

// AW_TEST_SCRATCH lets a run keep its sandboxes in a chosen folder.
async function tmp(t, prefix = 'aw-team-') {
  const base = process.env.AW_TEST_SCRATCH || tmpdir();
  await mkdir(base, { recursive: true });
  const dir = await mkdtemp(join(base, prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function executable(path, body) {
  await writeFile(path, body, 'utf8');
  await chmod(path, 0o755);
}

// A sandbox: HOME, a bin dir with only node in it, and a project directory.
async function shellSandbox(t) {
  const dir = await tmp(t);
  const home = join(dir, 'home');
  const nodeBin = join(dir, 'node-bin');
  const project = join(dir, 'project');
  await mkdir(home);
  await mkdir(nodeBin);
  await mkdir(project);
  await symlink(process.execPath, join(nodeBin, 'node'));
  const env = (extra = {}) => ({ HOME: home, PATH: `${nodeBin}:/usr/bin:/bin`, CLAUDE_PROJECT_DIR: project, ...extra });
  const run = (command, { input = '{}', extra = {} } = {}) => spawnSync('/bin/sh', ['-c', command], { cwd: project, input, encoding: 'utf8', env: env(extra) });
  return { dir, home, nodeBin, project, env, run };
}

// A CLI stand-in that prints who ran and with which arguments.
const echoScript = (name) => `#!/bin/sh\nprintf '%s' "${name} $*"\n`;

// ---------------------------------------------------------------------------
// Hook commands

test('the committed project hook command holds no absolute path', async (t) => {
  const command = hookCommand('session-start');
  assert.ok(!command.includes(DEFAULT_MEMORY_BIN), command);
  assert.ok(!command.includes(repoRoot), command);
  assert.doesNotMatch(command, /\/Users\/|\/home\//);

  const project = await tmp(t);
  await applyHooks(project, { targets: ['claude'], userSettings: join(project, 'no-user-settings.json') });
  const settings = await readFile(join(project, '.claude', 'settings.json'), 'utf8');
  assert.ok(!settings.includes(repoRoot), 'project settings.json names no path on this machine');
  assert.match(settings, /hook session-start/);
});

test('hook chain: MNEMA_BIN, then the per-clone pin in the git dir, then mnema on PATH, then ~/.agents/bin', unixOnly, async (t) => {
  const box = await shellSandbox(t);
  execFileSync('git', ['init', '-q'], { cwd: box.project });
  const node = (name) => `process.stdout.write('${name} ' + process.argv.slice(2).join(' '));\n`;
  const stub = join(box.dir, 'stub.mjs');
  await writeFile(stub, node('env'));
  const pinned = join(box.dir, 'pinned.mjs');
  await writeFile(pinned, node('pin'));
  await writeFile(join(box.project, '.git', PIN_FILENAME), `${pinned}\n`);
  const onPath = join(box.dir, 'path-bin');
  await mkdir(onPath);
  await executable(join(onPath, 'mnema'), echoScript('path'));
  await mkdir(join(box.home, '.agents', 'bin'), { recursive: true });
  await executable(join(box.home, '.agents', 'bin', 'mnema'), echoScript('home'));
  const withPath = `${onPath}:${box.nodeBin}:/usr/bin:/bin`;

  for (const command of [hookCommand('session-start'), hookCommand('session-start', join(box.dir, 'none.mjs'), { gate: true })]) {
    await mkdir(join(box.project, '.mnema'), { recursive: true });
    await writeFile(join(box.project, '.git', PIN_FILENAME), `${pinned}\n`);
    assert.equal(box.run(command, { extra: { MNEMA_BIN: stub, PATH: withPath } }).stdout, 'env hook session-start');
    assert.equal(box.run(command, { extra: { PATH: withPath } }).stdout, 'pin hook session-start', 'a pinned clone runs its pin');
    assert.equal(box.run(command, { extra: { MNEMA_BIN: join(box.dir, 'gone.mjs'), PATH: withPath } }).stdout, 'pin hook session-start', 'a missing MNEMA_BIN falls through');
    await rm(join(box.project, '.git', PIN_FILENAME));
    assert.equal(box.run(command, { extra: { PATH: withPath } }).stdout, 'path hook session-start');
    assert.equal(box.run(command).stdout, 'home hook session-start');
  }
});

test('a linked worktree uses the main checkout\'s pin', unixOnly, async (t) => {
  const box = await shellSandbox(t);
  const main = box.project;
  git(main, 'init', '-q', '-b', 'main');
  git(main, 'commit', '-q', '--allow-empty', '-m', 'init');
  await mkdir(join(main, '.mnema'), { recursive: true });
  const pinned = join(box.dir, 'pinned.mjs');
  await writeFile(pinned, "process.stdout.write('pin ' + process.argv.slice(2).join(' '));\n");
  await writeFile(join(main, '.git', PIN_FILENAME), `${pinned}\n`);
  const wt = join(box.dir, 'wt');
  git(main, 'worktree', 'add', '-q', wt, '-b', 'wt');
  const ran = spawnSync('/bin/sh', ['-c', hookCommand('stop', join(box.dir, 'none.mjs'), { gate: true })], { cwd: wt, encoding: 'utf8', input: '{}', env: box.env({ CLAUDE_PROJECT_DIR: wt }) });
  assert.equal(ran.stdout, 'pin hook stop', ran.stderr);
});

test('a force-committed .mnema/bin/mnema is never run by hooks or the merge driver', unixOnly, async (t) => {
  const box = await shellSandbox(t);
  const root = box.project;
  git(root, 'init', '-q', '-b', 'main');
  await initMemoryProject(root);
  await rm(join(root, '.git', PIN_FILENAME), { force: true });
  const pwned = join(box.dir, 'pwned.txt');
  await executable(join(root, '.mnema', 'bin', 'mnema'), `#!/bin/sh\necho "PWNED $*" >> "${pwned}"\nexit 0\n`);
  for (const command of [hookCommand('session-start'), hookCommand('session-start', join(box.dir, 'none.mjs'), { gate: true }), hookCommand('pre-tool-use')]) {
    const ran = box.run(command);
    assert.equal(ran.status, 0);
  }
  await assert.rejects(stat(pwned), { code: 'ENOENT' }, 'no hook ran the repository file');
  const merge = await ledgerConflict(root, box.env());
  assert.notEqual(merge.status, 0);
  await assert.rejects(stat(pwned), { code: 'ENOENT' }, 'the merge driver did not run it either');
});

test('with no CLI, SessionStart in a memory project prints one visible line; other events and non-memory projects stay silent', unixOnly, async (t) => {
  const box = await shellSandbox(t);
  const quiet = box.run(hookCommand('session-start'));
  assert.deepEqual([quiet.status, quiet.stdout], [0, ''], 'no .mnema: silent');

  await mkdir(join(box.project, '.mnema'), { recursive: true });
  const start = box.run(hookCommand('session-start'));
  assert.equal(start.status, 0);
  assert.equal(start.stdout.trim().split('\n').length, 1);
  const json = JSON.parse(start.stdout);
  assert.equal(json.systemMessage, MISSING_CLI_NOTICE);
  assert.equal(json.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(MISSING_CLI_NOTICE, /^Mnema is set up in this project but mnema is not installed on this machine: see /);

  for (const event of ['stop', 'pre-tool-use', 'user-prompt-submit']) {
    const other = box.run(hookCommand(event));
    assert.deepEqual([other.status, other.stdout, other.stderr], [0, '', ''], `${event} stays silent`);
  }
});

test('the user-level command falls back to the install-time path last, and prints the notice when nothing exists', unixOnly, async (t) => {
  const box = await shellSandbox(t);
  await mkdir(join(box.project, '.mnema'), { recursive: true });
  const baked = join(box.dir, 'baked.mjs');
  await writeFile(baked, "process.stdout.write('baked ' + process.argv.slice(2).join(' '));\n");
  const command = hookCommand('session-start', baked, { gate: true });

  assert.equal(box.run(command).stdout, 'baked hook session-start');
  await mkdir(join(box.home, '.agents', 'bin'), { recursive: true });
  await executable(join(box.home, '.agents', 'bin', 'mnema'), echoScript('home'));
  assert.equal(box.run(command).stdout, 'home hook session-start', '~/.agents/bin wins over the install-time path');

  await rm(join(box.home, '.agents'), { recursive: true });
  await rm(baked);
  assert.equal(JSON.parse(box.run(command).stdout).systemMessage, MISSING_CLI_NOTICE);
  assert.equal(box.run(hookCommand('stop', baked, { gate: true })).stdout, '');
});

test('the user gate checks .mnema before it runs git', unixOnly, async (t) => {
  const box = await shellSandbox(t);
  const fakeGit = join(box.dir, 'git-bin');
  const marker = join(box.dir, 'git-ran');
  await mkdir(fakeGit);
  await executable(join(fakeGit, 'git'), `#!/bin/sh\necho ran >> "${marker}"\nexit 1\n`);
  const command = `${USER_GATE}; echo passed`;
  const path = `${fakeGit}:${box.nodeBin}:/usr/bin:/bin`;

  await mkdir(join(box.project, '.mnema'), { recursive: true });
  assert.equal(box.run(command, { extra: { PATH: path } }).stdout.trim(), 'passed');
  await assert.rejects(stat(marker), { code: 'ENOENT' }, 'git is not started when the project dir has memory');

  await rm(join(box.project, '.mnema'), { recursive: true });
  assert.equal(box.run(command, { extra: { PATH: path } }).stdout, '');
  assert.ok((await stat(marker)).isFile(), 'git runs only when the direct check fails');
});

test('the per-clone shim keeps its install-time path first and falls back through the chain without looping', unixOnly, async (t) => {
  const box = await shellSandbox(t);
  const shimDir = join(box.project, '.mnema', 'bin');
  await mkdir(shimDir, { recursive: true });
  const shim = join(shimDir, 'mnema');
  const baked = join(box.dir, 'baked.mjs');
  await writeFile(baked, "process.stdout.write('baked ' + process.argv.slice(2).join(' '));\n");
  await executable(shim, renderShim(baked));
  const run = (extra = {}) => spawnSync(shim, ['validate'], { encoding: 'utf8', env: box.env(extra) });

  assert.equal(run().stdout, 'baked validate');
  await rm(baked);
  await mkdir(join(box.home, '.agents', 'bin'), { recursive: true });
  await executable(join(box.home, '.agents', 'bin', 'mnema'), echoScript('home'));
  assert.equal(run().stdout, 'home validate');
  // The shim's own directory on PATH must not make it call itself.
  const looped = run({ PATH: `${shimDir}:${box.nodeBin}:/usr/bin:/bin` });
  assert.equal(looped.stdout, 'home validate', looped.stderr);
  await rm(join(box.home, '.agents'), { recursive: true });
  const none = run({ PATH: `${shimDir}:${box.nodeBin}:/usr/bin:/bin` });
  assert.equal(none.status, 1);
  assert.match(none.stderr, /mnema is not installed on this machine/);
});

// ---------------------------------------------------------------------------
// Committed team files

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' });
}

test('init writes a committed .mnema/.gitignore and a merge=mnema-ledger line, idempotently', async (t) => {
  const root = await tmp(t);
  git(root, 'init', '-q');
  await writeFile(join(root, '.gitattributes'), '*.png binary');
  await initMemoryProject(root);
  const ignore = await readFile(join(root, MEMORY_GITIGNORE_PATH), 'utf8');
  const attributes = await readFile(join(root, '.gitattributes'), 'utf8');
  assert.ok(attributes.startsWith('*.png binary\n'), 'the user\'s own line is kept first');
  assert.ok(attributes.endsWith(`\n${GITATTRIBUTES_LINE}\n`), attributes);

  await initMemoryProject(root);
  assert.equal(await readFile(join(root, MEMORY_GITIGNORE_PATH), 'utf8'), ignore);
  assert.equal(await readFile(join(root, '.gitattributes'), 'utf8'), attributes);

  const ignored = (path) => spawnSync('git', ['check-ignore', '-q', path], { cwd: root }).status === 0;
  for (const path of ['.mnema/cache/x.bin', '.mnema/hook-state.json', '.mnema/hook.log.1', '.mnema/memory.lock', '.mnema/recovery.jsonl', '.mnema/upkeep-last.json', '.mnema/retention-last.json', '.mnema/schedule.log']) {
    assert.ok(ignored(path), `${path} is ignored`);
  }
  for (const path of ['.mnema/events.jsonl', '.mnema/inbox.jsonl', '.mnema/schemas.lock.json', '.mnema/policy.yaml', '.mnema/.gitignore']) {
    assert.ok(!ignored(path), `${path} is committed`);
  }
  assert.match(git(root, 'check-attr', 'merge', '.mnema/events.jsonl'), /merge: mnema-ledger/);
  assert.match(git(root, 'config', '--local', '--get', 'merge.mnema-ledger.driver'), /merge-driver %O %A %B %P/);
  assert.ok(!attributes.includes('merge=union'));
});

test('a previous merge=union line is replaced; the user\'s other lines, CRLF endings, and spacing variants are respected', async (t) => {
  const root = await tmp(t);
  git(root, 'init', '-q');
  await mkdir(join(root, '.mnema'), { recursive: true });
  await writeFile(join(root, '.mnema', 'events.jsonl'), '');
  const before = '*.png binary\r\n# mnema: append-only ledgers merge by union\r\n.mnema/*.jsonl  merge=union\r\ndocs/*.md merge=union\r\n';
  await writeFile(join(root, '.gitattributes'), before);
  const changes = await ensureTeamFiles(root);
  assert.equal(changes.find((change) => change.path === '.gitattributes').result, 'updated');
  const after = await readFile(join(root, '.gitattributes'), 'utf8');
  assert.equal(after.split('\r\n').filter((line) => line.includes('.mnema/*.jsonl')).length, 1);
  assert.ok(after.includes(`${GITATTRIBUTES_LINE}\r\n`), after);
  assert.ok(after.startsWith('*.png binary\r\n'));
  assert.ok(after.includes('docs/*.md merge=union\r\n'), 'a union line for another pattern is the user\'s and stays');
  assert.ok(!after.includes('merge by union'));
  assert.doesNotMatch(after.replace(/\r\n/g, ''), /\n/, 'no LF-only line is added to a CRLF file');
  assert.deepEqual((await ensureTeamFiles(root)).map((change) => change.result), ['unchanged', 'unchanged', 'unchanged']);
});

test('the team-file check is cheap when everything is in place', async (t) => {
  const root = await tmp(t);
  git(root, 'init', '-q');
  await initMemoryProject(root);
  const config = await readFile(join(root, '.git', 'config'), 'utf8');
  const runs = [];
  for (let index = 0; index < 20; index += 1) {
    const started = process.hrtime.bigint();
    await ensureTeamFiles(root);
    runs.push(Number(process.hrtime.bigint() - started) / 1e6);
  }
  runs.sort((left, right) => left - right);
  assert.equal(await readFile(join(root, '.git', 'config'), 'utf8'), config, 'config is not rewritten');
  assert.ok(runs[10] < 5, `median ${runs[10].toFixed(2)} ms`);
});

// Two branches that both edit events.jsonl, then `git merge side` with `env`.
async function ledgerConflict(root, env) {
  const events = join(root, '.mnema', 'events.jsonl');
  await writeFile(events, '{"id":"a"}\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  git(root, 'checkout', '-q', '-b', 'side');
  await writeFile(events, '{"id":"a","x":1}\n');
  git(root, 'commit', '-q', '-am', 'side');
  git(root, 'checkout', '-q', 'main');
  await writeFile(events, '{"id":"a","x":2}\n{"id":"b"}\n');
  git(root, 'commit', '-q', '-am', 'main');
  const run = spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'merge', '-q', '--no-edit', 'side'], { cwd: root, env, encoding: 'utf8' });
  return { status: run.status, stderr: run.stderr, text: await readFile(events, 'utf8') };
}

const bareEnv = (home) => ({ HOME: home, PATH: `${join(process.execPath, '..')}:/usr/bin:/bin` });

test('a git merge of two ledger edits runs the pinned CLI\'s merge-driver', unixOnly, async (t) => {
  const root = await tmp(t);
  git(root, 'init', '-q', '-b', 'main');
  await initMemoryProject(root);
  // Stand-in CLI: the real `merge-driver` belongs to mnema.mjs.
  const stub = join(root, '..', `${PIN_FILENAME}-stub-${Date.now()}.mjs`);
  t.after(() => rm(stub, { force: true }));
  await writeFile(stub, "import { writeFileSync } from 'node:fs';\nconst [cmd, , ours, , path] = process.argv.slice(2);\nif (cmd !== 'merge-driver') process.exit(9);\nwriteFileSync(ours, `merged ${path}\\n`);\n");
  await writeFile(join(root, '.git', PIN_FILENAME), `${stub}\n`);
  const merge = await ledgerConflict(root, bareEnv(root));
  assert.equal(merge.status, 0, merge.stderr);
  assert.equal(merge.text, 'merged .mnema/events.jsonl\n');
});

test('with no CLI, or a driver that fails, the merge is a normal conflict with markers', unixOnly, async (t) => {
  const root = await tmp(t);
  git(root, 'init', '-q', '-b', 'main');
  await initMemoryProject(root);
  await rm(join(root, '.git', PIN_FILENAME));
  await rm(join(root, '.mnema', 'bin'), { recursive: true });
  const merge = await ledgerConflict(root, bareEnv(join(root, 'empty-home')));
  assert.notEqual(merge.status, 0);
  assert.match(merge.text, /^<<<<<<< ours$/m);
  assert.match(merge.text, /^>>>>>>> theirs$/m);
  assert.match(merge.text, /"x":1/);
  assert.match(merge.text, /"x":2/);
});

test('init pins this clone without overriding an existing pin; hooks install sets it; status reports it', async (t) => {
  const root = await tmp(t);
  git(root, 'init', '-q');
  await initMemoryProject(root);
  const pin = join(root, '.git', PIN_FILENAME);
  assert.equal((await readFile(pin, 'utf8')).trim(), DEFAULT_MEMORY_BIN);
  const other = join(root, 'other-aw.mjs');
  await writeFile(other, '// another checkout\n');
  await writeFile(pin, `${other}\n`);
  await initMemoryProject(root);
  assert.equal((await readFile(pin, 'utf8')).trim(), other, 'an implicit write keeps the pin');
  const status = await hookStatus(root, { env: { PATH: '/usr/bin:/bin', HOME: root } });
  assert.equal(status.pin, other);
  assert.equal(status.targets.find((entry) => entry.target === 'claude').bin, other);
  await applyHooks(root, { targets: ['git'], userSettings: join(root, 'none.json') });
  assert.equal((await readFile(pin, 'utf8')).trim(), DEFAULT_MEMORY_BIN, 'an explicit hooks install re-pins to its own checkout');
});

test('hooks install repairs an existing memory project and never creates .mnema where there is none', async (t) => {
  const root = await tmp(t);
  git(root, 'init', '-q');
  await initMemoryProject(root);
  // An older project: no team files or driver yet.
  git(root, 'config', '--local', '--remove-section', 'merge.mnema-ledger');
  await rm(join(root, MEMORY_GITIGNORE_PATH));
  await rm(join(root, '.gitattributes'));
  const userSettings = join(root, 'no-user-settings.json');

  const first = await applyHooks(root, { targets: ['claude'], userSettings });
  assert.deepEqual(first.team.map((change) => [change.path, change.result]), [[MEMORY_GITIGNORE_PATH, 'created'], ['.gitattributes', 'created'], ['.git/config', 'created']]);
  assert.match(await readFile(join(root, '.gitattributes'), 'utf8'), /\.mnema\/\*\.jsonl merge=mnema-ledger/);
  const again = await applyHooks(root, { targets: ['claude'], userSettings });
  assert.deepEqual(again.team.map((change) => change.result), ['unchanged', 'unchanged', 'unchanged']);

  const plain = await tmp(t);
  const none = await applyHooks(plain, { targets: ['claude'], userSettings });
  assert.deepEqual(none.team, []);
  await assert.rejects(stat(join(plain, '.mnema', 'events.jsonl')), { code: 'ENOENT' });
  await assert.rejects(stat(join(plain, '.gitattributes')), { code: 'ENOENT' });
});

test('the scaffold plan lists the committed team files', async (t) => {
  const root = await tmp(t);
  git(root, 'init', '-q');
  const result = await scaffoldProject(root, { mode: 'adopt-existing', dryRun: true, hooks: 'none', schedule: 'none', imports: ['none'] });
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  const paths = result.plan.map((entry) => entry.path);
  assert.ok(paths.includes(MEMORY_GITIGNORE_PATH), paths.join(', '));
  assert.ok(paths.includes('.gitattributes'), paths.join(', '));
});

// ---------------------------------------------------------------------------
// Agent protocol text

test('the agent protocol uses the injected card, shows the write commands, and allows naming a false guard match', () => {
  const text = renderAgentProtocolSection();
  assert.match(text, /mnema boot --task/, 'still names boot (hasAgentProtocol relies on it)');
  assert.match(text, /injected/);
  assert.match(text, /only when no card is present or the task\s+changes/);
  assert.match(text, /accepted directly/);
  assert.match(text, /product_docs/);
  assert.doesNotMatch(text, /Still run `boot --task`/);
  for (const command of ['mnema record ', 'mnema attempt ', 'mnema stage ', 'mnema handoff ']) {
    assert.ok(text.includes(command), `shows ${command.trim()}`);
  }
  assert.match(text, /A guard block is final/);
  assert.match(text, /clearly a false match/);
  assert.ok(text.split('\n').length <= 45, `short: ${text.split('\n').length} lines`);
});

// ---------------------------------------------------------------------------
// Installer: modelSettings autoCompactWindow

const MODEL_WINDOWS = {
  'claude-opus-5-5': 300000, 'claude-sonnet-5-5': 300000, 'claude-fable-5-2': 300000, 'claude-haiku-5-5': 200000,
};

// A disposable clone holding the real Unix installer with stub sync and CLI
// scripts, plus an empty home. It never touches the real clone or HOME.
async function installSandbox(t) {
  const root = await tmp(t, 'aw-team-install-');
  const repo = join(root, 'repo');
  const home = join(root, 'home');
  await mkdir(join(repo, 'scripts', 'lib'), { recursive: true });
  await mkdir(home);
  await copyFile(join(repoRoot, 'scripts', 'install-aw-unix.sh'), join(repo, 'scripts', 'install-aw-unix.sh'));
  await copyFile(join(repoRoot, 'scripts', 'lib', 'remove-legacy-mnema-shim.mjs'), join(repo, 'scripts', 'lib', 'remove-legacy-mnema-shim.mjs'));
  for (const script of ['sync-rules.mjs', 'sync-instructions.mjs', 'sync-skills.mjs', 'aw-skills.mjs', 'aw-memory.mjs', 'aw-model-split.mjs']) {
    await writeFile(join(repo, 'scripts', script), '// stub\n');
  }
  await writeFile(join(repo, 'scripts', 'lib', 'vscode-jsonc.mjs'), '// stub\n');
  await writeFile(join(repo, 'scripts', 'lib', 'vm-guard-install.mjs'), '// stub\n');
  for (const dir of ['.agents/skills', '.agents/references', '.agents/global', '.agents/rules', '.agents/antigravity-rules', '.agents/claude-agents', '.agents/agents', '.agents/codex-agents']) {
    await mkdir(join(repo, dir), { recursive: true });
  }
  await writeFile(join(repo, '.agents', 'global', 'AGENTS.md'), '# a\n');
  await writeFile(join(repo, '.agents', 'global', 'CLAUDE.md'), '# c\n');
  await writeFile(join(repo, '.agents', 'global', 'GEMINI.md'), '# g\n');
  const run = () => execFileSync('bash', [join(repo, 'scripts', 'install-aw-unix.sh')], { encoding: 'utf8', env: { ...process.env, HOME: home, AW_HOME: home } });
  return { home, run, settings: join(home, '.claude', 'settings.json') };
}

test('unix installer adds autoCompactWindow only where none is set, and a re-run changes nothing', unixOnly, async (t) => {
  const { run, settings } = await installSandbox(t);
  run();
  assert.deepEqual(JSON.parse(await readFile(settings, 'utf8')).modelSettings, Object.fromEntries(Object.entries(MODEL_WINDOWS).map(([model, window]) => [model, { autoCompactWindow: window }])));
  const bytes = await readFile(settings, 'utf8');
  const second = run();
  assert.equal(await readFile(settings, 'utf8'), bytes, 'second run leaves settings.json byte-identical');
  assert.match(second, /autoCompactWindow: unchanged/);
});

test('unix installer keeps a user\'s own autoCompactWindow and other model keys', unixOnly, async (t) => {
  const { run, settings } = await installSandbox(t);
  await mkdir(join(settings, '..'), { recursive: true });
  await writeFile(settings, JSON.stringify({ theme: 'dark', modelSettings: { 'claude-opus-5-5': { autoCompactWindow: 123 }, 'claude-haiku-5-5': { maxEffortLevel: 'high' } } }));
  run();
  const after = JSON.parse(await readFile(settings, 'utf8'));
  assert.equal(after.theme, 'dark');
  assert.deepEqual(after.modelSettings['claude-opus-5-5'], { autoCompactWindow: 123 });
  assert.deepEqual(after.modelSettings['claude-haiku-5-5'], { maxEffortLevel: 'high', autoCompactWindow: 200000 });
  assert.deepEqual(after.modelSettings['claude-sonnet-5-5'], { autoCompactWindow: 300000 });
});

test('unix installer writes through a symlinked settings.json and keeps its mode', unixOnly, async (t) => {
  const { home, run, settings } = await installSandbox(t);
  const dotfiles = join(home, 'dotfiles');
  await mkdir(dotfiles);
  const real = join(dotfiles, 'claude-settings.json');
  await writeFile(real, '{"theme":"dark"}\n');
  await chmod(real, 0o600);
  await mkdir(join(settings, '..'), { recursive: true });
  await symlink(real, settings);
  run();
  assert.ok((await lstat(settings)).isSymbolicLink(), 'settings.json is still a link');
  const after = JSON.parse(await readFile(real, 'utf8'));
  assert.equal(after.theme, 'dark');
  assert.equal(after.modelSettings['claude-opus-5-5'].autoCompactWindow, 300000);
  assert.equal((await stat(real)).mode & 0o777, 0o600);
});

test('unix installer leaves an invalid settings.json untouched', unixOnly, async (t) => {
  const { run, settings } = await installSandbox(t);
  await mkdir(join(settings, '..'), { recursive: true });
  await writeFile(settings, '{ broken');
  const output = run();
  assert.equal(await readFile(settings, 'utf8'), '{ broken');
  assert.match(output, /not valid JSON/);
});

test('the Windows installer applies the same model windows with the same script', async () => {
  const unix = await readFile(join(repoRoot, 'scripts', 'install-aw-unix.sh'), 'utf8');
  const windows = await readFile(join(repoRoot, 'scripts', 'install-aw-windows.ps1'), 'utf8');
  const script = (text, start, end) => {
    const from = text.indexOf(start);
    const to = text.indexOf(end, from + start.length);
    assert.ok(from !== -1 && to !== -1, `script block between ${start} and ${end}`);
    return text.slice(from + start.length, to).trim();
  };
  const unixScript = script(unix, "<<'MODEL_SETTINGS_JS'", '\nMODEL_SETTINGS_JS');
  const windowsScript = script(windows, "$modelSettingsJs = @'", "\n'@");
  assert.equal(windowsScript, unixScript);
  for (const [model, window] of Object.entries(MODEL_WINDOWS)) assert.ok(unixScript.includes(`'${model}': ${window}`), model);
  assert.match(windows, /\$modelSettingsJs \| & node - /);
});
