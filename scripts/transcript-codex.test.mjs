import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createCodexAdapter } from './lib/transcript/codex.mjs';

const fixture = (name) => readFileSync(new URL(`./test-fixtures/transcripts/codex/${name}`, import.meta.url), 'utf8').split('\n');

function run(lines, { end = true } = {}) {
  const events = [];
  const adapter = createCodexAdapter((event) => events.push(event));
  for (const line of lines) adapter.feed(line);
  if (end) adapter.end();
  return events;
}
const line = (type, payload) => JSON.stringify({ timestamp: '2026-01-01T10:00:00.000Z', type, payload });
const item = (body) => line('event_msg', { type: 'item_completed', item: body });

test('main rollout renders one event per piece of content, in order', () => {
  const events = run(fixture('rollout-main.jsonl'));
  assert.deepEqual(events.map((e) => `${e.kind}${e.id ? `:${e.id}:${e.status}` : ''}`), [
    'status', 'user', 'thinking', 'assistant', 'tool:call_AAA:running', 'usage', 'limits', 'tool:call_AAA:ok',
    'tool:call_BBB:ok', 'tool:exec-0001:ok', 'tool:exec-0002:ok', 'tool:web:1:ok', 'assistant', 'usage', 'limits', 'status',
  ]);
  assert.equal(events[0].state, 'running');
  assert.equal(events.at(-1).state, 'done');
});

test('user, assistant and reasoning items', () => {
  const events = run(fixture('rollout-main.jsonl'));
  assert.equal(events[1].text, 'Fix the port constant in server.mjs');
  assert.deepEqual(events[2], { kind: 'thinking', ts: events[2].ts, hidden: true });
  assert.equal(events[3].phase, 'commentary');
  assert.equal(events.find((e) => e.kind === 'assistant' && e.text.startsWith('Done')).phase, 'final');
  const [thought] = run([item({ type: 'Reasoning', id: 'r', summary_text: ['**Plan**', 'steps'] })]);
  assert.equal(thought.text, '**Plan**\nsteps');
  assert.equal(thought.hidden, undefined);
});

test('exec_command pairs start and output by call id and parses exit code and text', () => {
  const events = run(fixture('rollout-main.jsonl'));
  const [started, finished] = events.filter((e) => e.id === 'call_AAA');
  assert.equal(started.status, 'running');
  assert.equal(started.input, 'sed -n 1,40p server.mjs');
  assert.equal(finished.status, 'ok');
  assert.equal(finished.exitCode, 0);
  assert.equal(finished.output, 'export const PORT = process.env.PORT;\n');
  const failed = run([
    line('response_item', { type: 'function_call', name: 'exec_command', call_id: 'c1', arguments: '{"cmd":"false"}' }),
    line('response_item', { type: 'function_call_output', call_id: 'c1', output: 'Wall time: 0.1 seconds\nProcess exited with code 2\nOutput:\nboom\n' }),
  ]);
  assert.deepEqual(failed.map((e) => [e.status, e.exitCode, e.output]), [['running'], ['error', 2, 'boom\n']].map((r, i) => (i ? r : ['running', undefined, undefined])));
});

test('apply_patch is shown once from the FileChange item and not again from the raw call', () => {
  const events = run(fixture('rollout-main.jsonl'));
  const patches = events.filter((e) => e.id === 'call_BBB');
  assert.equal(patches.length, 1);
  assert.deepEqual(patches[0].diffs, [{ path: '/work/demo/server.mjs', patch: '@@ -1 +1 @@\n-export const PORT = process.env.PORT;\n+export const PORT = 4917;\n' }]);
});

test('apply_patch without a FileChange item falls back to the raw call and its output', () => {
  const events = run([
    line('response_item', { type: 'custom_tool_call', name: 'apply_patch', call_id: 'p1', input: '*** Begin Patch\n*** Add File: /w/a.txt\n+hello\n*** End Patch\n' }),
    line('response_item', { type: 'custom_tool_call_output', call_id: 'p1', output: '{"output":"Success. Updated.","metadata":{"exit_code":0}}' }),
  ]);
  assert.equal(events.length, 1);
  assert.equal(events[0].status, 'ok');
  assert.equal(events[0].output, 'Success. Updated.');
  assert.deepEqual(events[0].diffs, [{ path: '/w/a.txt', patch: '+hello' }]);
});

test('command, MCP, web search and plan items', () => {
  const events = run(fixture('rollout-main.jsonl'));
  assert.equal(events.find((e) => e.id === 'exec-0001').input, 'node --test');
  assert.equal(events.find((e) => e.id === 'exec-0001').durationMs, 1250);
  const mcp = events.find((e) => e.id === 'exec-0002');
  assert.deepEqual(mcp.mcp, { server: 'demo_mcp', tool: 'demo_lookup' });
  assert.equal(mcp.output, 'Port is 4917');
  // The same search written as a response_item and as an item is drawn once.
  const dup = run([
    line('response_item', { type: 'web_search_call', action: { type: 'search', query: 'q1' } }),
    item({ type: 'WebSearch', id: 'w1', query: 'q1' }),
  ]);
  assert.equal(dup.length, 1);
  const [plan] = run([item({ type: 'Plan', id: 'pl', text: '1. do it' })]);
  assert.equal(plan.family, 'plan');
  assert.equal(plan.output, '1. do it');
});

