import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createClaudeAdapter, toolResultText } from './lib/transcript/claude.mjs';
import { createEventLog, readEventsFrom } from './lib/transcript/event-log.mjs';
import { redactSecrets } from './lib/swarm-transcript.mjs';
import { startTool, CAPS, diffFromHunks, diffFromPair, oneLine, sanitizeEvent } from './lib/transcript/events.mjs';

const FIXTURE = fileURLToPath(new URL('./test-fixtures/transcripts/claude/headless-stream.jsonl', import.meta.url));
const run = (lines) => {
  const events = [];
  const adapter = createClaudeAdapter((event) => events.push(event));
  for (const line of lines) adapter.feed(typeof line === 'string' ? line : JSON.stringify(line));
  adapter.end();
  return events;
};
const assistant = (uuid, message, extra = {}) => ({ type: 'assistant', uuid, timestamp: '2026-01-01T10:00:00.000Z', message: { id: 'msg_1', model: 'claude-sonnet-5-5', ...message }, ...extra });
const userResult = (id, content, extra = {}) => ({ type: 'user', timestamp: '2026-01-01T10:00:02.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...extra.block }] }, ...extra.event });

test('a real headless stream: tool runs, is denied, limits and final usage are reported', () => {
  const events = run(readFileSync(FIXTURE, 'utf8').split('\n').filter(Boolean));
  const tool = events.filter((e) => e.kind === 'tool');
  assert.equal(tool[0].status, 'running');
  assert.equal(tool.at(-1).status, 'error', 'the denied command is shown as failed');
  assert.equal(tool[0].id, tool.at(-1).id, 'the result updates the same tool id');
  const limits = events.find((e) => e.kind === 'limits');
  assert.deepEqual(limits.windows.map((w) => [w.id, w.usedPct]), [['five_hour', 35], ['seven_day', 40]]);
  assert.equal(limits.windows[0].resetsAt, 1797428400 * 1000);
  const usage = events.filter((e) => e.kind === 'usage').at(-1);
  assert.equal(usage.outputTokens, 481);
  assert.equal(usage.model, 'claude-sonnet-5-5');
  assert.equal(events.at(-1).kind, 'status');
});

test('each content block is shown once, text and thinking included', () => {
  const block = assistant('u1', { content: [{ type: 'text', text: 'Hello **there**' }] });
  const events = run([block, block, assistant('u2', { content: [{ type: 'thinking', thinking: '', signature: 'x' }] }, { thinkingDurationMs: 1200 }),
    assistant('u3', { content: [{ type: 'thinking', thinking: 'plan it' }] })]);
  assert.deepEqual(events.map((e) => e.kind), ['assistant', 'thinking', 'thinking']);
  assert.equal(events[1].hidden, true);
  assert.equal(events[1].durationMs, 1200);
  assert.equal(events[2].text, 'plan it');
});

test('an Edit result carries a diff from structuredPatch, falling back to the arguments', () => {
  const use = assistant('u1', { content: [{ type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: '/repo/a.js', old_string: 'a', new_string: 'b' } }] });
  const withPatch = run([use, userResult('t1', 'ok', { event: { tool_use_result: { filePath: '/repo/a.js', structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '+b'] }] } } })]);
  assert.equal(withPatch.at(-1).diffs[0].patch, '@@ -1,1 +1,1 @@\n-a\n+b');
  const noPatch = run([use, userResult('t1', 'ok')]);
  assert.equal(noPatch.at(-1).diffs[0].patch, '-a\n+b');
  assert.equal(noPatch.at(-1).family, 'edit');
});

test('tool results: errors, image placeholders and results for unknown tools', () => {
  const use = assistant('u1', { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/x' } }] });
  const failed = run([use, userResult('t1', [{ type: 'text', text: 'nope' }, { type: 'image', source: {} }], { block: { is_error: true } })]);
  assert.equal(failed.at(-1).status, 'error');
  assert.equal(failed.at(-1).output, 'nope\n[image not shown]');
  assert.equal(run([userResult('ghost', 'x')]).length, 0);
  assert.equal(toolResultText([{ type: 'tool_reference', tool_name: 'Grep' }]), '[tool: Grep]');
});

test('MCP tools are titled by server and tool', () => {
  const events = run([assistant('u1', { content: [{ type: 'tool_use', id: 't1', name: 'mcp__github__create_issue', input: { title: 'x' } }] })]);
  assert.equal(events[0].family, 'mcp');
  assert.equal(events[0].title, 'github · create_issue');
  assert.deepEqual(events[0].mcp, { server: 'github', tool: 'create_issue' });
});

test('injected reminders and meta prompts are hidden, a typed prompt is shown', () => {
  const events = run([
    { type: 'user', message: { content: '<system-reminder>x</system-reminder>' } },
    { type: 'user', isMeta: true, message: { content: 'meta' } },
    { type: 'user', message: { content: 'please fix it' } },
  ]);
  assert.deepEqual(events.map((e) => e.text), ['please fix it']);
});

test('a tool with no result when the run ends is closed as an error, never left spinning', () => {
  const events = run([assistant('u1', { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'sleep 9' } }] })]);
  assert.equal(events.at(-1).status, 'error');
  assert.match(events.at(-1).output, /No result was recorded/);
});

