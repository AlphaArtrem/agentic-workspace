import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  NUDGE_SKILL,
  SUBAGENT_WRAPUP_MAX_CHARS,
  SUBAGENT_WRAPUP_NUDGE,
  SUBAGENT_WRAPUP_THRESHOLD,
  THRESHOLDS,
  agentIdOf,
  antigravityTaskKey,
  emptyTask,
  normalizeAntigravityToolCall,
  nudgeFor,
  readSubagentContextUsage,
  resolveSubagentTranscriptPath,
  subagentKey,
  subagentWrapupNudgeFor,
  transcriptHeadIsSubagent,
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

// ---- Subagent 80K wrap-up nudge (S8) ----

function claudeSidechainJsonl(tokens, { isSidechain = true } = {}) {
  const input = Math.floor(tokens / 2);
  const cacheRead = tokens - input;
  return [
    JSON.stringify({ type: 'user', isSidechain, message: { role: 'user', content: 'slice task' } }),
    JSON.stringify({
      type: 'assistant',
      isSidechain,
      message: {
        role: 'assistant',
        usage: { input_tokens: input, cache_creation_input_tokens: 0, cache_read_input_tokens: cacheRead },
      },
    }),
  ].join('\n');
}

test('subagent wrap-up constants, keys, and pure helpers match the contract', () => {
  assert.equal(SUBAGENT_WRAPUP_THRESHOLD, 80_000);
  assert.equal(SUBAGENT_WRAPUP_MAX_CHARS, 200);
  assert.equal(SUBAGENT_WRAPUP_NUDGE.length <= SUBAGENT_WRAPUP_MAX_CHARS, true);
  assert.equal(
    SUBAGENT_WRAPUP_NUDGE,
    '[aw-skills] Budget reached: stop exploring, write a checkpoint (path:line, done/not done, next step) and report now.',
  );

  assert.equal(agentIdOf({ agent_id: '  a1  ' }), 'a1');
  assert.equal(agentIdOf({ agent_id: '   ' }), null);
  assert.equal(agentIdOf({}), null);

  assert.equal(subagentKey({ session_id: 's1', agent_id: 'a1' }), 's1::subagent::a1');
  assert.equal(subagentKey({ conversationId: 'conv-1', agent_id: 'a1' }), 'conv-1::subagent::a1');
  assert.equal(subagentKey({ agent_id: 'a1' }), 'no-session::subagent::a1');
  assert.equal(subagentKey({ session_id: 's1' }), null);

  assert.equal(subagentWrapupNudgeFor({}, 79_999), null);
  assert.equal(subagentWrapupNudgeFor({}, Number.NaN), null);
  assert.deepEqual(subagentWrapupNudgeFor({}, 80_000), { signal: 'subagent_wrapup', text: SUBAGENT_WRAPUP_NUDGE });
  assert.equal(subagentWrapupNudgeFor({ wrapupNudged: true }, 120_000), null);
});

test('resolveSubagentTranscriptPath and readSubagentContextUsage handle sibling subagent files and isSidechain JSONL', async (t) => {
  const dir = await sandbox(t);
  const parentTranscript = join(dir, 'ses-1.jsonl');
  await writeFile(parentTranscript, claudeSidechainJsonl(10_000, { isSidechain: false }));

  const subDir = join(dir, 'ses-1', 'subagents');
  await mkdir(subDir, { recursive: true });
  const siblingAgentFile = join(subDir, 'agent-a1.jsonl');
  await writeFile(siblingAgentFile, claudeSidechainJsonl(85_000, { isSidechain: true }));

  assert.equal(
    resolveSubagentTranscriptPath({ agent_id: 'a1', transcript_path: parentTranscript }),
    siblingAgentFile,
  );
  assert.equal(
    resolveSubagentTranscriptPath({ agent_id: 'a1', agent_transcript_path: '/explicit/sub.jsonl', transcript_path: parentTranscript }),
    '/explicit/sub.jsonl',
  );

  const directAgentFile = join(subDir, 'a2.jsonl');
  await writeFile(directAgentFile, claudeSidechainJsonl(81_000, { isSidechain: true }));
  assert.equal(
    resolveSubagentTranscriptPath({ agent_id: 'a2', transcriptPath: parentTranscript }),
    directAgentFile,
  );

  const usage = await readSubagentContextUsage({ agent_id: 'a1', transcript_path: parentTranscript });
  assert.equal(usage?.ctx, 85_000);
  assert.equal(usage?.app, 'claude');

  const missing = await readSubagentContextUsage({ agent_id: 'a1', transcript_path: join(dir, 'nope.jsonl') });
  assert.equal(missing, null);
});

