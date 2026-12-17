import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { RESULT_KEY, createCursorSource } from './lib/transcript/cursor.mjs';

let dir;
before(() => { dir = mkdtempSync(path.join(tmpdir(), 'cursor-test-')); });
after(() => { rmSync(dir, { recursive: true, force: true }); });

// Protobuf writer for just the shapes the spec describes.
const varint = (n) => { const b = []; let v = BigInt(n); while (v > 127n) { b.push(Number(v & 127n) | 128); v >>= 7n; } b.push(Number(v)); return Buffer.from(b); };
const tag = (f, w) => varint((f << 3) | w);
const pStr = (f, s) => { const b = Buffer.isBuffer(s) ? s : Buffer.from(s); return Buffer.concat([tag(f, 2), varint(b.length), b]); };
const pVar = (f, n) => Buffer.concat([tag(f, 0), varint(n)]);

// A synthetic store with the real layout: blobs(id, data), meta(key, value hex JSON).
function makeStore(name) {
  const file = path.join(dir, name);
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE blobs (id TEXT PRIMARY KEY, data BLOB); CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);');
  const put = (buf) => { const id = createHash('sha256').update(buf).digest('hex'); db.prepare('INSERT OR IGNORE INTO blobs VALUES (?,?)').run(id, buf); return id; };
  const json = (o) => put(Buffer.from(JSON.stringify(o)));
  const setRoot = (ids, { thinking, usage } = {}) => {
    const parts = ids.map((id) => pStr(1, Buffer.from(id, 'hex')));
    if (usage) parts.push(pStr(5, Buffer.concat([pVar(1, usage[0]), pVar(2, usage[1])])));
    if (thinking) {
      const step = put(pStr(3, pStr(1, thinking)));
      const turn = put(pStr(1, pStr(2, Buffer.from(step, 'hex'))));
      parts.push(pStr(8, Buffer.from(turn, 'hex')));
    }
    const root = put(Buffer.concat(parts));
    // The credential field is present in the meta JSON; the reader must ignore it.
    const meta = { agentId: 'chat', latestRootBlobId: root, blobEncryptionKey: 'not-a-real-key' };
    db.prepare('INSERT OR REPLACE INTO meta VALUES (?,?)').run('0', Buffer.from(JSON.stringify(meta)).toString('hex'));
  };
  return { file, db, json, put, setRoot };
}

const CALL = 'call-aaa-0\nfc_111_0';
const messages = (store) => ({
  sys: store.json({ role: 'system', content: 'You are a coding assistant.' }),
  ctx: store.json({ role: 'user', content: '<user_info>\nOS: x\n</user_info>' }),
  user: store.json({ role: 'user', content: [{ type: 'text', text: '<timestamp>now</timestamp>\n<user_query>\nlist scripts\n</user_query>' }] }),
  asst: store.json({ role: 'assistant', content: [
    { type: 'reasoning', text: '', signature: 'SIG' },
    { type: 'text', text: 'Listing.' },
    { type: 'tool-call', toolCallId: CALL, toolName: 'Shell', args: { command: 'ls scripts' } },
    { type: 'tool-call', toolCallId: 'call-bbb-1', toolName: 'StrReplace', args: { path: 'a.txt', old_string: 'a', new_string: 'b' } }] }),
  tool: store.json({ role: 'tool', content: [{ type: 'tool-result', toolCallId: CALL, toolName: 'Shell', result: 'Exit code: 0\n\nok' }],
    providerOptions: { cursor: { [RESULT_KEY]: { output: { success: { stdout: 'ok', localExecutionTimeMs: 301 } }, isError: false } } } }),
  tool2: store.json({ role: 'tool', content: [{ type: 'tool-result', toolCallId: 'call-bbb-1', toolName: 'StrReplace', result: 'Edited' }],
    providerOptions: { cursor: { [RESULT_KEY]: { output: { success: { path: 'a.txt', diffString: '@@\n-a\n+b' } }, isError: false } } } }),
  final: store.json({ role: 'assistant', content: [{ type: 'text', text: 'Done.' }] }),
});

