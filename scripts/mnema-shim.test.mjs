import { execFile as execFileCallback, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromRepoRoot } from './lib/paths.mjs';
import { buildGeneratedInstructions, buildGlobalInstructions } from './sync-instructions.mjs';

const execFile = promisify(execFileCallback);

test('scripts/aw-memory.mjs shim preserves .aw/memory layout and delegates to packages/mnema', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'aw-mnema-shim-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await execFile('git', ['init', '-q'], { cwd: dir });

  const cli = fromRepoRoot('scripts', 'aw-memory.mjs');
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('MNEMA_') && !key.startsWith('AW_')),
  );
  env.HOME = dir;
  env.AW_HOME = dir;
  env.USERPROFILE = dir;
  env.AW_MEMORY_DISCOVERY = 'off';

  for (const args of [['--help'], ['--help', '--all'], ['setup', '--help']]) {
    const { stdout } = await execFile(process.execPath, [cli, ...args], { env });
    assert.match(stdout, /aw-memory /);
    assert.doesNotMatch(stdout, /\bMnema —|^ {2}mnema |~\/\.mnema\//m);
  }

  const init = await execFile(process.execPath, [cli, 'init', '--root', dir], { env });
  assert.match(init.stdout, /\.aw\/memory/);
  await readFile(join(dir, '.aw', 'memory', 'events.jsonl'), 'utf8');

  const stage = await execFile(process.execPath, [cli, 'stage', 'shim stage works', '--root', dir], { env });
  assert.match(stage.stdout, /Recorded stage/);

  const boot = await execFile(process.execPath, [cli, 'boot', '--lite', '--root', dir], { env });
  assert.match(boot.stdout, /shim stage works/);
  assert.match(boot.stdout, /\baw-memory\b/);
  assert.doesNotMatch(boot.stdout, /(?<![/.])\bmnema\b/i);

  const mcp = await execFile(process.execPath, [fromRepoRoot('scripts', 'aw-memory-mcp.mjs'), '--help'], { env });
  assert.match(mcp.stdout, /Usage:/);

  const schedStatus = await execFile(process.execPath, [cli, 'schedule', 'status', '--global', '--json'], { env });
  const schedJson = JSON.parse(schedStatus.stdout);
  assert.equal(schedJson.bin, cli);

  const pruneDry = await execFile(process.execPath, [cli, 'schedule', 'prune', '--dry-run', '--json'], { env });
  const pruneJson = JSON.parse(pruneDry.stdout);
  assert.equal(pruneJson.action, 'prune');
  assert.equal(pruneJson.dry_run, true);
});

