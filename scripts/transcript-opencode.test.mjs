import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createOpencodeSource } from './lib/transcript/opencode.mjs';

const T = 1767348000000;
const S = 'ses_demo';
const J = JSON.stringify;
let dir;
before(() => { dir = mkdtempSync(path.join(tmpdir(), 'oc-test-')); });
after(() => { rmSync(dir, { recursive: true, force: true }); });

// The real 2.5.x columns for the two tables the reader uses.
function makeDb(name) {
  const file = path.join(dir, name);
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE session_message (id text PRIMARY KEY, session_id text NOT NULL, type text NOT NULL, seq integer NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL);
    CREATE TABLE session_part (message_id text NOT NULL, session_id text NOT NULL, ordinal integer NOT NULL, type text NOT NULL, call_id text, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL, PRIMARY KEY (message_id, ordinal));`);
  const msg = (id, type, seq, t, data) => db.prepare('INSERT OR REPLACE INTO session_message VALUES (?,?,?,?,?,?,?)').run(id, S, type, seq, t, t, J(data));
  const part = (message, ordinal, type, callId, t, data) => db.prepare('INSERT OR REPLACE INTO session_part VALUES (?,?,?,?,?,?,?,?)').run(message, S, ordinal, type, callId, t, t, J(data));
  return { file, db, msg, part };
}

const tool = (id, name, state, time = { created: T, ran: T + 10, completed: T + 110 }) => ({ type: 'tool', id, name, state, time });
const assistant = (extra = {}) => ({ time: { created: T, completed: T + 500 }, model: { id: 'demo-model' }, content: [], cost: 0.5, tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 900, write: 0 } }, ...extra });

function collect(file) {
  const events = [];
  const source = createOpencodeSource({ dbPath: file, sessionId: S, emit: (e) => events.push(e) });
  return { events, source };
}

test('emits user, thinking, text, tools and usage in seq order with diffs and exit codes', () => {
  const { file, db, msg, part } = makeDb('full.db');
  msg('m1', 'user', 1, T, { time: { created: T }, text: 'fix it', files: [] });
  msg('m2', 'assistant', 2, T + 100, assistant());
  part('m2', 0, 'reasoning', null, T + 100, { type: 'reasoning', text: 'look first' });
  part('m2', 1, 'reasoning', null, T + 100, { type: 'reasoning', text: '' });
  part('m2', 2, 'text', null, T + 100, { type: 'text', text: 'checking' });
  part('m2', 3, 'tool', 'c1', T + 100, tool('c1', 'shell', { status: 'completed', input: { command: 'false' }, content: [{ type: 'text', text: 'boom' }], metadata: { exit: 3 } }));
  part('m2', 4, 'tool', 'c2', T + 100, tool('c2', 'edit', { status: 'completed', input: { path: 'p.js' }, content: [], metadata: { files: [{ file: 'p.js', patch: '@@ -1 +1 @@\n-a\n+b\n' }] } }));
  part('m2', 5, 'tool', 'c3', T + 100, tool('c3', 'glob', { status: 'error', input: { pattern: '*' }, error: { message: 'rg failed' } }));
  db.close();
  const { events, source } = collect(file);
  source.poll();
  assert.deepEqual(events.map((e) => `${e.kind}${e.id ? `:${e.id}:${e.status}` : ''}`), [
    'user', 'thinking', 'thinking', 'assistant', 'tool:c1:error', 'tool:c2:ok', 'tool:c3:error', 'usage',
  ]);
  assert.equal(events[1].text, 'look first');
  assert.equal(events[2].hidden, true);
  const [shell, edit, failed] = events.filter((e) => e.kind === 'tool');
  assert.equal(shell.exitCode, 3);
  assert.equal(shell.output, 'boom');
  assert.equal(shell.durationMs, 100);
  assert.deepEqual(edit.diffs, [{ path: 'p.js', patch: '@@ -1 +1 @@\n-a\n+b\n' }]);
  assert.equal(failed.output, 'rg failed');
  const usage = events.at(-1);
  assert.deepEqual([usage.inputTokens, usage.outputTokens, usage.cacheReadTokens, usage.reasoningTokens], [100, 20, 900, 5]);
  assert.equal(usage.cost, undefined);
  source.close();
});

test('poll is incremental: running tool is re-emitted finished with the same id, unchanged rows are not', () => {
  const { file, db, msg, part } = makeDb('inc.db');
  msg('m1', 'user', 1, T, { text: 'go' });
  msg('m2', 'assistant', 2, T + 10, { time: { created: T } , content: [] }); // still streaming: no tokens, not completed
  part('m2', 0, 'tool', 'c1', T + 20, tool('c1', 'shell', { status: 'running', input: { command: 'sleep 1' } }, { created: T }));
  const { events, source } = collect(file);
  source.poll();
  assert.deepEqual(events.map((e) => `${e.kind}:${e.status ?? ''}`), ['user:', 'tool:running']);
  source.poll();
  assert.equal(events.length, 2, 'nothing changed, nothing emitted');

  part('m2', 0, 'tool', 'c1', T + 900, tool('c1', 'shell', { status: 'completed', input: { command: 'sleep 1' }, content: [{ type: 'text', text: 'done' }], metadata: { exit: 0 } }));
  part('m2', 1, 'text', null, T + 900, { type: 'text', text: 'all done' });
  msg('m3', 'user', 3, T + 950, { text: 'thanks' });
  source.poll();
  assert.deepEqual(events.slice(2).map((e) => `${e.kind}${e.id ? `:${e.id}:${e.status}` : ''}`), ['tool:c1:ok', 'user']);
  // The trailing text part is still the streaming tail of an unfinished message: held back.
  part('m2', 2, 'text', null, T + 1000, { type: 'text', text: 'more' });
  source.poll();
  assert.equal(events.filter((e) => e.kind === 'assistant').map((e) => e.text).join('|'), 'all done');
  source.close();
  db.close();
});

test('a locked database does not throw and the next poll catches up', () => {
  const { file, db, msg } = makeDb('locked.db');
  db.exec('PRAGMA journal_mode = DELETE');
  msg('m1', 'user', 1, T, { text: 'hello' });
  db.exec('BEGIN EXCLUSIVE');
  const { events, source } = collect(file);
  assert.doesNotThrow(() => source.poll());
  assert.equal(events.length, 0);
  db.exec('COMMIT');
  source.poll();
  assert.deepEqual(events.map((e) => e.kind), ['user']);
  source.close();
  db.close();
});

test('a database without the expected tables gives one warning, then stops', () => {
  const file = path.join(dir, 'other.db');
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE message (id text)');
  db.close();
  const { events, source } = collect(file);
  source.poll();
  source.poll();
  assert.equal(events.length, 1);
  assert.deepEqual([events[0].kind, events[0].level], ['note', 'warn']);
  source.close();
});