test('Claude subagent below 80K (79,999 tokens) is silent and writes no state file', async (t) => {
  const dir = await sandbox(t);
  const transcript = join(dir, 'sub-under.jsonl');
  await writeFile(transcript, claudeSidechainJsonl(79_999, { isSidechain: true }));

  const res = runHook(
    { agent_id: 'a-under', transcript_path: transcript, tool_calls: [1, 2, 3, 4, 5, 6].map((n) => edit(n)) },
    dir,
  );
  assert.equal(res.status, 0);
  assert.equal(res.stdout, '');
  assert.equal((await readdir(dir)).filter((f) => f.endsWith('.json')).length, 0);
});

test('Claude subagent at >= 80K emits one-time <=200-char wrap-up nudge, isolates by agent_id, and leaves main session untouched', async (t) => {
  const dir = await sandbox(t);
  const subA = join(dir, 'sub-a.jsonl');
  const subB = join(dir, 'sub-b.jsonl');
  const mainTranscript = join(dir, 'main.jsonl');
  await writeFile(subA, claudeSidechainJsonl(80_000, { isSidechain: true }));
  await writeFile(subB, claudeSidechainJsonl(95_000, { isSidechain: true }));
  await writeFile(mainTranscript, claudeSidechainJsonl(120_000, { isSidechain: false }));

  const firstA = runHook({ session_id: 's1', agent_id: 'a1', transcript_path: subA, tool_calls: [read(1)] }, dir);
  assert.equal(firstA.status, 0);
  const parsedA = JSON.parse(firstA.stdout);
  assert.equal(parsedA.hookSpecificOutput.hookEventName, 'PostToolBatch');
  assert.equal(parsedA.hookSpecificOutput.additionalContext, SUBAGENT_WRAPUP_NUDGE);
  assert.equal(parsedA.hookSpecificOutput.additionalContext.length <= 200, true);

  // Repeat for same subagent is silent.
  const secondA = runHook({ session_id: 's1', agent_id: 'a1', transcript_path: subA, tool_calls: [read(2)] }, dir);
  assert.equal(secondA.status, 0);
  assert.equal(secondA.stdout, '');

  // Different agent_id in the same session still receives its own one-time nudge.
  const firstB = runHook({ session_id: 's1', agent_id: 'a2', transcript_path: subB, tool_calls: [read(1)] }, dir);
  assert.equal(firstB.status, 0);
  assert.equal(JSON.parse(firstB.stdout).hookSpecificOutput.additionalContext, SUBAGENT_WRAPUP_NUDGE);

  // Main session without agent_id is completely unaffected even with >= 80K transcript.
  const mainRes = runHook({ session_id: 's1', transcript_path: mainTranscript, tool_calls: [read(1)] }, dir);
  assert.equal(mainRes.status, 0);
  assert.equal(mainRes.stdout, '');
});