test('the global Project Context rule reaches every generated instruction file', async () => {
  const canonical = await readFile(fromRepoRoot('.aw_registry', 'workspace', 'instructions', 'global.md'), 'utf8');
  assert.match(canonical, /^## Project Context$/m);
  const outputs = await buildGeneratedInstructions();
  assert.deepEqual(Object.keys(outputs).sort(), ['.cursor/rules/agentic-workspace.mdc', 'AGENT.md', 'AGENTS.md', 'CLAUDE.md']);
  for (const [path, contents] of Object.entries(outputs)) {
    assert.match(contents, /## Project Context\n\nIn any project with AW memory/, path);
    assert.match(contents, /\*\*Memory first, code to confirm\.\*\*/, path);
    assert.match(contents, /code beats memory and docs/, path);
    assert.match(contents, /\*\*Instruction files for how to work\.\*\* The project's `AGENTS\.md`\/`CLAUDE\.md` govern working style, output, validation, and safety/, path);
    assert.match(contents, /Read project docs \([^)]*\) only when the user explicitly asks for it in this session for a task they define, or to edit them\./, path);
    assert.match(contents, /\*\*Memory is SSOT\.\*\* Save verified learnings with `aw-memory close-session`; update built product\/API docs, not internal docs unless asked\./, path);
    assert.match(contents, /record `aw-memory stage` when the stage changes and `aw-memory handoff` before ending unfinished work; the first write starts project memory/, path);
  }
});

test('Codex prompt hooks retrieve new AW records and avoid repeating unchanged context', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aw-codex-task-memory-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cli = fromRepoRoot('scripts', 'aw-memory.mjs');
  const env = { ...process.env, AW_HOME: root, AW_MEMORY_DISCOVERY: 'off' };
  const run = (args, input) => {
    const result = spawnSync(process.execPath, [cli, ...args], { input, cwd: root, env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    return result.stdout;
  };
  await execFile('git', ['init', '-q'], { cwd: root });
  run(['init', '--yes']);
  await writeFile(join(root, 'canary.txt'), 'fixture evidence\n');
  const send = (turn_id, prompt) => run(['hook', 'user-prompt-submit', '--codex-user'], JSON.stringify({
    hook_event_name: 'UserPromptSubmit', session_id: 'fixture-codex-01', turn_id, cwd: root, prompt,
  }));
  const question = 'What is the exact marker for the cormorant packaging checklist?';
  assert.doesNotMatch(send('0', question), /HERON-68751/);
  run(['record', 'decision', '--subject', 'cormorant packaging checklist',
    '--statement', 'The marker is HERON-68751.', '--evidence', 'file:canary.txt']);
  const { additionalContext } = JSON.parse(send('1', question)).hookSpecificOutput;
  assert.match(additionalContext, /cited project data/);
  assert.match(additionalContext, /mem_record_\w+.*HERON-68751/);
  assert.doesNotMatch(send('2', question), /HERON-68751/);
  assert.doesNotMatch(send('3', 'zoology echidna habitat'), /HERON-68751/);
  assert.match(send('4', question), /HERON-68751/);
});

test('the user-level global files carry the Project Context rule', async () => {
  const outputs = await buildGlobalInstructions();
  for (const path of ['.agents/global/CLAUDE.md', '.agents/global/AGENTS.md']) {
    assert.match(outputs[path], /## Project Context\n\nIn any project with AW memory/, path);
    assert.match(outputs[path], /\*\*Memory first, code to confirm\.\*\*/, path);
  }
});

test('aw-memory handoff --check and Antigravity PreInvocation turn-0 watchdog work through the shim', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'aw-mnema-s6-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await execFile('git', ['init', '-q'], { cwd: dir });

  const cli = fromRepoRoot('scripts', 'aw-memory.mjs');
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('MNEMA_') && !key.startsWith('AW_')),
  );
  env.HOME = dir;
  env.USERPROFILE = dir;
  env.AW_MEMORY_DISCOVERY = 'off';
  await execFile(process.execPath, [cli, 'init', '--root', dir], { env });

  const missingCheck = spawnSync(process.execPath, [cli, 'handoff', '--check', '--root', dir], { encoding: 'utf8', env });
  assert.equal(missingCheck.status, 2);

  const partial = spawnSync(
    process.execPath,
    [cli, 'handoff', '--stdin', '--root', dir],
    { input: 'stage: partial\nnext command: node --test\n', encoding: 'utf8', env },
  );
  assert.equal(partial.status, 0);

  const incompleteCheck = spawnSync(process.execPath, [cli, 'handoff', '--check', '--root', dir], { encoding: 'utf8', env });
  assert.equal(incompleteCheck.status, 2);

  const fullHandoff = [
    'stage: S6 shim verification',
    'open tasks: run full validation',
    'files touched: scripts/mnema-shim.test.mjs',
    'failing tests: none',
    'next command: node --test scripts/mnema-shim.test.mjs',
  ].join('\n');
  const complete = spawnSync(
    process.execPath,
    [cli, 'handoff', '--stdin', '--root', dir],
    { input: `${fullHandoff}\n`, encoding: 'utf8', env },
  );
  assert.equal(complete.status, 0);

  const completeCheck = spawnSync(process.execPath, [cli, 'handoff', '--check', '--root', dir], { encoding: 'utf8', env });
  assert.equal(completeCheck.status, 0);

  const transcriptPath = join(dir, 'transcript.jsonl');
  await writeFile(transcriptPath, `${JSON.stringify({ type: 'PLANNER_RESPONSE', input_tokens: 160000 })}\n`, 'utf8');

  const turn0 = spawnSync(
    process.execPath,
    [cli, 'hook', 'user-prompt-submit', '--antigravity'],
    {
      input: JSON.stringify({
        conversationId: 'ag-watchdog-test',
        hookEventName: 'PreInvocation',
        workspacePaths: [dir],
        transcriptPath,
        lastUserInput: 'continue',
        invocationNum: 0,
      }),
      encoding: 'utf8',
      env,
    },
  );
  assert.equal(turn0.status, 0);
  const parsedTurn0 = JSON.parse(turn0.stdout);
  assert.match(parsedTurn0.injectSteps?.[0]?.systemMessage?.systemMessage ?? '', /watchdog: context at 160K tokens/);

  const turn1 = spawnSync(
    process.execPath,
    [cli, 'hook', 'user-prompt-submit', '--antigravity'],
    {
      input: JSON.stringify({
        conversationId: 'ag-watchdog-test',
        hookEventName: 'PreInvocation',
        workspacePaths: [dir],
        transcriptPath,
        lastUserInput: 'continue',
        invocationNum: 1,
      }),
      encoding: 'utf8',
      env,
    },
  );
  assert.equal(turn1.status, 0);
  assert.deepEqual(JSON.parse(turn1.stdout), {});
});

test('aw-memory policy upgrade, haiku/opus defaults, projects.json registration, and 0-byte boot work through the shim', async (t) => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'aw-mnema-c4-shim-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const home = join(base, 'home');
  const dir = join(base, 'repo');
  const emptyDir = join(base, 'empty-repo');
  await mkdir(home, { recursive: true });
  await mkdir(dir, { recursive: true });
  await mkdir(emptyDir, { recursive: true });
  await execFile('git', ['init', '-q'], { cwd: dir });
  await execFile('git', ['init', '-q'], { cwd: emptyDir });

  const cli = fromRepoRoot('scripts', 'aw-memory.mjs');
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('MNEMA_') && !key.startsWith('AW_')),
  );
  env.HOME = home;
  env.AW_HOME = home;
  env.USERPROFILE = home;
  env.AW_MEMORY_DISCOVERY = 'on';

  // 1. Auto-review defaults use haiku / opus.
  const { DEFAULT_AI_MODEL, DEFAULT_AI_ESCALATION_MODEL } = await import('../packages/mnema/lib/memory/auto-review-config.mjs');
  assert.equal(DEFAULT_AI_MODEL, 'haiku');
  assert.equal(DEFAULT_AI_ESCALATION_MODEL, 'opus');

  // 2. policy upgrade fills missing C4 sections without clobbering existing fields.
  await mkdir(join(dir, '.aw', 'memory'), { recursive: true });
  await writeFile(join(dir, '.aw', 'memory', 'events.jsonl'), '');
  await writeFile(join(dir, '.aw', 'memory', 'policy.yaml'), '{\n  "version": 1\n}\n', 'utf8');

  const dryUpgrade = spawnSync(process.execPath, [cli, 'policy', 'upgrade', '--root', dir, '--dry-run', '--json'], { encoding: 'utf8', env });
  assert.equal(dryUpgrade.status, 0, dryUpgrade.stderr);
  assert.equal(JSON.parse(dryUpgrade.stdout).action, 'upgraded');

  const upgrade = spawnSync(process.execPath, [cli, 'policy', 'upgrade', '--root', dir, '--json'], { encoding: 'utf8', env });
  assert.equal(upgrade.status, 0, upgrade.stderr);
  const upgraded = JSON.parse(upgrade.stdout);
  assert.equal(upgraded.changed, true);
  assert.deepEqual(upgraded.added.sort(), ['context', 'freshness', 'upkeep']);

  const policyJson = JSON.parse(await readFile(join(dir, '.aw', 'memory', 'policy.yaml'), 'utf8'));
  assert.equal(policyJson.context.docs_access, 'block');
  assert.equal(policyJson.upkeep.catch_up_hours, 36);

  const reUpgrade = spawnSync(process.execPath, [cli, 'policy', 'upgrade', '--root', dir, '--json'], { encoding: 'utf8', env });
  assert.equal(reUpgrade.status, 0, reUpgrade.stderr);
  assert.equal(JSON.parse(reUpgrade.stdout).action, 'unchanged');

  // 3. 0-byte boot and boot --lite emit "memory empty" once without error or deletion.
  const bootFull = spawnSync(process.execPath, [cli, 'boot', '--root', dir], { encoding: 'utf8', env });
  assert.equal(bootFull.status, 0, bootFull.stderr);
  assert.equal(bootFull.stdout.match(/memory empty/g)?.length, 1);

  const bootLite = spawnSync(process.execPath, [cli, 'boot', '--lite', '--root', dir], { encoding: 'utf8', env });
  assert.equal(bootLite.status, 0, bootLite.stderr);
  assert.equal(bootLite.stdout.match(/memory empty/g)?.length, 1);
  assert.equal((await stat(join(dir, '.aw', 'memory', 'events.jsonl'))).size, 0);

  // 4. init registers projects into ~/.aw-memory/projects.json and upkeep --all prunes missing ones.
  const init1 = spawnSync(process.execPath, [cli, 'init', '--root', dir], { encoding: 'utf8', env });
  assert.equal(init1.status, 0, init1.stderr);
  const init2 = spawnSync(process.execPath, [cli, 'init', '--root', emptyDir], { encoding: 'utf8', env });
  assert.equal(init2.status, 0, init2.stderr);

  const registryPath = join(home, '.aw-memory', 'projects.json');
  const registry = JSON.parse(await readFile(registryPath, 'utf8'));
  assert.deepEqual(registry.projects.map((p) => p.root).sort(), [dir, emptyDir].sort());

  await rm(emptyDir, { recursive: true, force: true });
  const upkeepAll = spawnSync(process.execPath, [cli, 'upkeep', '--all', '--json'], { encoding: 'utf8', env: { ...env, AW_MEMORY_DISCOVERY: 'off' } });
  assert.equal(upkeepAll.status, 0, upkeepAll.stderr);
  const upkeepResult = JSON.parse(upkeepAll.stdout);
  assert.deepEqual(upkeepResult.pruned, [emptyDir]);
  assert.equal(upkeepResult.skipped, 1);
  assert.equal(upkeepResult.ran, 0);
});

