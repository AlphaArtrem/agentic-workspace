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
  SWARM_NUDGE,
  SUBAGENT_WRAPUP_NUDGE,
  SUBAGENT_WRAPUP_THRESHOLD,
  THRESHOLDS,
  agentIdOf,
  antigravityTaskKey,
  emptyTask,
  harnessSessionId,
  harnessTaskKey,
  markNudged,
  normalizeAntigravityToolCall,
  normalizeHarnessToolCall,
  nudgeFor,
  parsePatchEdits,
  readSubagentContextUsage,
  resolveSubagentTranscriptPath,
  subagentKey,
  subagentWrapupNudgeFor,
  taskKey,
  updateTask,
  countHeadlessLaunches,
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

// ---- Subagent 300K wrap-up nudge (S8) ----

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
  assert.equal(SUBAGENT_WRAPUP_THRESHOLD, 300_000);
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

  assert.equal(subagentWrapupNudgeFor({}, 299_999), null);
  assert.equal(subagentWrapupNudgeFor({}, Number.NaN), null);
  assert.deepEqual(subagentWrapupNudgeFor({}, 300_000), { signal: 'subagent_wrapup', text: SUBAGENT_WRAPUP_NUDGE });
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
  await writeFile(directAgentFile, claudeSidechainJsonl(301_000, { isSidechain: true }));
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

test('Claude subagent below 300K (299,999 tokens) is silent and writes no state file', async (t) => {
  const dir = await sandbox(t);
  const transcript = join(dir, 'sub-under.jsonl');
  await writeFile(transcript, claudeSidechainJsonl(299_999, { isSidechain: true }));

  const res = runHook(
    { agent_id: 'a-under', transcript_path: transcript, tool_calls: [1, 2, 3, 4, 5, 6].map((n) => edit(n)) },
    dir,
  );
  assert.equal(res.status, 0);
  assert.equal(res.stdout, '');
  assert.equal((await readdir(dir)).filter((f) => f.endsWith('.json')).length, 0);
});

test('Claude subagent at >= 300K emits one-time <=200-char wrap-up nudge, isolates by agent_id, and leaves main session untouched', async (t) => {
  const dir = await sandbox(t);
  const subA = join(dir, 'sub-a.jsonl');
  const subB = join(dir, 'sub-b.jsonl');
  const mainTranscript = join(dir, 'main.jsonl');
  await writeFile(subA, claudeSidechainJsonl(300_000, { isSidechain: true }));
  await writeFile(subB, claudeSidechainJsonl(305_000, { isSidechain: true }));
  await writeFile(mainTranscript, claudeSidechainJsonl(350_000, { isSidechain: false }));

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

  // Main session without agent_id is completely unaffected even with >= 300K transcript.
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
  const valid300k = join(dir, 'valid300k.jsonl');
  await writeFile(valid300k, claudeSidechainJsonl(305_000, { isSidechain: true }));

  for (const input of [
    { agent_id: 'a1', transcript_path: join(dir, 'missing.jsonl'), tool_calls: [read(1)] },
    { agent_id: 'a1', transcript_path: subDir, tool_calls: [read(1)] },
    { agent_id: 'a1', transcript_path: corrupt, tool_calls: [read(1)] },
    { agent_id: '   ', transcript_path: valid300k, tool_calls: [read(1)] },
    { transcript_path: valid300k, tool_calls: [read(1)] },
  ]) {
    const res = runHook(input, dir);
    assert.equal(res.status, 0);
    assert.equal(res.stdout, '');
  }

  // Unwritable AW_SKILLS_STATE_DIR (points to a file): must exit 0 and emit nothing (no repeat-spam).
  const fileAsStateDir = join(dir, 'state-file');
  await writeFile(fileAsStateDir, 'not a dir');
  const claudeUnwritable = runHook({ agent_id: 'a1', transcript_path: valid300k, tool_calls: [read(1)] }, fileAsStateDir);
  assert.equal(claudeUnwritable.status, 0);
  assert.equal(claudeUnwritable.stdout, '');

  const agUnwritable = runAntigravityHook(
    { agent_id: 'a1', hookEventName: 'PostInvocation', transcriptPath: valid300k },
    fileAsStateDir,
  );
  assert.equal(agUnwritable.status, 0);
  assert.deepEqual(JSON.parse(agUnwritable.stdout), {});
});