test('subagent wrap-up fails open on missing/directory/corrupt transcript, empty agent_id, and unwritable state dir', async (t) => {
  const dir = await sandbox(t);
  const subDir = join(dir, 'a-directory');
  await mkdir(subDir);
  const corrupt = join(dir, 'corrupt.jsonl');
  await writeFile(corrupt, '{broken json\nnot-json\n');
  const valid80k = join(dir, 'valid80k.jsonl');
  await writeFile(valid80k, claudeSidechainJsonl(85_000, { isSidechain: true }));

  for (const input of [
    { agent_id: 'a1', transcript_path: join(dir, 'missing.jsonl'), tool_calls: [read(1)] },
    { agent_id: 'a1', transcript_path: subDir, tool_calls: [read(1)] },
    { agent_id: 'a1', transcript_path: corrupt, tool_calls: [read(1)] },
    { agent_id: '   ', transcript_path: valid80k, tool_calls: [read(1)] },
    { transcript_path: valid80k, tool_calls: [read(1)] },
  ]) {
    const res = runHook(input, dir);
    assert.equal(res.status, 0);
    assert.equal(res.stdout, '');
  }

  // Unwritable AW_SKILLS_STATE_DIR (points to a file): must exit 0 and emit nothing (no repeat-spam).
  const fileAsStateDir = join(dir, 'state-file');
  await writeFile(fileAsStateDir, 'not a dir');
  const claudeUnwritable = runHook({ agent_id: 'a1', transcript_path: valid80k, tool_calls: [read(1)] }, fileAsStateDir);
  assert.equal(claudeUnwritable.status, 0);
  assert.equal(claudeUnwritable.stdout, '');

  const agUnwritable = runAntigravityHook(
    { agent_id: 'a1', hookEventName: 'PostInvocation', transcriptPath: valid80k },
    fileAsStateDir,
  );
  assert.equal(agUnwritable.status, 0);
  assert.deepEqual(JSON.parse(agUnwritable.stdout), {});
});

test('Antigravity PostInvocation with agent_id and PLANNER_RESPONSE >= 80K emits injectSteps once, {} on repeat and PostToolUse', async (t) => {
  const dir = await sandbox(t);
  const agTranscript = join(dir, 'ag-sub.jsonl');
  await writeFile(
    agTranscript,
    `${JSON.stringify({ type: 'PLANNER_RESPONSE', input_tokens: 50_000, cache_read_tokens: 30_000 })}\n`,
  );

  const postTool = runAntigravityHook(
    {
      conversationId: 'conv-ag',
      agent_id: 'ag-1',
      hookEventName: 'PostToolUse',
      transcriptPath: agTranscript,
      toolCall: { name: 'read_file', args: { Path: '/src/a.ts' } },
    },
    dir,
  );
  assert.equal(postTool.status, 0);
  assert.deepEqual(JSON.parse(postTool.stdout), {});

  const post1 = runAntigravityHook(
    { conversationId: 'conv-ag', agent_id: 'ag-1', hookEventName: 'PostInvocation', transcriptPath: agTranscript },
    dir,
  );
  assert.equal(post1.status, 0);
  assert.deepEqual(JSON.parse(post1.stdout), {
    injectSteps: [{ systemMessage: { systemMessage: SUBAGENT_WRAPUP_NUDGE } }],
  });

  const post2 = runAntigravityHook(
    { conversationId: 'conv-ag', agent_id: 'ag-1', hookEventName: 'PostInvocation', transcriptPath: agTranscript },
    dir,
  );
  assert.equal(post2.status, 0);
  assert.deepEqual(JSON.parse(post2.stdout), {});
});

test('parent Claude transcript (isSidechain: false, no subagent sibling) does not trigger wrap-up nudge for subagent', async (t) => {
  const dir = await sandbox(t);
  const mainTranscript = join(dir, 'main.jsonl');
  await writeFile(mainTranscript, claudeSidechainJsonl(120_000, { isSidechain: false }));

  const res = runHook({ session_id: 's1', agent_id: 'a3', transcript_path: mainTranscript, tool_calls: [read(1)] }, dir);
  assert.equal(res.status, 0);
  assert.equal(res.stdout, '');
  assert.equal((await readdir(dir)).filter((f) => f.endsWith('.json')).length, 0);
});

test('Claude PostToolBatch mentioning conversationId/hookEventName in tool_calls is still handled as Claude', async (t) => {
  const dir = await sandbox(t);
  const subTranscript = join(dir, 'sub-claude.jsonl');
  await writeFile(subTranscript, claudeSidechainJsonl(85_000, { isSidechain: true }));

  const res = runHook(
    {
      session_id: 's1',
      agent_id: 'a4',
      transcript_path: subTranscript,
      tool_calls: [
        {
          tool_name: 'Write',
          tool_input: {
            file_path: '/src/conversationId.js',
            content: 'const hookEventName = "PostInvocation";',
          },
        },
      ],
    },
    dir,
  );
  assert.equal(res.status, 0);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.hookSpecificOutput.hookEventName, 'PostToolBatch');
  assert.equal(parsed.hookSpecificOutput.additionalContext, SUBAGENT_WRAPUP_NUDGE);
});

