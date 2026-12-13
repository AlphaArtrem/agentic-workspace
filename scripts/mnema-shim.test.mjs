import { execFile as execFileCallback, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
  const init = await execFile(process.execPath, [cli, 'init', '--root', dir]);
  assert.match(init.stdout, /\.aw\/memory/);
  await readFile(join(dir, '.aw', 'memory', 'events.jsonl'), 'utf8');

  const stage = await execFile(process.execPath, [cli, 'stage', 'shim stage works', '--root', dir]);
  assert.match(stage.stdout, /Recorded stage/);

  const boot = await execFile(process.execPath, [cli, 'boot', '--lite', '--root', dir]);
  assert.match(boot.stdout, /shim stage works/);
  assert.match(boot.stdout, /\baw-memory\b/);
  assert.doesNotMatch(boot.stdout, /(?<![/.])\bmnema\b/i);

  const mcp = await execFile(process.execPath, [fromRepoRoot('scripts', 'aw-memory-mcp.mjs'), '--help']);
  assert.match(mcp.stdout, /Usage:/);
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
    assert.match(contents, /Update related human docs concisely and capture learnings with `aw-memory close-session`/, path);
    assert.match(contents, /record `aw-memory stage` when the stage changes and `aw-memory handoff` before ending unfinished work; the first write starts project memory/, path);
  }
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