test('Antigravity PostInvocation with agent_id and PLANNER_RESPONSE >= 300K emits injectSteps once, {} on repeat and PostToolUse', async (t) => {
  const dir = await sandbox(t);
  const agTranscript = join(dir, 'ag-sub.jsonl');
  await writeFile(
    agTranscript,
    `${JSON.stringify({ type: 'PLANNER_RESPONSE', input_tokens: 200_000, cache_read_tokens: 100_000 })}\n`,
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
  await writeFile(mainTranscript, claudeSidechainJsonl(350_000, { isSidechain: false }));

  const res = runHook({ session_id: 's1', agent_id: 'a3', transcript_path: mainTranscript, tool_calls: [read(1)] }, dir);
  assert.equal(res.status, 0);
  assert.equal(res.stdout, '');
  assert.equal((await readdir(dir)).filter((f) => f.endsWith('.json')).length, 0);
});

test('Claude PostToolBatch mentioning conversationId/hookEventName in tool_calls is still handled as Claude', async (t) => {
  const dir = await sandbox(t);
  const subTranscript = join(dir, 'sub-claude.jsonl');
  await writeFile(subTranscript, claudeSidechainJsonl(305_000, { isSidechain: true }));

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

// ---- Codex, Cursor and Copilot CLI (--harness) ----

const fixture = async (name) => (await readFile(new URL(`./fixtures/nudge-harness/${name}.jsonl`, import.meta.url), 'utf8'))
  .trim().split('\n').map((line) => JSON.parse(line));

function runHarnessHook(harness, input, dir, env = {}) {
  const stdin = typeof input === 'string' ? input : JSON.stringify(input);
  return spawnSync('node', [hook, '--harness', harness], { input: stdin, encoding: 'utf8', env: { ...process.env, AW_SKILLS_STATE_DIR: dir, ...env } });
}

// One synthetic edit payload per file, in each harness's real shape.
const harnessEdit = {
  codex: (n, extra = {}) => ({ session_id: 's1', turn_id: 't1', hook_event_name: 'PostToolUse', tool_name: 'apply_patch', tool_input: { command: `*** Begin Patch\n*** Add File: f${n}.txt\n+a\n*** End Patch` }, ...extra }),
  cursor: (n, extra = {}) => ({ conversation_id: 'c1', generation_id: 'g1', hook_event_name: 'postToolUse', tool_name: 'Write', tool_input: { file_path: `/w/f${n}.txt`, content: 'a' }, ...extra }),
  copilot: (n, extra = {}) => ({ sessionId: 'p1', toolName: 'create', toolArgs: { path: `/w/f${n}.txt`, file_text: 'a' }, ...extra }),
};
const harnessReply = {
  codex: (text) => ({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } }),
  cursor: (text) => ({ additional_context: text }),
  copilot: (text) => ({ additionalContext: text }),
};

test('parsePatchEdits handles add, update, delete and move with line counts', () => {
  const patch = [
    '*** Begin Patch',
    '*** Add File: new.txt', '+one', '+two',
    '*** Update File: old.txt', '@@', ' keep', '-gone', '+kept1', '+kept2', '+++ odd',
    '*** Delete File: dead.txt',
    '*** Update File: from.txt', '*** Move to: to.txt', '@@', '-x', '+y',
    '*** End Patch',
  ].join('\n');
  assert.deepEqual(parsePatchEdits(patch), [
    { tool_name: 'Edit', tool_input: { file_path: 'new.txt', new_string: 'one\ntwo' } },
    { tool_name: 'Edit', tool_input: { file_path: 'old.txt', new_string: 'kept1\nkept2' } },
    { tool_name: 'Edit', tool_input: { file_path: 'dead.txt', new_string: '' } },
    { tool_name: 'Edit', tool_input: { file_path: 'to.txt', new_string: 'y' } },
  ]);
  const task = updateTask(emptyTask(), parsePatchEdits(patch));
  assert.deepEqual(task.edits, ['new.txt', 'old.txt', 'dead.txt', 'to.txt']);
  assert.equal(task.lines, 5);
  assert.deepEqual(parsePatchEdits(undefined), []);
  assert.deepEqual(parsePatchEdits('no headers'), []);
});

test('codex fixtures normalise: rtk is stripped, apply_patch becomes one Edit per file', async () => {
  const [rtkRead, printf, rtkLs, patch] = await fixture('codex');
  assert.deepEqual(normalizeHarnessToolCall('codex', rtkRead), [{ tool_name: 'Bash', tool_input: { command: 'cat a.txt' } }]);
  assert.equal(normalizeHarnessToolCall('codex', printf)[0].tool_name, 'Bash');
  assert.deepEqual(normalizeHarnessToolCall('codex', rtkLs), [{ tool_name: 'Bash', tool_input: { command: 'ls' } }]);
  assert.deepEqual(normalizeHarnessToolCall('codex', patch), [{ tool_name: 'Edit', tool_input: { file_path: 'a.txt', new_string: 'L2-patched' } }]);
  assert.deepEqual(normalizeHarnessToolCall('codex', { tool_name: 'Read', tool_input: { file_path: '/x' } }), [{ tool_name: 'Read', tool_input: { file_path: '/x' } }]);
  assert.deepEqual(normalizeHarnessToolCall('codex', { tool_name: 'mcp__x__y', tool_input: {} }), []);
});

test('rtk-wrapped search counts as a search before the first edit', () => {
  const task = updateTask(emptyTask(), [{ tool_name: 'Bash', tool_input: { command: 'rtk grep foo src' } }]);
  assert.equal(task.searchesBeforeFirstEdit, 1);
});

test('cursor fixtures normalise to canonical tools', async () => {
  const rows = await fixture('cursor');
  const names = rows.map((row) => normalizeHarnessToolCall('cursor', row).map((c) => c.tool_name).join());
  assert.deepEqual(names, ['Read', 'Bash', 'Read', 'Grep', 'Read', 'Write', 'Write']);
  assert.equal(normalizeHarnessToolCall('cursor', rows[5])[0].tool_input.content, 'l1\nL2-edited\nl3\n');
  const call = (tool_name, tool_input) => normalizeHarnessToolCall('cursor', { tool_name, tool_input });
  assert.deepEqual(call('StrReplace', { file_path: '/a', new_str: 'q\nr' }), [{ tool_name: 'Edit', tool_input: { file_path: '/a', new_string: 'q\nr' } }]);
  assert.deepEqual(call('StrReplace', { file_path: '/a', new_string: 'z' })[0].tool_input.new_string, 'z');
  assert.deepEqual(call('Delete', { file_path: '/a' }), [{ tool_name: 'Edit', tool_input: { file_path: '/a', new_string: '' } }]);
  assert.equal(call('MultiEdit', { file_path: '/a', edits: [{ new_string: 'x' }] })[0].tool_name, 'MultiEdit');
  assert.equal(call('Glob', { glob_pattern: '*' })[0].tool_name, 'Glob');
  const patch = '*** Begin Patch\n*** Add File: n.txt\n+a\n+b\n*** End Patch';
  for (const tool of ['ApplyPatch', 'apply_patch']) {
    assert.deepEqual(call(tool, { diff: patch }), [{ tool_name: 'Edit', tool_input: { file_path: 'n.txt', new_string: 'a\nb' } }]);
  }
});

test('copilot fixtures normalise to canonical tools', async () => {
  const rows = await fixture('copilot');
  const names = rows.map((row) => normalizeHarnessToolCall('copilot', row).map((c) => `${c.tool_name}:${c.tool_input.file_path ?? ''}`).join());
  assert.deepEqual(names, ['Read:/work/a.txt', 'Bash:', 'Read:/work/a.txt', 'Glob:', 'Read:/work/c.txt', 'Edit:/work/a.txt,Edit:/work/c.txt']);
  const call = (toolName, toolArgs) => normalizeHarnessToolCall('copilot', { toolName, toolArgs });
  assert.deepEqual(call('edit', { path: '/a', new_str: 'q' }), [{ tool_name: 'Edit', tool_input: { file_path: '/a', new_string: 'q' } }]);
  assert.deepEqual(call('create', { path: '/a', file_text: 'q' }), [{ tool_name: 'Write', tool_input: { file_path: '/a', content: 'q' } }]);
  assert.equal(call('grep', { pattern: 'x' })[0].tool_name, 'Grep');
  assert.deepEqual(call('unknown', {}), []);
});

test('harness session ids and task keys: codex per turn, cursor per generation, copilot per session', async () => {
  const [codexA] = await fixture('codex');
  assert.equal(harnessSessionId('codex', codexA), codexA.session_id);
  assert.equal(harnessTaskKey('codex', codexA), `${codexA.session_id}::${codexA.turn_id}`);
  assert.notEqual(harnessTaskKey('codex', codexA), harnessTaskKey('codex', { ...codexA, turn_id: 'other' }));
  assert.equal(harnessTaskKey('codex', { session_id: 's' }), 's::no-turn');
  const [cursorA] = await fixture('cursor');
  assert.equal(harnessSessionId('cursor', cursorA), cursorA.conversation_id);
  assert.equal(harnessSessionId('cursor', { session_id: 'only' }), 'only');
  assert.equal(harnessTaskKey('cursor', { conversation_id: 'c' }), 'c::no-gen');
  const [copilotA] = await fixture('copilot');
  assert.equal(harnessSessionId('copilot', copilotA), copilotA.sessionId);
  assert.equal(harnessTaskKey('copilot', copilotA), `${copilotA.sessionId}::session`);
  assert.equal(harnessSessionId('copilot', {}), null);
  assert.equal(harnessTaskKey('codex', null), null);
});

for (const harness of ['codex', 'cursor', 'copilot']) {
  test(`${harness} hook: six edited files give exactly one nudge in the harness reply shape`, async (t) => {
    const dir = await sandbox(t);
    const outputs = [];
    for (let n = 1; n <= 7; n += 1) {
      const result = runHarnessHook(harness, harnessEdit[harness](n), dir);
      assert.equal(result.status, 0, result.stderr);
      outputs.push(result.stdout);
    }
    assert.deepEqual(outputs.slice(0, 5), ['', '', '', '', '']);
    const nudge = nudgeFor({ ...emptyTask(), edits: Array.from({ length: 6 }, (_, i) => `f${i}`) });
    assert.deepEqual(JSON.parse(outputs[5]), harnessReply[harness](nudge.text));
    assert.equal(outputs[6], '', 'silent on repeat');
  });

  test(`${harness} hook: a small task and AW_SKILLS_NUDGE=off print nothing`, async (t) => {
    const dir = await sandbox(t);
    const small = runHarnessHook(harness, harnessEdit[harness](1), dir);
    assert.equal(small.status, 0);
    assert.equal(small.stdout, '');
    for (let n = 2; n <= 6; n += 1) {
      const off = runHarnessHook(harness, harnessEdit[harness](n), dir, { AW_SKILLS_NUDGE: 'off' });
      assert.equal(off.status, 0);
      assert.equal(off.stdout, '');
    }
  });

  test(`${harness} hook: malformed stdin exits 0 with no stdout`, async (t) => {
    const dir = await sandbox(t);
    for (const bad of ['{not json', '', '   ', 'null', '[]', '{}', '"x"']) {
      const result = runHarnessHook(harness, bad, dir);
      assert.equal(result.status, 0);
      assert.equal(result.stdout, '');
    }
  });
}

test('codex hook: a new turn_id starts a fresh task', async (t) => {
  const dir = await sandbox(t);
  for (let n = 1; n <= 5; n += 1) runHarnessHook('codex', harnessEdit.codex(n), dir);
  // The sixth file lands in a new turn, so the first turn's five files do not count.
  assert.equal(runHarnessHook('codex', harnessEdit.codex(6, { turn_id: 't2' }), dir).stdout, '');
  for (let n = 7; n <= 10; n += 1) assert.equal(runHarnessHook('codex', harnessEdit.codex(n, { turn_id: 't2' }), dir).stdout, '');
  assert.notEqual(runHarnessHook('codex', harnessEdit.codex(11, { turn_id: 't2' }), dir).stdout, '');
});

test('cursor hook: a new generation_id starts a fresh task', async (t) => {
  const dir = await sandbox(t);
  for (let n = 1; n <= 5; n += 1) runHarnessHook('cursor', harnessEdit.cursor(n), dir);
  assert.equal(runHarnessHook('cursor', harnessEdit.cursor(6, { generation_id: 'g2' }), dir).stdout, '');
});

test('copilot hook without a prompt event: one task per session, separate sessions do not mix', async (t) => {
  const dir = await sandbox(t);
  for (let n = 1; n <= 5; n += 1) runHarnessHook('copilot', harnessEdit.copilot(n), dir);
  assert.equal(runHarnessHook('copilot', harnessEdit.copilot(6, { sessionId: 'p2' }), dir).stdout, '');
  assert.notEqual(runHarnessHook('copilot', harnessEdit.copilot(6), dir).stdout, '');
});

const copilotPrompt = (dir, sessionId = 'p1') => spawnSync('node', [hook, '--harness', 'copilot', '--event', 'prompt'], {
  input: JSON.stringify({ sessionId, timestamp: 1, cwd: '/w', prompt: 'do it' }), encoding: 'utf8', env: { ...process.env, AW_SKILLS_STATE_DIR: dir },
});

test('copilot hook: a prompt event prints nothing, exits 0, and starts a fresh task', async (t) => {
  const dir = await sandbox(t);
  const first = copilotPrompt(dir);
  assert.equal(first.status, 0);
  assert.equal(first.stdout, '');
  const nudges = (from, to) => {
    let count = 0;
    for (let n = from; n <= to; n += 1) if (runHarnessHook('copilot', harnessEdit.copilot(n), dir).stdout !== '') count += 1;
    return count;
  };
  assert.equal(nudges(1, 6), 1);
  assert.equal(copilotPrompt(dir).stdout, '');
  assert.equal(nudges(7, 12), 1);
});

test('copilot hook: six edits spread over two prompts never nudge', async (t) => {
  const dir = await sandbox(t);
  copilotPrompt(dir);
  for (let n = 1; n <= 3; n += 1) assert.equal(runHarnessHook('copilot', harnessEdit.copilot(n), dir).stdout, '');
  copilotPrompt(dir);
  for (let n = 4; n <= 6; n += 1) assert.equal(runHarnessHook('copilot', harnessEdit.copilot(n), dir).stdout, '');
});

test('copilot task key is per prompt once a counter exists', () => {
  assert.equal(harnessTaskKey('copilot', { sessionId: 's' }, 2), 's::p2');
  assert.equal(harnessTaskKey('copilot', { sessionId: 's' }), 's::session');
});

test('hook with an unknown or missing --harness value exits 0 and prints nothing', async (t) => {
  const dir = await sandbox(t);
  for (const args of [['--harness', 'vim'], ['--harness']]) {
    const result = spawnSync('node', [hook, ...args], { input: JSON.stringify(harnessEdit.codex(1)), encoding: 'utf8', env: { ...process.env, AW_SKILLS_STATE_DIR: dir } });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
  }
  assert.deepEqual((await readdir(dir)).filter((name) => name.endsWith('.json')), []);
});

test('rtk-wrapped shell reads count as lookups (Codex rewrites cat to rtk read)', () => {
  const calls = ['rtk read a.txt', 'rtk grep -n x .', 'rtk ls', 'cat b.txt'].flatMap((command) =>
    normalizeHarnessToolCall('codex', { session_id: 's', turn_id: 't', tool_name: 'Bash', tool_input: { command } }));
  const task = updateTask(emptyTask(), calls);
  assert.equal(task.searchesBeforeFirstEdit, 4);
});

const workflow = { tool_name: 'Workflow', tool_input: { script: 'export const meta = {}' } };

test('a native Workflow call nudges toward aw-memory swarm, even after the orchestration skill loaded', () => {
  const skill = { tool_name: 'Skill', tool_input: { skill: NUDGE_SKILL } };
  const task = updateTask(emptyTask(), [skill, workflow]);
  const nudge = nudgeFor(task);
  assert.equal(nudge.signal, 'native_swarm');
  assert.match(nudge.text, /aw-memory swarm run/);
  assert.equal(nudgeFor(updateTask(emptyTask(), [read(1)])), null);
});

const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });

test('two headless CLI launches in one task nudge toward aw-memory swarm, one does not', () => {
  const one = updateTask(emptyTask(), [bash('claude -p --permission-mode plan "summarize README.md"')]);
  assert.equal(nudgeFor(one), null);
  const two = updateTask(one, [bash('rtk codex exec -s read-only "summarize x"')]);
  assert.equal(nudgeFor(two).signal, 'native_swarm');
  const oneLine = updateTask(emptyTask(), [bash('claude -p "a" & claude -p "b" & wait')]);
  assert.equal(nudgeFor(oneLine).signal, 'native_swarm');
  const copilotTwo = updateTask(emptyTask(), ['copilot -p "a"', 'opencode run "b"'].flatMap((command) =>
    normalizeHarnessToolCall('copilot', { sessionId: 's', toolName: 'bash', toolArgs: { command } })));
  assert.equal(nudgeFor(copilotTwo).signal, 'native_swarm');
});

test('common launch forms count: env prefix, loops, xargs, absolute path, long flags', () => {
  for (const command of [
    'FOO=1 claude -p "x"', 'for f in a b; do claude -p "$f"; done', 'timeout 60 codex exec "x"', '/opt/homebrew/bin/claude --print "x"',
    'ls | xargs -P3 claude -p', 'nohup opencode run "x" &', 'copilot --prompt "x"', 'codex -a never exec "x"',
  ]) assert.ok(countHeadlessLaunches(command) >= 1, command);
  for (const command of ['claude mcp add s -- npx -p pkg', 'claude --help', 'git commit -m "claude -p x"']) {
    assert.equal(countHeadlessLaunches(command), 0, command);
  }
});