test('aw-memory shim supports direct record acceptance, --candidate, detectBuiltDocSurfaces, and SessionStart ensureSsotMigration', async (t) => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'aw-mnema-ssot-shim-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const home = join(base, 'home');
  const dir = join(base, 'repo');
  await mkdir(home, { recursive: true });
  await mkdir(join(dir, 'src'), { recursive: true });
  await mkdir(join(dir, 'website', 'docs'), { recursive: true });
  await execFile('git', ['init', '-q'], { cwd: dir });
  await writeFile(join(dir, 'src', 'app.js'), 'export const ssotMarker = true;\n', 'utf8');
  await writeFile(join(dir, 'website', 'docusaurus.config.js'), 'module.exports = { title: "Docs" };\n', 'utf8');
  await writeFile(join(dir, 'website', 'docs', 'intro.md'), '# Intro\n', 'utf8');

  const cli = fromRepoRoot('scripts', 'aw-memory.mjs');
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('MNEMA_') && !key.startsWith('AW_')),
  );
  env.HOME = home;
  env.AW_HOME = home;
  env.USERPROFILE = home;
  env.AW_MEMORY_DISCOVERY = 'off';

  const init = spawnSync(process.execPath, [cli, 'init', '--root', dir], { encoding: 'utf8', env });
  assert.equal(init.status, 0, init.stderr);

  // 1. Direct record accepts immediately into events.jsonl and appears in boot.
  const direct = spawnSync(process.execPath, [
    cli, 'record', 'decision',
    '--root', dir,
    '--subject', 'SSOT direct acceptance',
    '--statement', 'Verified records accept immediately.',
    '--evidence', 'file:src/app.js',
    '--quote', 'ssotMarker = true',
    '--json',
  ], { encoding: 'utf8', env });
  assert.equal(direct.status, 0, direct.stderr);
  const directJson = JSON.parse(direct.stdout);
  assert.equal(directJson.status, 'accepted');
  assert.equal(directJson.accepted_by, 'agent-direct');

  // 2. --candidate queues into inbox.jsonl without appearing in boot.
  const cand = spawnSync(process.execPath, [
    cli, 'record', 'trap',
    '--root', dir,
    '--subject', 'Candidate only trap',
    '--statement', 'Queued via --candidate.',
    '--evidence', 'file:src/app.js',
    '--candidate',
    '--json',
  ], { encoding: 'utf8', env });
  assert.equal(cand.status, 0, cand.stderr);
  const candJson = JSON.parse(cand.stdout);
  assert.equal(candJson.status, 'candidate');

  const boot = spawnSync(process.execPath, [cli, 'boot', '--lite', '--root', dir], { encoding: 'utf8', env });
  assert.equal(boot.status, 0, boot.stderr);
  assert.match(boot.stdout, /SSOT direct acceptance/);
  assert.doesNotMatch(boot.stdout, /Candidate only trap/);

  const inbox = await readFile(join(dir, '.aw', 'memory', 'inbox.jsonl'), 'utf8');
  assert.match(inbox, /Candidate only trap/);

  // 3. detectBuiltDocSurfaces detects Docusaurus website/docs/**.
  const { detectBuiltDocSurfaces } = await import('../packages/mnema/lib/memory/doc-surfaces.mjs');
  const surfaces = await detectBuiltDocSurfaces(dir);
  assert.ok(surfaces.globs.includes('website/docs/**'), `expected website/docs/** in ${surfaces.globs.join(', ')}`);

  // 4. SessionStart runs ensureSsotMigration: upgrades docs_access warn->block, sets doc_sync_mode, adds product_docs, and stamps ssot-migration.json.
  const policyPath = join(dir, '.aw', 'memory', 'policy.yaml');
  const rawLines = (await readFile(policyPath, 'utf8')).split('\n');
  const comments = rawLines.filter((line) => line.startsWith('#'));
  const legacyPolicy = JSON.parse(rawLines.filter((line) => !line.startsWith('#')).join('\n'));
  legacyPolicy.context = { docs_access: 'warn', human_docs: ['docs/**'] };
  delete legacyPolicy.doc_sync_mode;
  await writeFile(policyPath, `${[...comments, JSON.stringify(legacyPolicy, null, 2)].join('\n')}\n`, 'utf8');

  const start = spawnSync(process.execPath, [cli, 'hook', 'session-start'], {
    cwd: dir,
    encoding: 'utf8',
    env,
    input: JSON.stringify({ session_id: 'shim-ssot-start', source: 'startup', cwd: dir }),
  });
  assert.equal(start.status, 0, start.stderr);

  const healedPolicy = JSON.parse(
    (await readFile(policyPath, 'utf8')).split('\n').filter((line) => !line.startsWith('#')).join('\n'),
  );
  assert.equal(healedPolicy.doc_sync_mode, 'explicit-only');
  assert.equal(healedPolicy.context.docs_access, 'block');
  assert.ok(healedPolicy.context.product_docs.includes('website/docs/**'));

  const migrationStamp = JSON.parse(
    await readFile(join(dir, '.aw', 'memory', 'cache', 'ssot-migration.json'), 'utf8'),
  );
  assert.equal(migrationStamp.schema, 'mnema.ssot-migration.v1');
});