function collect(file) {
  const events = [];
  return { events, source: createCursorSource({ storeDb: file, emit: (e) => events.push(e) }) };
}

test('follows the root blob in order, skips context, pairs tools by id, shows thinking from the turn node', () => {
  const store = makeStore('full.db');
  const m = messages(store);
  store.setRoot([m.sys, m.ctx, m.user, m.asst, m.tool, m.tool2, m.final], { thinking: 'plan the listing', usage: [15629, 256000] });
  store.db.close();
  const { events, source } = collect(store.file);
  source.poll();
  assert.deepEqual(events.map((e) => `${e.kind}${e.id ? `:${e.status}` : ''}`), [
    'user', 'thinking', 'assistant', 'tool:running', 'tool:running', 'tool:ok', 'tool:ok', 'assistant', 'usage',
  ]);
  assert.equal(events[0].text, 'list scripts');
  assert.equal(events[1].text, 'plan the listing');
  const shell = events.filter((e) => e.id === CALL);
  assert.equal(shell[1].exitCode, 0);
  assert.equal(shell[1].durationMs, 301);
  assert.equal(shell[0].input, 'ls scripts');
  assert.deepEqual(events.find((e) => e.id === 'call-bbb-1' && e.status === 'ok').diffs, [{ path: 'a.txt', patch: '@@\n-a\n+b' }]);
  assert.deepEqual([events.at(-1).contextTokens, events.at(-1).contextWindow], [15629, 256000]);
  assert.equal(JSON.stringify(events).includes('not-a-real-key'), false);
  source.close();
});

test('thinking is hidden when no turn node text exists', () => {
  const store = makeStore('hidden.db');
  const m = messages(store);
  store.setRoot([m.user, m.asst]);
  store.db.close();
  const { events, source } = collect(store.file);
  source.poll();
  assert.equal(events.find((e) => e.kind === 'thinking').hidden, true);
  source.close();
});

test('later polls emit only new messages and finish a running tool', () => {
  const store = makeStore('inc.db');
  const m = messages(store);
  store.setRoot([m.sys, m.user, m.asst]);
  const { events, source } = collect(store.file);
  source.poll();
  const first = events.length;
  source.poll();
  assert.equal(events.length, first);
  store.setRoot([m.sys, m.user, m.asst, m.tool, m.final]);
  source.poll();
  assert.deepEqual(events.slice(first).map((e) => `${e.kind}:${e.status ?? ''}`), ['tool:ok', 'assistant:']);
  source.close();
  store.db.close();
});

test('unknown blob shapes are skipped and a busy or foreign database degrades quietly', () => {
  const store = makeStore('odd.db');
  const m = messages(store);
  const junk = store.put(Buffer.from('{broken json'));
  const protoBlob = store.put(pStr(1, 'x'));
  const weird = store.json({ role: 'robot', content: 42 });
  store.setRoot([junk, protoBlob, weird, Buffer.from('00'.repeat(32), 'hex').toString('hex'), m.user]);
  store.db.close();
  const { events, source } = collect(store.file);
  assert.doesNotThrow(() => source.poll());
  assert.deepEqual(events.map((e) => e.kind), ['user']);
  source.close();

  const foreign = path.join(dir, 'foreign.db');
  const db = new DatabaseSync(foreign);
  db.exec('CREATE TABLE other (x)');
  db.close();
  const second = collect(foreign);
  second.source.poll();
  second.source.poll();
  assert.deepEqual(second.events.map((e) => [e.kind, e.level]), [['note', 'warn']]);

  const locked = makeStore('locked.db');
  locked.setRoot([messages(locked).user]);
  locked.db.exec('PRAGMA journal_mode = DELETE');
  locked.db.exec('BEGIN EXCLUSIVE');
  const third = collect(locked.file);
  assert.doesNotThrow(() => third.source.poll());
  assert.equal(third.events.length, 0);
  locked.db.exec('COMMIT');
  third.source.poll();
  assert.deepEqual(third.events.map((e) => e.kind), ['user']);
  third.source.close();
  locked.db.close();
});
