import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createCopilotAdapter } from './lib/transcript/copilot.mjs';

const fixture = () => readFileSync(new URL('./test-fixtures/transcripts/copilot/events.jsonl', import.meta.url), 'utf8').split('\n');

function run(lines, { end = true } = {}) {
  const events = [];
  const adapter = createCopilotAdapter((event) => events.push(event));
  for (const line of lines) adapter.feed(line);
  if (end) adapter.end();
  return events;
}
let n = 0;
const ev = (type, data, extra = {}) => JSON.stringify({ type, data, id: `e${++n}`, timestamp: `2026-01-02T10:00:0${n % 10}.000Z`, ...extra });
const start = (id, name = 'bash', args = { command: 'ls' }, extra = {}) => ev('tool.execution_start', { toolCallId: id, toolName: name, arguments: args, ...extra });

test('fixture session renders in order with paired tools', () => {
  const events = run(fixture());
  assert.deepEqual(events.map((e) => `${e.kind}${e.id ? `:${e.id}:${e.status}` : ''}`), [
    'user', 'thinking', 'tool:call_AAA:running', 'tool:call_BBB:running', 'tool:call_BBB:ok', 'tool:call_AAA:ok', 'usage', 'assistant', 'status',
  ]);
  assert.equal(events[0].text, 'fix the parser');
  assert.equal(events[1].text, 'Thinking about the parser');
  assert.equal(events.at(-1).state, 'done');
});

test('out-of-order completes finish the right tool', () => {
  const events = run(fixture());
  const bash = events.find((e) => e.id === 'call_AAA' && e.status === 'ok');
  assert.equal(bash.exitCode, 0);
  assert.equal(bash.output, ' M p.js'); // the shellId trailer is dropped
  assert.equal(bash.title, 'Running command');
  assert.equal(bash.input, 'git status --short');
  const edit = events.find((e) => e.id === 'call_BBB' && e.status === 'ok');
  assert.equal(edit.output, 'File /tmp/demo-proj/p.js updated');
  assert.equal(edit.diffs.length, 1);
  assert.equal(edit.diffs[0].path, '/tmp/demo-proj/p.js');
  assert.match(edit.diffs[0].patch, /^diff --git[\s\S]*@@ -1 \+1 @@\n-a\n\+b$/);
});

test('usage subtracts cached input and adds premium requests and nano AIU, deduped by usageId', () => {
  const lines = fixture();
  const usageLine = lines.find((l) => l.includes('session.usage_record'));
  const usage = run([usageLine, usageLine]).filter((e) => e.kind === 'usage');
  assert.equal(usage.length, 1);
  assert.deepEqual({ ...usage[0], ts: undefined }, {
    kind: 'usage', ts: undefined, inputTokens: 2000, outputTokens: 42, cacheReadTokens: 20000, cacheWriteTokens: 0, reasoningTokens: 10,
    premiumRequests: 1, nanoAiu: 42100000, model: 'demo-model',
  });
  // A second distinct record raises the running totals.
  const second = usageLine.replace('"usageId":"u-1"', '"usageId":"u-2"');
  const both = run([usageLine, second]).filter((e) => e.kind === 'usage');
  assert.equal(both.length, 2);
  assert.equal(both[1].premiumRequests, 2);
  assert.equal(both[1].outputTokens, 84);
});

test('no limits are ever emitted', () => {
  assert.equal(run(fixture()).some((e) => e.kind === 'limits'), false);
});

test('failed tool carries the error message and exit codes are kept', () => {
  const events = run([
    start('c1'),
    ev('tool.execution_complete', { toolCallId: 'c1', success: false, error: { message: 'permission denied', code: 'E' } }),
    start('c2'),
    ev('tool.execution_complete', { toolCallId: 'c2', success: true, shellExecution: { exitCode: 3 }, result: { content: 'bad\n<shellId: 2 completed with exit code 3>' } }),
  ]);
  const done = events.filter((e) => e.status !== 'running');
  assert.deepEqual(done.map((e) => [e.id, e.status, e.output, e.exitCode]), [['c1', 'error', 'permission denied', undefined], ['c2', 'ok', 'bad', 3]]);
});

test('MCP tools use the server and tool names', () => {
  const [tool] = run([start('m1', 'srv-lookup', { q: 'x' }, { mcpServerName: 'srv', mcpToolName: 'lookup', toolTitle: 'Calling lookup' })], { end: false });
  assert.equal(tool.family, 'mcp');
  assert.deepEqual(tool.mcp, { server: 'srv', tool: 'lookup' });
  assert.equal(tool.title, 'srv · lookup');
});

