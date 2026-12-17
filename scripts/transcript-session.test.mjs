import assert from 'node:assert/strict';
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createEventLog, readEventsFrom } from './lib/transcript/event-log.mjs';
import { copilotEventsPath, isSessionId, locateAgyTranscript, locateCodexRollout } from './lib/transcript/locate.mjs';
import { createTranscriptSession } from './lib/transcript/session.mjs';
import { createFileTail } from './lib/transcript/tail.mjs';

const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = mkdtempSync(join(realpathSync(tmpdir()), 'aw-session-')); dirs.push(d); return d; };
const FIX = (...parts) => new URL(`./test-fixtures/transcripts/${parts.join('/')}`, import.meta.url).pathname;

function run(harness, extra = {}) {
  const dir = tmp();
  const file = join(dir, 'w.events.log');
  const log = createEventLog({ file, secrets: ['hunter2hunter2'] });
  const session = createTranscriptSession({ harness, cwd: dir, prompt: 'Do the thing', log, home: join(dir, 'home'), ...extra });
  return { dir, file, session, events: () => readEventsFrom(file, 0).events };
}

test('the brief is the first event and a run that prints nothing still ends with a status', () => {
  const r = run('claude');
  r.session.finish({ exitCode: 0 });
  const kinds = r.events().map((e) => `${e.kind}${e.brief ? ':brief' : ''}${e.state ? `:${e.state}` : ''}`);
  assert.deepEqual(kinds, ['user:brief', 'status:running', 'status:done']);
  const failed = run('claude');
  failed.session.finish({ exitCode: 3 });
  assert.equal(failed.events().at(-1).state, 'failed');
});

test('claude: stream-json lines become events as they arrive, split mid-line, and the result line is the envelope', () => {
  const r = run('claude');
  const text = readFileSync(FIX('claude', 'headless-stream.jsonl'), 'utf8');
  for (let i = 0; i < text.length; i += 777) r.session.stdout(text.slice(i, i + 777));
  r.session.finish({ exitCode: 0 });
  const kinds = new Set(r.events().map((e) => e.kind));
  for (const k of ['tool', 'usage', 'limits', 'status']) assert.ok(kinds.has(k), k);
  assert.equal(JSON.parse(r.session.envelope()).type, 'result');
  assert.equal(r.session.limits().windows[0].usedPct, 35);
  assert.equal(r.events().filter((e) => e.kind === 'status' && e.state === 'done').length, 1);
});

test('plain output from an app with no adapter or a non-JSON line is kept as raw output, never dropped', () => {
  const r = run('other-app');
  r.session.stdout('hello\n{"x":1}\nworld');
  r.session.poll();
  r.session.finish({ exitCode: 0 });
  const raw = r.events().filter((e) => e.raw);
  assert.equal(raw.map((e) => e.text).join('\n'), 'hello\n{"x":1}\nworld');
});

test('secrets in the stream are masked before the log is written', () => {
  const r = run('claude');
  r.session.stdout(`${JSON.stringify({ type: 'assistant', message: { id: 'm', content: [{ type: 'text', text: 'the key is hunter2hunter2 and sk-ant-api03-abcdefghijklmnopqrstuvwx' }] } })}\n`);
  r.session.finish({ exitCode: 0 });
  assert.doesNotMatch(readFileSync(r.file, 'utf8'), /hunter2hunter2|sk-ant-api03/);
});

test('codex: the thread id on stdout finds the rollout file, which is tailed live', () => {
  const r = run('codex');
  const day = join(r.dir, 'home', '.codex', 'sessions', '2026', '01', '02');
  mkdirSync(day, { recursive: true });
  const id = '0199aaaa-bbbb-7ccc-8ddd-eeeeffff0001';
  const rollout = join(day, `rollout-2026-01-02T10-00-00-${id}.jsonl`);
  const lines = readFileSync(FIX('codex', 'rollout-main.jsonl'), 'utf8').split('\n').filter(Boolean);
  writeFileSync(rollout, `${lines.slice(0, 6).join('\n')}\n`);
  r.session.poll();
  const before = r.events().length;
  r.session.stdout(`${JSON.stringify({ type: 'thread.started', thread_id: id })}\n`);
  r.session.poll();
  assert.ok(r.events().length > before, 'the first poll after the id arrives reads the file');
  const mid = r.events().length;
  appendFileSync(rollout, `${lines.slice(6).join('\n')}\n`);
  r.session.poll();
  assert.ok(r.events().length > mid, 'lines appended later are picked up');
  r.session.finish({ exitCode: 0 });
  assert.equal(locateCodexRollout(join(r.dir, 'home'), id), rollout);
  assert.equal(locateCodexRollout(join(r.dir, 'home'), '../../etc'), null);
});

