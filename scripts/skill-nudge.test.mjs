import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  NUDGE_SKILL,
  THRESHOLDS,
  antigravityTaskKey,
  emptyTask,
  normalizeAntigravityToolCall,
  nudgeFor,
  taskKey,
  updateTask,
} from './lib/skill-nudge.mjs';

const hook = fileURLToPath(new URL('./skill-nudge-hook.mjs', import.meta.url));

const read = (n) => ({ tool_name: 'Read', tool_input: { file_path: `/r/f${n}.txt` } });
const edit = (n, text = 'a') => ({ tool_name: 'Edit', tool_input: { file_path: `/e/f${n}.txt`, old_string: 'x', new_string: text } });
const reads = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => read(from + i));
const lines = (n) => Array.from({ length: n }, () => 'l').join('\n');

async function sandbox(t) {
  const dir = await mkdtemp(join(tmpdir(), 'aw-nudge-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

// Spawns the real hook the way Claude Code does: JSON on stdin, state dir via env.
function runHook(input, dir, env = {}) {
  const stdin = typeof input === 'string' ? input : JSON.stringify({ session_id: 's1', prompt_id: 'p1', hook_event_name: 'PostToolBatch', ...input });
  return spawnSync('node', [hook], { input: stdin, encoding: 'utf8', env: { ...process.env, AW_SKILLS_STATE_DIR: dir, ...env } });
}

test('thresholds and skill name match the contract', () => {
  assert.deepEqual(THRESHOLDS, { researchReads: 12, wideFiles: 6, deepLines: 200 });
  assert.equal(NUDGE_SKILL, 'aw-workspace-subagent-orchestration');
  assert.equal(taskKey({ session_id: 's', prompt_id: 'p' }), taskKey({ session_id: 's', prompt_id: 'p' }));
  assert.notEqual(taskKey({ session_id: 's', prompt_id: 'p' }), taskKey({ session_id: 's', prompt_id: 'q' }));
  assert.equal(taskKey({ session_id: 's' }), taskKey({ session_id: 's', prompt_id: 'no-prompt' }));
});

test('updateTask does not mutate its input', () => {
  const before = emptyTask();
  const snapshot = JSON.stringify(before);
  updateTask(before, [read(1), edit(1)]);
  assert.equal(JSON.stringify(before), snapshot);
});

test('research fires only when the first edit follows 12 distinct reads', () => {
  let task = updateTask(emptyTask(), [...reads(1, 11), edit(1)]);
  assert.equal(nudgeFor(task), null);
  task = updateTask(emptyTask(), [...reads(1, 12), read(1), edit(1)]);
  const nudge = nudgeFor(task);
  assert.equal(nudge.signal, 'research');
  assert.match(nudge.text, /made 12 reads and searches before its first edit \(research first\)/);
});

test('searches and read-only shell commands count toward research; other shell commands do not', () => {
  const grep = { tool_name: 'Grep', tool_input: { pattern: 'x' } };
  const shell = (command) => ({ tool_name: 'Bash', tool_input: { command } });
  const looked = [...reads(1, 5), grep, grep, { tool_name: 'Glob', tool_input: { pattern: '*' } }, shell('cat a'), shell('sed -n 1,9p a'), shell('git log -3')];
  // 5 reads + 6 searches = 11: one short of the threshold. Test runs and in-place edits are not research.
  const below = updateTask(emptyTask(), [...looked, shell('node --test x'), shell('sed -i s/a/b/ f'), edit(1)]);
  assert.equal(nudgeFor(below), null);
  const at = updateTask(emptyTask(), [...looked, shell('grep -rn y .'), edit(1)]);
  assert.match(nudgeFor(at).text, /made 12 reads and searches before its first edit/);
  assert.equal(JSON.stringify(at).includes('grep -rn'), false, 'state stores counts, not commands');
});

test('a question that reads many files and never edits gets no nudge', () => {
  const task = updateTask(emptyTask(), reads(1, 30));
  assert.equal(nudgeFor(task), null);
});

test('research is decided at the first edit, not by later reads', () => {
  let task = updateTask(emptyTask(), [...reads(1, 3), edit(1)]);
  task = updateTask(task, reads(4, 30));
  assert.equal(nudgeFor(task), null);
});

test('wide fires at six distinct edited files, not five', () => {
  let task = updateTask(emptyTask(), [1, 2, 3, 4, 5].map((n) => edit(n)));
  assert.equal(nudgeFor(task), null);
  task = updateTask(task, [edit(5), edit(6)]);
  const nudge = nudgeFor(task);
  assert.equal(nudge.signal, 'wide');
  assert.match(nudge.text, /has edited 6 files \(wide\)/);
});

test('deep fires at 200 changed lines across Edit, MultiEdit, Write and NotebookEdit', () => {
  let task = updateTask(emptyTask(), [edit(1, lines(100)), { tool_name: 'Write', tool_input: { file_path: '/w', content: lines(50) } }]);
  task = updateTask(task, [
    { tool_name: 'MultiEdit', tool_input: { file_path: '/m', edits: [{ new_string: lines(20) }, { new_string: lines(20) }] } },
  ]);
  assert.equal(nudgeFor(task), null); // 190
  task = updateTask(task, [{ tool_name: 'NotebookEdit', tool_input: { notebook_path: '/n.ipynb', new_source: lines(10) } }]);
  const nudge = nudgeFor(task);
  assert.equal(nudge.signal, 'deep');
  assert.match(nudge.text, /has changed about 200 lines \(deep\)/);
});

test('a Skill call for subagent-orchestration suppresses every signal', () => {
  const skill = { tool_name: 'Skill', tool_input: { skill: NUDGE_SKILL } };
  const task = updateTask(emptyTask(), [skill, ...reads(1, 12), edit(1, lines(300))]);
  assert.equal(task.skillLoaded, true);
  assert.equal(nudgeFor(task), null);
  assert.equal(nudgeFor(updateTask(emptyTask(), [{ tool_name: 'Skill', tool_input: { skill: 'other' } }, ...reads(1, 12), edit(1)])).signal, 'research');
});

test('hook nudges once with the exact output shape, then stays quiet', async (t) => {
  const dir = await sandbox(t);
  const first = runHook({ tool_calls: [...reads(1, 12), edit(1)] }, dir);
  assert.equal(first.status, 0);
  const out = JSON.parse(first.stdout);
  assert.deepEqual(Object.keys(out), ['hookSpecificOutput']);
  assert.deepEqual(Object.keys(out.hookSpecificOutput).sort(), ['additionalContext', 'hookEventName']);
  assert.equal(out.hookSpecificOutput.hookEventName, 'PostToolBatch');
  assert.match(out.hookSpecificOutput.additionalContext, /^\[aw-skills\] This task made 12 reads and searches before its first edit \(research first\)\. Load the aw-workspace-subagent-orchestration skill/);
  const second = runHook({ tool_calls: [edit(2), edit(3), edit(4), edit(5), edit(6), edit(7)] }, dir);
  assert.equal(second.status, 0);
  assert.equal(second.stdout, '');
});

test('hook accumulates across batches and keeps prompts separate', async (t) => {
  const dir = await sandbox(t);
  assert.equal(runHook({ tool_calls: [1, 2, 3].map((n) => edit(n)) }, dir).stdout, '');
  assert.equal(runHook({ tool_calls: [1, 2, 3].map((n) => edit(n + 10)) }, dir, {}).stdout.includes('wide'), true);
  const other = runHook({ prompt_id: 'p2', tool_calls: [edit(1), edit(2), edit(3)] }, dir);
  assert.equal(other.stdout, '');
});

test('hook ignores batches fired inside a subagent', async (t) => {
  const dir = await sandbox(t);
  const result = runHook({ agent_id: 'a1', tool_calls: [1, 2, 3, 4, 5, 6].map((n) => edit(n)) }, dir);
  assert.equal(result.stdout, '');
  assert.equal((await readdir(dir)).filter((f) => f.endsWith('.json')).length, 0);
});

test('AW_SKILLS_NUDGE=off prints nothing and writes nothing', async (t) => {
  const dir = await sandbox(t);
  const result = runHook({ tool_calls: [1, 2, 3, 4, 5, 6].map((n) => edit(n)) }, dir, { AW_SKILLS_NUDGE: 'off' });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
  assert.deepEqual(await readdir(dir), []);
});

test('malformed or incomplete stdin exits 0 with no stdout', async (t) => {
  const dir = await sandbox(t);
  for (const input of ['not json', '', '[]', '{"session_id":"s"}', '{"tool_calls":[]}']) {
    const result = runHook(input, dir);
    assert.equal(result.status, 0, input);
    assert.equal(result.stdout, '', input);
  }
});

test('state lives in the state dir and holds paths and counts, never contents', async (t) => {
  const dir = await sandbox(t);
  runHook({ session_id: 'ses/../1', tool_calls: [edit(1, 'SECRET-CONTENT'), { tool_name: 'Write', tool_input: { file_path: '/w', content: 'SECRET-BODY' } }] }, dir);
  const files = (await readdir(dir)).filter((f) => f.endsWith('.json'));
  assert.equal(files.length, 1);
  assert.ok(!files[0].includes('/') && !files[0].includes('..'));
  const raw = await readFile(join(dir, files[0]), 'utf8');
  assert.ok(!raw.includes('SECRET'));
  assert.ok(raw.includes('/e/f1.txt'));
});

// ---- Antigravity PostToolUse + PostInvocation ----

function runAntigravityHook(input, dir, env = {}, extraArgs = ['--antigravity']) {
  const stdin = typeof input === 'string'
    ? input
    : JSON.stringify({ conversationId: 'conv-1', lastUserInput: 'Implement feature X', ...input });
  return spawnSync('node', [hook, ...extraArgs], {
    input: stdin,
    encoding: 'utf8',
    env: { ...process.env, AW_SKILLS_STATE_DIR: dir, ...env },
  });
}

test('normalizeAntigravityToolCall maps read_file, run_command, write_file, edit_file (Replacement & Edits[]), and suppressions', () => {
  let task = emptyTask();
  for (let i = 1; i <= 6; i += 1) {
    task = updateTask(task, [normalizeAntigravityToolCall({ name: 'read_file', args: { Path: `/ag/r${i}.js` } })]);
  }
  for (let i = 1; i <= 6; i += 1) {
    task = updateTask(task, [normalizeAntigravityToolCall({ name: 'run_command', args: { CommandLine: `rg sym${i} src` } })]);
  }
  task = updateTask(task, [normalizeAntigravityToolCall({ name: 'run_command', args: { CommandLine: 'npm test' } })]);
  task = updateTask(task, [
    normalizeAntigravityToolCall({ name: 'edit_file', args: { Path: '/ag/e1.js', Target: 'a', Replacement: 'b' } }),
  ]);
  assert.equal(nudgeFor(task)?.signal, 'research');

  let deepTask = emptyTask();
  deepTask = updateTask(deepTask, [
    normalizeAntigravityToolCall({ name: 'write_file', args: { Path: '/ag/w.js', Content: lines(100) } }),
    normalizeAntigravityToolCall({ name: 'edit_file', args: { Path: '/ag/e2.js', Replacement: lines(50) } }),
    normalizeAntigravityToolCall({
      name: 'edit_file',
      args: { Path: '/ag/e3.js', Edits: [{ Replacement: lines(25) }, { Replacement: lines(25) }] },
    }),
  ]);
  assert.equal(nudgeFor(deepTask)?.signal, 'deep');

  const invoked = updateTask(deepTask, [
    normalizeAntigravityToolCall({ name: 'invoke_subagent', args: { TypeName: 'scout', Role: 'Scout', Prompt: 'find' } }),
  ]);
  assert.equal(invoked.skillLoaded, true);
  assert.equal(nudgeFor(invoked), null);

  const readSkill = updateTask(deepTask, [
    normalizeAntigravityToolCall({
      name: 'read_file',
      args: { Path: '/repo/.agents/skills/aw-workspace-subagent-orchestration/SKILL.md' },
    }),
  ]);
  assert.equal(readSkill.skillLoaded, true);
  assert.equal(nudgeFor(readSkill), null);
});

test('antigravityTaskKey preserves task continuity on <SYSTEM_MESSAGE> wakeups and separates distinct prompts', () => {
  const k1 = antigravityTaskKey({ conversationId: 'c1', lastUserInput: 'Build slice 1' }, {});
  const k2 = antigravityTaskKey({ conversationId: 'c1', lastUserInput: 'Build slice 2' }, { [k1]: emptyTask() });
  assert.notEqual(k1, k2);

  const wake1 = antigravityTaskKey(
    { conversationId: 'c1', lastUserInput: '<SYSTEM_MESSAGE>\nBackground task done\n</SYSTEM_MESSAGE>' },
    { [k1]: emptyTask(), [k2]: emptyTask() },
  );
  assert.equal(wake1, k2);

  const wakePrefixed = antigravityTaskKey(
    {
      conversationId: 'c1',
      lastUserInput: 'The following is a <SYSTEM_MESSAGE> not actually sent by the user.\n\n<SYSTEM_MESSAGE>ok</SYSTEM_MESSAGE>',
    },
    { [k1]: emptyTask() },
  );
  assert.equal(wakePrefixed, k1);
});

test('Antigravity PostToolUse emits {} and PostInvocation emits injectSteps once per prompt (research, wide, deep)', async (t) => {
  const dir = await sandbox(t);

  // Research threshold (12 lookups before first edit) via PostToolUse + PostInvocation (also works without --antigravity flag)
  for (let i = 1; i <= 10; i += 1) {
    const res = runAntigravityHook(
      { hookEventName: 'PostToolUse', toolCall: { name: 'read_file', args: { Path: `/src/f${i}.ts` } } },
      dir,
      {},
      [],
    );
    assert.equal(res.status, 0);
    assert.deepEqual(JSON.parse(res.stdout), {});
  }
  for (let i = 1; i <= 2; i += 1) {
    const res = runAntigravityHook(
      { hookEventName: 'PostToolUse', toolCall: { name: 'run_command', args: { CommandLine: `grep -rn q${i} src` } } },
      dir,
    );
    assert.deepEqual(JSON.parse(res.stdout), {});
  }
  const firstEdit = runAntigravityHook(
    { hookEventName: 'PostToolUse', toolCall: { name: 'edit_file', args: { Path: '/src/e1.ts', Replacement: 'x' } } },
    dir,
  );
  assert.deepEqual(JSON.parse(firstEdit.stdout), {});

  const post1 = runAntigravityHook({ hookEventName: 'PostInvocation' }, dir);
  assert.equal(post1.status, 0);
  const parsed1 = JSON.parse(post1.stdout);
  assert.equal(Array.isArray(parsed1.injectSteps), true);
  assert.equal(parsed1.injectSteps.length, 1);
  assert.match(
    parsed1.injectSteps[0].systemMessage.systemMessage,
    /^\[aw-skills\] This task made 12 reads and searches before its first edit \(research first\)\. Load the aw-workspace-subagent-orchestration skill/,
  );

  // Second PostInvocation on same prompt stays quiet ({})
  const post1Again = runAntigravityHook({ hookEventName: 'PostInvocation' }, dir);
  assert.deepEqual(JSON.parse(post1Again.stdout), {});

  // New user prompt: wide threshold across <SYSTEM_MESSAGE> wakeup continuity
  for (let i = 1; i <= 3; i += 1) {
    const res = runAntigravityHook(
      {
        lastUserInput: 'Wide refactor across modules',
        hookEventName: 'PostToolUse',
        toolCall: { name: 'write_file', args: { Path: `/src/w${i}.ts`, Content: 'export const x = 1;' } },
      },
      dir,
    );
    assert.deepEqual(JSON.parse(res.stdout), {});
  }
  assert.deepEqual(
    JSON.parse(runAntigravityHook({ lastUserInput: 'Wide refactor across modules', hookEventName: 'PostInvocation' }, dir).stdout),
    {},
  );
  for (let i = 4; i <= 6; i += 1) {
    const res = runAntigravityHook(
      {
        lastUserInput: '<SYSTEM_MESSAGE>Timer fired</SYSTEM_MESSAGE>',
        hookEventName: 'PostToolUse',
        toolCall: { name: 'edit_file', args: { Path: `/src/w${i}.ts`, Edits: [{ Replacement: 'export const y = 2;' }] } },
      },
      dir,
    );
    assert.deepEqual(JSON.parse(res.stdout), {});
  }
  const postWide = JSON.parse(
    runAntigravityHook({ lastUserInput: '<SYSTEM_MESSAGE>Timer fired</SYSTEM_MESSAGE>', hookEventName: 'PostInvocation' }, dir).stdout,
  );
  assert.match(postWide.injectSteps[0].systemMessage.systemMessage, /has edited 6 files \(wide\)/);

  // Third user prompt: deep threshold (200 lines) suppressed by invoke_subagent
  runAntigravityHook(
    {
      lastUserInput: 'Deep rewrite with subagent',
      hookEventName: 'PostToolUse',
      toolCall: { name: 'invoke_subagent', args: { TypeName: 'implementer', Role: 'Implementer', Prompt: 'go' } },
    },
    dir,
  );
  runAntigravityHook(
    {
      lastUserInput: 'Deep rewrite with subagent',
      hookEventName: 'PostToolUse',
      toolCall: { name: 'write_file', args: { Path: '/src/big.ts', Content: lines(250) } },
    },
    dir,
  );
  assert.deepEqual(
    JSON.parse(runAntigravityHook({ lastUserInput: 'Deep rewrite with subagent', hookEventName: 'PostInvocation' }, dir).stdout),
    {},
  );
});

test('Antigravity mode emits {} when AW_SKILLS_NUDGE=off or stdin is malformed', async (t) => {
  const dir = await sandbox(t);
  const off = runAntigravityHook(
    { hookEventName: 'PostInvocation' },
    dir,
    { AW_SKILLS_NUDGE: 'off' },
    [],
  );
  assert.equal(off.status, 0);
  assert.deepEqual(JSON.parse(off.stdout), {});
  assert.deepEqual(await readdir(dir), []);

  for (const bad of ['not json', '', '[]', '{"conversationId":""}', '{"hookEventName":"PostInvocation"}']) {
    const res = runAntigravityHook(bad, dir);
    assert.equal(res.status, 0, bad);
    assert.deepEqual(JSON.parse(res.stdout), {}, bad);
  }
});

test('Antigravity subagent conversations starting with <SYSTEM_MESSAGE> are never nudged, and metadata wrappers do not split a prompt', async (t) => {
  const dir = await sandbox(t);
  const subPrompt = 'The following is a <SYSTEM_MESSAGE> not actually sent by the user.\n\n<SYSTEM_MESSAGE>Implement slice</SYSTEM_MESSAGE>';
  for (let i = 1; i <= 7; i += 1) {
    const res = runAntigravityHook(
      {
        conversationId: 'subagent-conv-1',
        lastUserInput: subPrompt,
        hookEventName: 'PostToolUse',
        toolCall: { name: 'write_file', args: { Path: `/src/sub${i}.ts`, Content: lines(50) } },
      },
      dir,
    );
    assert.equal(res.status, 0);
    assert.deepEqual(JSON.parse(res.stdout), {});
  }
  const subPost = runAntigravityHook(
    { conversationId: 'subagent-conv-1', lastUserInput: subPrompt, hookEventName: 'PostInvocation' },
    dir,
  );
  assert.equal(subPost.status, 0);
  assert.deepEqual(JSON.parse(subPost.stdout), {});

  const kPlain = antigravityTaskKey({ conversationId: 'c1', lastUserInput: '<USER_REQUEST>\nFix bug\n</USER_REQUEST>' }, {});
  const kMeta = antigravityTaskKey(
    {
      conversationId: 'c1',
      lastUserInput: '<USER_REQUEST>\nFix bug\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\ntime: now\n</ADDITIONAL_METADATA>',
    },
    {},
  );
  assert.equal(kPlain, kMeta);
});