test('edit without diff text falls back to the edit arguments', () => {
  const events = run([
    start('e1', 'edit', { path: '/w/a.js', old_str: 'x', new_str: 'y' }),
    ev('tool.execution_complete', { toolCallId: 'e1', success: true, result: { content: 'ok' } }),
  ]);
  assert.deepEqual(events[1].diffs, [{ path: '/w/a.js', patch: '-x\n+y' }]);
});

test('assistant text carries its phase; empty text is not shown; chunks are joined', () => {
  const events = run([
    ev('assistant.message', { messageId: 'a', content: '', toolRequests: [] }),
    ev('assistant.message', { messageId: 'b', content: 'working', phase: 'commentary' }),
    ev('assistant.message', { messageId: 'c', content: 'Hel', chunkIndex: 0, chunkCount: 2, phase: 'final_answer' }),
    ev('assistant.message', { messageId: 'c', content: 'lo', chunkIndex: 1, chunkCount: 2, phase: 'final_answer' }),
  ]);
  assert.deepEqual(events.map((e) => [e.text, e.phase]), [['working', 'commentary'], ['Hello', 'final']]);
});

test('an incomplete chunked message is flushed at end()', () => {
  const events = run([ev('assistant.message', { messageId: 'c', content: 'Hel', chunkIndex: 0, chunkCount: 2 })]);
  assert.deepEqual(events.map((e) => e.text), ['Hel']);
});

test('errors, compaction, subagents and shutdown', () => {
  const events = run([
    ev('session.error', { errorType: 'rate_limit', message: 'slow down' }),
    ev('session.compaction_start', {}),
    ev('session.compaction_complete', { tokensRemoved: 500 }),
    ev('subagent.started', { toolCallId: 't1', agentDisplayName: 'Explorer' }, { agentId: 'ag1' }),
    ev('subagent.completed', { toolCallId: 't1', agentDisplayName: 'Explorer' }, { agentId: 'ag1' }),
    ev('subagent.failed', { toolCallId: 't2', agentDisplayName: 'Builder', error: 'crashed' }),
    ev('session.shutdown', { shutdownType: 'routine' }),
  ]);
  assert.deepEqual(events.map((e) => [e.kind, e.level, e.text ?? e.state]), [
    ['error', undefined, 'slow down'], ['note', undefined, 'Compacting the conversation'], ['note', undefined, 'Conversation compacted (500 tokens removed)'],
    ['note', undefined, 'Subagent Explorer started'], ['note', undefined, 'Subagent Explorer finished'], ['note', 'warn', 'Subagent Builder failed: crashed'], ['status', undefined, 'done'],
  ]);
});

test('subagent tools point at the task call that spawned them', () => {
  const events = run([
    ev('subagent.started', { toolCallId: 'task1', agentDisplayName: 'Explorer' }, { agentId: 'ag1' }),
    start('s1', 'bash', { command: 'ls' }, {}).replace('{"type"', '{"agentId":"ag1","type"'),
  ], { end: false });
  assert.equal(events.find((e) => e.id === 's1').parent, 'task1');
});

test('internal events and injected content are skipped', () => {
  const events = run([
    ev('hook.start', { hookType: 'preToolUse' }), ev('hook.end', {}), ev('system.message', { content: 'prompt' }), ev('instruction.update', {}),
    ev('session.tool_baseline', {}), ev('assistant.turn_start', {}), ev('assistant.turn_end', {}), ev('session.usage_checkpoint', { totalNanoAiu: 1 }),
    ev('assistant.message', { messageId: 'o', content: '', reasoningOpaque: 'ENC', toolRequests: [] }),
  ]);
  assert.deepEqual(events, []);
});

test('garbage, partial and unknown lines are ignored without throwing', () => {
  const adapter = createCopilotAdapter(() => assert.fail('nothing should be emitted'));
  for (const bad of ['', 'nope', '{"type":"user.message","data":{"con', '[]', 'null', '{"type":"mystery","data":{}}', '{"type":"tool.execution_complete"}', '{"type":"session.usage_record"}']) {
    assert.doesNotThrow(() => adapter.feed(bad));
  }
  assert.doesNotThrow(() => adapter.end());
});

test('a tool still running at end() is closed as an error', () => {
  const events = run([start('r1')]);
  assert.deepEqual(events.map((e) => [e.id, e.status]), [['r1', 'running'], ['r1', 'error']]);
  assert.match(events[1].output, /No result was recorded/);
});