test('garbage and unknown lines are ignored; a utilisation above 1 is read as a percentage', () => {
  const events = run(['not json', '{"type":"attachment"}', '[]', { type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 42, resetsAt: 10 } } } }]);
  assert.equal(events.length, 1);
  assert.equal(events[0].windows[0].usedPct, 42);
});

test('sanitizeEvent masks secrets in nested fields and caps long output', () => {
  const event = sanitizeEvent({ kind: 'tool', id: 'a', output: `key sk-${'a'.repeat(30)} ${'x'.repeat(30000)}`, diffs: [{ path: 'p', patch: `+token=ghp_${'b'.repeat(30)}` }] });
  assert.doesNotMatch(JSON.stringify(event), /sk-a{30}|ghp_b{30}/);
  assert.ok(event.output.length < 25000);
  assert.equal(sanitizeEvent({ kind: 'bogus' }), null);
});

test('a hook-driven restart: feedback is hidden and the same model is not announced twice', () => {
  const init = { type: 'system', subtype: 'init', model: 'm1' };
  const events = run([init, { type: 'user', message: { content: 'Stop hook feedback: update the docs' } }, init, { type: 'system', subtype: 'init', model: 'm2' }]);
  assert.deepEqual(events.map((e) => e.text), ['Started on m1', 'Started on m2']);
});

test('sanitizeEvent masks a PEM private key block, also when its END marker is missing', () => {
  const body = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCFAKEFAKEFAKE';
  const tool = (output) => ({ kind: 'tool', id: 't', name: 'Bash', family: 'shell', title: 'x', input: 'cat k', status: 'ok', output });
  const whole = sanitizeEvent(tool(`a\n-----BEGIN RSA PRIVATE KEY-----\n${body}\n${body}\n-----END RSA PRIVATE KEY-----\nb`));
  assert.equal(whole.output, 'a\n[REDACTED]\nb');
  const cut = sanitizeEvent(tool(`a\n-----BEGIN PRIVATE KEY-----\n${body}`));
  assert.doesNotMatch(cut.output, /MIIEv|BEGIN/);
  assert.equal(cut.output, 'a\n[REDACTED]');
});

test('sanitizeEvent masks before it clips, so a secret at the cut leaves no prefix', () => {
  const key = `sk-${'A'.repeat(40)}`;
  const out = sanitizeEvent({ kind: 'tool', id: 't', name: 'Bash', family: 'shell', title: 'x', input: 'y', status: 'ok', output: `${'x'.repeat(CAPS.output - 20)} ${key}tail` });
  assert.doesNotMatch(out.output, /sk-A/);
  const text = sanitizeEvent({ kind: 'assistant', text: `${'x'.repeat(CAPS.text - 5)} ${key}` });
  assert.doesNotMatch(text.text, /sk-/);
  const patch = `${'+x\n'.repeat(Math.floor(CAPS.patch / 3) - 8)}+ ${key}`;
  const viaHunks = sanitizeEvent({ kind: 'tool', id: 't', name: 'Edit', family: 'edit', title: 'x', input: 'y', status: 'ok', diffs: [diffFromHunks('/a', [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: [patch] }]), diffFromPair('/b', '', `${'y'.repeat(CAPS.patch - 5)} ${key}`)] });
  for (const diff of viaHunks.diffs) assert.doesNotMatch(diff.patch, /sk-A/);
});

