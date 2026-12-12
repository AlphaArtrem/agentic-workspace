import { execFile as execFileCallback } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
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