test('copilot: events.jsonl of the pre-assigned session id is tailed', () => {
  const sessionId = '00000000-0000-4000-8000-000000000001';
  const r = run('copilot', { sessionId });
  const dir = join(r.dir, 'home', '.copilot', 'session-state', sessionId);
  mkdirSync(dir, { recursive: true });
  r.session.poll();
  copyFileSync(FIX('copilot', 'events.jsonl'), join(dir, 'events.jsonl'));
  r.session.poll();
  r.session.finish({ exitCode: 0 });
  assert.ok(r.events().some((e) => e.kind === 'tool'));
  assert.equal(copilotEventsPath(join(r.dir, 'home'), sessionId), join(dir, 'events.jsonl'));
  assert.equal(copilotEventsPath(join(r.dir, 'home'), '../x'), null);
});

test('agy: the conversation id from the init event finds the brain transcript', () => {
  const id = 'c0ffee00-1111-4222-8333-444455556666';
  const r = run('agy');
  const logs = join(r.dir, 'home', '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs');
  mkdirSync(logs, { recursive: true });
  copyFileSync(FIX('agy', 'transcript_full.jsonl'), join(logs, 'transcript_full.jsonl'));
  r.session.stdout(`${JSON.stringify({ event: 'init', conversation_id: id })}\n`);
  r.session.stdout(`${JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'ok', usage: { input_tokens: 5, output_tokens: 2 } } })}\n`);
  r.session.finish({ exitCode: 0 });
  assert.ok(r.events().some((e) => e.kind === 'tool'));
  assert.equal(JSON.parse(r.session.envelope()).response, 'ok');
  assert.equal(locateAgyTranscript(join(r.dir, 'home'), id), join(logs, 'transcript_full.jsonl'));
});

test('a failing source is reported once as a note and never throws out of poll()', () => {
  const r = run('opencode');
  r.session.stdout(`${JSON.stringify({ sessionID: 'ses_0123456789abcdef' })}\n`);
  assert.doesNotThrow(() => { r.session.poll(); r.session.poll(); });
  r.session.finish({ exitCode: 0 });
  assert.ok(r.events().length >= 3);
});

test('file tail: partial lines wait, multibyte characters survive chunking, a rewritten file restarts', () => {
  const file = join(tmp(), 't.jsonl');
  const tail = createFileTail(file, { maxChunk: 5 });
  assert.deepEqual(tail.read(), [], 'a missing file is empty');
  writeFileSync(file, 'héllo wörld\nsecond');
  assert.deepEqual(tail.read(), ['héllo wörld']);
  appendFileSync(file, ' line\nthird\n');
  assert.deepEqual(tail.read(), ['second line', 'third']);
  writeFileSync(file, 'new\n');
  assert.deepEqual(tail.read(), ['new']);
  appendFileSync(file, 'unterminated');
  assert.deepEqual(tail.read(), []);
  assert.deepEqual(tail.flush(), ['unterminated']);
});

test('event log: offset reads return only complete new lines, skip damage, and stop at the size cap with a note', () => {
  const dir = tmp();
  const file = join(dir, 'e.events.log');
  const log = createEventLog({ file, maxBytes: 1500 });
  for (let i = 0; i < 40; i += 1) log.emit({ kind: 'note', text: `line ${i} ${'x'.repeat(40)}` });
  log.end();
  const all = readEventsFrom(file, 0);
  assert.ok(all.size <= 1500);
  assert.match(all.events.at(-1).text, /size limit/);
  const half = readEventsFrom(file, 0, 400);
  assert.ok(half.next > 0 && half.next < all.size);
  assert.equal(readEventsFrom(file, half.next).events.length + half.events.length, all.events.length);
  appendFileSync(file, '{"kind":"note","text":"cut');
  assert.equal(readEventsFrom(file, all.next).events.length, 0, 'a half-written line is not consumed');
  assert.equal(readEventsFrom(join(dir, 'nope'), 0).events.length, 0);
  assert.equal(isSessionId('abc'), false);
});

test('an MCP wrapper tool is titled by its server and tool, and an unknown tool by its own name', async () => {
  const { startTool } = await import('./lib/transcript/events.mjs');
  const mcp = startTool({ id: '1', name: 'CallMcpTool', input: { namespace: 'mnema', toolName: 'mnema_boot' } });
  assert.equal(mcp.title, 'mnema · mnema_boot');
  assert.equal(mcp.family, 'mcp');
  assert.equal(startTool({ id: '2', name: 'skill', input: { id: 'x' } }).title, 'skill');
});