test('sanitizeEvent stays fast on a huge run of word characters, and still masks an unterminated PEM', () => {
  const started = Date.now();
  const out = sanitizeEvent({ kind: 'tool', id: 't', name: 'Bash', family: 'shell', title: 'x', input: 'y', status: 'ok', output: 'A'.repeat(5 * 1024 * 1024) });
  assert.ok(Date.now() - started < 3000, 'a 5 MB base64-looking line is sanitized within the time budget');
  assert.ok(out.output.length < CAPS.output + 100);
  for (const word of ['key', 'token_', 'a.auth-']) {
    const t0 = Date.now();
    sanitizeEvent({ kind: 'assistant', text: word.repeat(Math.ceil(5 * 1024 * 1024 / word.length)) });
    sanitizeEvent({ kind: 'tool', id: 't', name: 'Edit', family: 'edit', title: 'x', input: 'y', status: 'ok', diffs: Array.from({ length: 20 }, () => ({ path: '/a', patch: word.repeat(Math.ceil(CAPS.patch / word.length)) })) });
    assert.ok(Date.now() - t0 < 3000, `a long run of "${word}" is sanitized within the time budget`);
  }
  const pem = sanitizeEvent({ kind: 'tool', id: 't', name: 'Bash', family: 'shell', title: 'x', input: 'y', status: 'ok', output: `-----BEGIN PRIVATE KEY-----\n${'B'.repeat(CAPS.output * 2)}` });
  assert.equal(pem.output, '[REDACTED]');
});

test('one-line summaries mask before they cut, so a key near the cut leaves no prefix', () => {
  const line = `${'x'.repeat(184)} sk-${'A'.repeat(40)}`;
  assert.doesNotMatch(oneLine(line, 200), /sk-/);
  assert.doesNotMatch(oneLine(`a\n${line}`, 200), /sk-/);
});

test('a known secret longer than the default slack that straddles the cap leaves no visible part', () => {
  const secret = 'Zq9'.repeat(1000);
  const out = sanitizeEvent({ kind: 'tool', id: 't', name: 'Bash', family: 'shell', title: 'x', input: 'y', status: 'ok', output: `${'x'.repeat(CAPS.output - 99)} ${secret}` }, [secret]);
  assert.doesNotMatch(out.output, /Zq9/);
});

test('an env secret straddling a one-line cut is masked whole, not left as a prefix', () => {
  const secret = 'envSECRET99999999999999';
  const dir = mkdtempSync(join(tmpdir(), 'aw-clip-'));
  const file = join(dir, 'e.events.log');
  const log = createEventLog({ file, secrets: [secret] });
  try {
    for (const at of [170, 185, 195]) {
      const command = `${'x'.repeat(at)} ${secret} tail`;
      const adapter = createClaudeAdapter((event) => log.emit(event));
      adapter.feed(JSON.stringify(assistant(`u${at}`, { content: [{ type: 'tool_use', id: `t${at}`, name: 'Bash', input: { command } }] })));
      log.emit({ kind: 'note', text: `${oneLine(`${'y'.repeat(at - 20)} ${secret}`, 160)}` });
    }
  } finally {
    log.end();
  }
  const text = JSON.stringify(readEventsFrom(file).events);
  rmSync(dir, { recursive: true, force: true });
  assert.doesNotMatch(text, /envSEC|SECRET9/);
  assert.match(text, /REDACTED/);
});

test('a label with up to 128 characters before the key word still masks the value', () => {
  const x = (n) => 'x'.repeat(n);
  assert.equal(redactSecrets(`prefixtoken${x(80)}=secretvalue1`), `prefixtoken${x(80)}=[REDACTED]`);
  assert.equal(redactSecrets(`key${x(128)}=secretvalue1`), `key${x(128)}=[REDACTED]`);
  assert.equal(redactSecrets(`key${x(129)}=secretvalue1`), `key${x(129)}=secretvalue1`, 'past the bound the text is left alone');
});

test('redaction stays linear on 5 MB of repeated label words', () => {
  const timed = (fn) => { const started = performance.now(); fn(); return performance.now() - started; };
  for (const unit of ['key', 'token_', 'a.auth-', 'secret:']) {
    const text = unit.repeat(Math.ceil(5_000_000 / unit.length));
    // Measured at 0.2-0.8 s locally; 2 s leaves margin for a slow CI runner while still catching quadratic time.
    assert.ok(timed(() => redactSecrets(text)) < 2000, `redactSecrets ${unit}`);
    assert.ok(timed(() => sanitizeEvent({ kind: 'assistant', text })) < 2000, `sanitizeEvent ${unit}`);
  }
});

test('an unknown tool name straddling the title cut keeps no prefix of an env secret', () => {
  const secret = 'envSECRET99999999999999';
  const dir = mkdtempSync(join(tmpdir(), 'aw-title-'));
  const file = join(dir, 'e.events.log');
  const log = createEventLog({ file, secrets: [secret] });
  try { log.emit(startTool({ id: 't', name: `${'x'.repeat(110)} ${secret}`, input: {} })); } finally { log.end(); }
  const text = JSON.stringify(readEventsFrom(file).events);
  rmSync(dir, { recursive: true, force: true });
  assert.doesNotMatch(text, /envSEC|SECRET9/);
});