test('usage subtracts cached input, keeps the largest total and reports context', () => {
  const usage = run(fixture('rollout-main.jsonl')).filter((e) => e.kind === 'usage');
  assert.equal(usage.length, 2);
  assert.deepEqual({ ...usage[1], ts: undefined }, {
    kind: 'usage', ts: undefined, inputTokens: 10000, outputTokens: 900, cacheReadTokens: 20000, reasoningTokens: 300, cacheWriteTokens: 0,
    model: 'demo-model', contextTokens: 18000, contextWindow: 475000,
  });
  const lines = fixture('rollout-main.jsonl');
  const counts = lines.filter((l) => l.includes('"token_count"'));
  // A repeated or older token_count line adds nothing.
  const again = run([counts[0], counts[1], counts[1], counts[0]]).filter((e) => e.kind === 'usage');
  assert.equal(again.length, 2);
  assert.equal(run([line('event_msg', { type: 'token_count', info: null, rate_limits: null })]).length, 0);
});

test('limits map windows, labels and reset times', () => {
  const [first] = run(fixture('rollout-main.jsonl')).filter((e) => e.kind === 'limits');
  assert.deepEqual({ ...first, ts: undefined }, {
    kind: 'limits', ts: undefined, plan: 'plus', source: 'codex rollout',
    windows: [
      { id: 'primary', label: '5-hour window', usedPct: 3, resetsAt: 1767265000000 },
      { id: 'secondary', label: 'Weekly window', usedPct: 41, resetsAt: 1767800000000 },
    ],
  });
  const odd = run([line('event_msg', { type: 'token_count', info: null, rate_limits: { limit_id: 'codex', primary: { used_percent: 9, window_minutes: 43800, resets_at: 5 }, secondary: { used_percent: 1, window_minutes: 10081, resets_at: 6 } } })]);
  assert.deepEqual(odd[0].windows.map((w) => w.label), ['730-hour window', 'Weekly window']);
  // A model-specific bucket must not replace the main windows.
  assert.equal(run([line('event_msg', { type: 'token_count', info: null, rate_limits: { limit_id: 'codex_other', primary: { used_percent: 9, window_minutes: 300, resets_at: 5 } } })]).length, 0);
});

test('usage limit and abort', () => {
  const events = run(fixture('rollout-usage-limit-and-abort.jsonl'));
  assert.deepEqual(events.map((e) => (e.kind === 'status' ? `status:${e.state}` : `${e.kind}${e.level ? `:${e.level}` : ''}`)), [
    'status:running', 'note:warn', 'error', 'status:limit', 'status:running', 'note:warn',
  ]);
  assert.match(events[2].text, /usage limit/);
});

test('injected context and developer messages are not shown', () => {
  const events = run([
    item({ type: 'UserMessage', id: 'u', content: [{ type: 'text', text: '<environment_context>cwd</environment_context>' }] }),
    item({ type: 'UserMessage', id: 'u2', content: [{ type: 'text', text: '<user_instructions>x</user_instructions>' }] }),
    line('response_item', { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'permissions' }] }),
    line('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'typed' }] }),
    line('world_state', { anything: true }),
    line('token_usage_record', { usage: { input_tokens: 1 } }),
    line('response_item', { type: 'reasoning', encrypted_content: 'gAAAA' }),
  ]);
  assert.deepEqual(events, []);
});

test('garbage, partial and unknown lines are ignored without throwing', () => {
  const adapter = createCodexAdapter(() => assert.fail('nothing should be emitted'));
  for (const bad of ['', 'not json', '{"type":"event_msg","payload":{"type":"item_comp', '[]', 'null', '{"type":"mystery","payload":{}}', '{"type":"event_msg"}']) {
    assert.doesNotThrow(() => adapter.feed(bad));
  }
  assert.doesNotThrow(() => adapter.end());
});

test('a call still running at end() is closed as an error', () => {
  const events = run([
    line('response_item', { type: 'function_call', name: 'exec_command', call_id: 'c9', arguments: '{"cmd":"sleep 99"}' }),
    line('response_item', { type: 'custom_tool_call', name: 'apply_patch', call_id: 'p9', input: '*** Begin Patch\n*** Update File: /w/x\n@@\n-a\n+b\n*** End Patch' }),
  ]);
  assert.deepEqual(events.map((e) => [e.id, e.status]), [['c9', 'running'], ['c9', 'error'], ['p9', 'error']]);
  assert.match(events[1].output, /No result was recorded/);
});