test('a headless launch counts once per command, not once per && / || / pipe fragment', () => {
  const launch = 'claude -p "x"';
  assert.equal(countHeadlessLaunches(launch), 1);
  assert.equal(countHeadlessLaunches(`${launch} && ${launch}`), 1);
  assert.equal(countHeadlessLaunches(`${launch} || ${launch}`), 1);
  assert.equal(countHeadlessLaunches(`cd repo && ${launch} && echo done`), 1);
  assert.equal(countHeadlessLaunches(`${launch} | tee out.txt`), 1);
  assert.equal(countHeadlessLaunches(`${launch} 2>&1 | ${launch}`), 1);
  // Real separate launches: `;`, a background `&` and a newline each start another command.
  assert.equal(countHeadlessLaunches(`${launch}; codex exec "y"`), 2);
  assert.equal(countHeadlessLaunches(`${launch} & claude -p "y" & wait`), 2);
  assert.equal(countHeadlessLaunches(`${launch}\ncodex exec "y"`), 2);
  assert.equal(countHeadlessLaunches(`${launch} && echo a; ${launch} && echo b`), 2);
  const oneChain = updateTask(emptyTask(), [bash(`${launch} && ${launch}`)]);
  assert.equal(oneChain.headlessLaunches, 1);
  assert.equal(nudgeFor(oneChain), null);
});

