import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createAgyAdapter } from './lib/transcript/agy.mjs';

const lines = readFileSync(new URL('./test-fixtures/transcripts/agy/transcript_full.jsonl', import.meta.url), 'utf8').split('\n');

function run(input) {
  const events = [];
  const adapter = createAgyAdapter((event) => events.push(event));
  for (const line of input) adapter.feed(line);
  adapter.end();
  return events;
}

test('fixture renders in order; checkpoints are ignored', () => {
  const events = run(lines);
  assert.deepEqual(events.map((e) => `${e.kind}${e.id ? `:${e.id}:${e.status}` : ''}`), [
    'user', 'note', 'thinking', 'assistant', 'tool:agy-3:running', 'tool:agy-4:running', 'usage',
    'tool:agy-3:ok', 'tool:agy-4:error', 'error', 'thinking', 'assistant', 'usage',
  ]);
  assert.equal(events[0].text, 'Edit a.txt so it says epsilon');
});

test('tool calls pair with results by step order and parse JSON-encoded args', () => {
  const events = run(lines);
  const [read, shell] = events.filter((e) => e.kind === 'tool' && e.status === 'running');
  assert.equal(read.input, '/tmp/demo/a.txt');
  assert.equal(shell.family, 'shell');
  assert.equal(shell.input, 'cat /tmp/demo/a.txt');
  const ok = events.find((e) => e.id === 'agy-3' && e.status === 'ok');
  assert.equal(ok.output, 'alpha\n');
  assert.equal(events.find((e) => e.id === 'agy-4' && e.status === 'error').output, 'command failed: no such file');
});

test('usage is a running total with cache reads kept separate from input', () => {
  const usage = run(lines).filter((e) => e.kind === 'usage');
  assert.equal(usage[0].inputTokens, 18823);
  assert.equal(usage[0].cacheReadTokens, 17000);
  assert.deepEqual([usage[1].inputTokens, usage[1].outputTokens, usage[1].cacheReadTokens], [18823 + 2100, 111, 36000]);
});

test('thinking is shown when present and hidden when the app withholds it', () => {
  const thoughts = run(lines).filter((e) => e.kind === 'thinking');
  assert.equal(thoughts[0].text, 'I need to read the file first.');
  assert.equal(thoughts[1].hidden, true);
  assert.equal(thoughts[1].text, undefined);
});

test('feeding a line twice does not duplicate events; malformed lines are ignored', () => {
  const once = run(lines);
  const twice = run([...lines, ...lines, '{not json', '', '[1]', '{"type":"GENERIC"}']);
  assert.equal(twice.length, once.length);
});

test('malformed tool args are kept as text and secrets are passed through untouched', () => {
  const events = run([JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: { CommandLine: 'echo sk-demo-not-real' } }] })]);
  assert.equal(events[0].input, 'echo sk-demo-not-real');
});