test('empty or whitespace-only stdin exits 0 without writing hook.log, emitting {} only with --antigravity', async (t) => {
  const dir = await sandbox(t);
  for (const input of ['', '   \n\t  ']) {
    const res = runHook(input, dir);
    assert.equal(res.status, 0);
    assert.equal(res.stdout, '');
    assert.deepEqual(await readdir(dir), []);
  }

  for (const input of ['', '   \n\t  ']) {
    const agRes = runAntigravityHook(input, dir);
    assert.equal(agRes.status, 0);
    assert.equal(agRes.stdout, '{}');
    assert.deepEqual(await readdir(dir), []);
  }
});

// ---- Antigravity subagent detection from the transcript head ----

const SUB_HEAD = JSON.stringify({ type: 'SYSTEM_MESSAGE', content: 'You are a helper.\n<subagent_reminder>report back</subagent_reminder>' });
const MAIN_HEAD = JSON.stringify({ type: 'USER_INPUT', content: 'Implement feature X' });

test('transcriptHeadIsSubagent reads only the first line and fails closed', async (t) => {
  const dir = await sandbox(t);
  const sub = join(dir, 'sub.jsonl');
  const main = join(dir, 'main.jsonl');
  const garbage = join(dir, 'garbage.jsonl');
  const lateMarker = join(dir, 'late.jsonl');
  await writeFile(sub, `${SUB_HEAD}\n${MAIN_HEAD}\n`);
  await writeFile(main, `${MAIN_HEAD}\n${SUB_HEAD}\n`);
  await writeFile(garbage, '\u0000\u0001 not json {{{\n');
  await writeFile(lateMarker, `${JSON.stringify({ type: 'SYSTEM_MESSAGE', content: 'x'.repeat(70 * 1024) + '<subagent_reminder>' })}\n`);
  assert.equal(transcriptHeadIsSubagent(sub), true);
  assert.equal(transcriptHeadIsSubagent(main), false);
  assert.equal(transcriptHeadIsSubagent(garbage), false);
  assert.equal(transcriptHeadIsSubagent(lateMarker), false);
  assert.equal(transcriptHeadIsSubagent(join(dir, 'missing.jsonl')), false);
  assert.equal(transcriptHeadIsSubagent(dir), false);
  assert.equal(transcriptHeadIsSubagent(undefined), false);
  assert.equal(transcriptHeadIsSubagent(''), false);
});

test('Antigravity call without agent_id is treated as a subagent when its transcript head says so', async (t) => {
  const dir = await sandbox(t);
  const sub = join(dir, 'sub.jsonl');
  const main = join(dir, 'main.jsonl');
  await writeFile(sub, `${SUB_HEAD}\n`);
  await writeFile(main, `${MAIN_HEAD}\n`);
  const call = { name: 'edit_file', args: { Path: '/a.js', Replacement: lines(300) } };
  // Subagent transcript: tool calls are not recorded, so no state file appears.
  const subState = join(dir, 'state-sub');
  const subRes = runAntigravityHook({ conversationId: 'c-sub', hookEventName: 'PostToolUse', transcriptPath: sub, toolCall: call }, subState);
  assert.equal(subRes.stdout, '{}');
  await assert.rejects(readdir(subState));
  // Main transcript: recorded as before.
  const mainState = join(dir, 'state-main');
  const mainRes = runAntigravityHook({ conversationId: 'c-main', hookEventName: 'PostToolUse', transcriptPath: main, toolCall: call }, mainState);
  assert.equal(mainRes.stdout, '{}');
  assert.equal((await readdir(mainState)).includes('c-main.json'), true);
  const inject = runAntigravityHook({ conversationId: 'c-main', hookEventName: 'PostInvocation', transcriptPath: main }, mainState);
  assert.match(inject.stdout, /injectSteps/);
  const subInject = runAntigravityHook({ conversationId: 'c-sub', hookEventName: 'PostInvocation', transcriptPath: sub }, subState);
  assert.equal(subInject.stdout, '{}');
});