test('commands that only mention headless CLIs do not count as launches', () => {
  const task = updateTask(emptyTask(), [
    bash('grep -rn "claude -p" scripts'), bash('echo codex exec'), bash('claude --help'), bash('claude auth status'),
  ]);
  assert.equal(task.headlessLaunches, 0);
  assert.equal(nudgeFor(task), null);
});

test('the swarm nudge fires once per task and does not use up the research nudge', () => {
  let task = updateTask(emptyTask(), [workflow]);
  markNudged(task, nudgeFor(task));
  assert.equal(task.swarmNudged, true);
  assert.equal(task.nudged, false);
  assert.equal(nudgeFor(task), null);
  task = updateTask(task, [...reads(1, 12), edit(1)]);
  assert.equal(nudgeFor(task).signal, 'research');
});

test('hook sends the swarm nudge once with the PostToolBatch shape', async (t) => {
  const dir = await sandbox(t);
  const first = runHook({ tool_calls: [workflow] }, dir);
  assert.equal(first.status, 0);
  const out = JSON.parse(first.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, 'PostToolBatch');
  assert.equal(out.hookSpecificOutput.additionalContext, SWARM_NUDGE);
  assert.equal(runHook({ tool_calls: [workflow] }, dir).stdout, '');
});

test('a batch with a Workflow call and a research crossing sends the swarm line first, the research line next', () => {
  let task = updateTask(emptyTask(), [workflow, ...reads(1, 12), edit(1)]);
  const first = nudgeFor(task);
  assert.equal(first.signal, 'native_swarm');
  markNudged(task, first);
  const second = nudgeFor(task);
  assert.equal(second.signal, 'research');
  markNudged(task, second);
  assert.equal(nudgeFor(task), null);
});