// AW5: `aw-memory thread` goes through the shim to Mnema, and a linked worktree (where swarm workers and
// parallel sessions run) writes to the main checkout's thread store, never a store of its own.
test('aw-memory thread routes through the shim, and linked worktrees and worker shards share the main checkout thread store', async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'aw-thread-routing-')));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const main = join(dir, 'main');
  const worktree = join(dir, 'wt');
  const git = (args, cwd) => execFile('git', ['-c', 'user.name=probe', '-c', 'user.email=probe@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd });
  await mkdir(main);
  await git(['init', '-q', '-b', 'main'], main);
  await git(['commit', '-q', '--allow-empty', '-m', 'init'], main);

  const cli = fromRepoRoot('scripts', 'aw-memory.mjs');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('MNEMA_') && !key.startsWith('AW_')));
  Object.assign(env, { HOME: dir, AW_HOME: dir, USERPROFILE: dir, AW_MEMORY_DISCOVERY: 'off', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(dir, 'no-gitconfig') });
  const run = (args, cwd) => execFile(process.execPath, [cli, ...args], { cwd, env });
  await run(['init', '--root', main], main);
  await git(['worktree', 'add', '-q', '-b', 'feat/x', worktree], main);

  const started = JSON.parse((await run(['thread', 'new', '--title', 'routing probe', '--branch', 'feat/x', '--json'], main)).stdout);
  const id = started.thread.id;
  assert.match(id, /^thr_[0-9A-HJKMNP-TV-Z]{18}$/);

  // From the linked worktree, with no --root: the note lands in the main checkout's store.
  const noted = await run(['thread', 'note', id, '--text', 'from the worktree'], worktree);
  assert.match(noted.stdout, /Noted evt_\w+ \(main\)/);
  const worker = await run(['thread', 'note', id, '--text', 'from a swarm worker', '--worker', 'w1'], worktree);
  assert.match(worker.stdout, /\(worker\)/);
  await assert.rejects(stat(join(worktree, '.aw')), { code: 'ENOENT' }, 'the worktree must not grow its own memory store');

  const shown = JSON.parse((await run(['thread', 'show', id, '--json'], main)).stdout);
  assert.deepEqual(shown.events.map((event) => [event.text, event.worker ?? null]), [['from the worktree', null], ['from a swarm worker', 'w1']]);
  const listed = JSON.parse((await run(['thread', 'list', '--json'], worktree)).stdout);
  assert.deepEqual(listed.threads.map((thread) => thread.id), [id]);

  // Sweep folds the worker shard into the journal once.
  await run(['thread', 'sweep'], main);
  const swept = JSON.parse((await run(['thread', 'show', id, '--json'], main)).stdout);
  assert.equal(swept.thread.events, 2);
  assert.equal(swept.events.length, 2);

  // AW's own commands never shadow it, and a bad id fails without touching the store.
  await assert.rejects(run(['thread', 'note', '../../escape', '--text', 'x'], main), (error) => error.code === 1 && /invalid thread id/.test(error.stderr));
  await assert.rejects(stat(join(dir, 'escape')), { code: 'ENOENT' });
});
