// `aw-memory attempt` and the attempts card the session-start hook injects:
// ideas tested in a line of work, with verdicts, kept outside the
// conversation so context compaction cannot drop what was ruled out.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromRepoRoot } from './lib/paths.mjs';
import {
  ATTEMPT_CARD_CHARS,
  buildAttemptsCard,
  checkAttemptInput,
  ideaKey,
  listAttempts,
  selectAttempts,
} from './lib/memory/attempts.mjs';

const cliPath = fromRepoRoot('scripts', 'aw-memory.mjs');

function run(args, { input } = {}) {
  return new Promise((resolve) => {
    const env = { ...process.env, AW_MEMORY_SCHEDULE: 'off', AW_MEMORY_DISCOVERY: 'off' };
    delete env.CLAUDE_PROJECT_DIR;
    delete env.AW_MEMORY_BIN;
    const child = spawn(process.execPath, [cliPath, ...args], { env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(input ?? '');
  });
}

async function project() {
  const root = await mkdtemp(join(tmpdir(), 'aw-memory-attempts-'));
  assert.equal((await run(['init', '--root', root])).code, 0);
  return root;
}

async function ledger(root) {
  const text = await readFile(join(root, '.aw', 'memory', 'events.jsonl'), 'utf8');
  return text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

async function inboxCount(root) {
  try {
    return (await readFile(join(root, '.aw', 'memory', 'inbox.jsonl'), 'utf8')).split('\n').filter(Boolean).length;
  } catch (error) {
    if (error.code === 'ENOENT') return 0;
    throw error;
  }
}

function attempt(root, idea, thread, verdict, extra = []) {
  return run(['attempt', idea, '--thread', thread, '--verdict', verdict, ...extra, '--root', root, '--json']);
}

function sessionContext(stdout) {
  return JSON.parse(stdout).hookSpecificOutput.additionalContext;
}

test('attempt records an accepted experiment record that validates and never enters the inbox', async () => {
  const root = await project();
  const written = await attempt(root, 'Jito bundle send path', 'speed', 'disproved', ['--result', 'p50 412 ms vs control 398 ms, n=200', '--ref', '~/send-path-timing/11-20']);
  assert.equal(written.code, 0, written.stderr);
  const body = JSON.parse(written.stdout);
  assert.equal(body.changed, true);
  assert.equal(body.attempt.thread, 'speed');
  assert.equal(body.attempt.verdict, 'disproved');
  assert.equal(body.attempt.text, 'DISPROVED: Jito bundle send path — p50 412 ms vs control 398 ms, n=200 [ref: ~/send-path-timing/11-20]');

  const [record] = await ledger(root);
  assert.equal(record.type, 'experiment');
  assert.equal(record.status, 'accepted');
  assert.equal(record.subject, 'attempt speed: Jito bundle send path');
  assert.deepEqual(record.tags, ['attempt', 'disproved']);
  assert.equal(record.review.reviewed_by, 'auto');
  // Only the CLI call is evidence: an external results folder cannot make freshness retire it.
  assert.deepEqual(record.evidence.map((entry) => entry.kind), ['conversation']);
  assert.equal(await inboxCount(root), 0);
  assert.equal((await run(['validate', '--root', root])).code, 0);

  // Attempts are ordinary memory too: search finds them.
  assert.match((await run(['search', 'Jito bundle', '--root', root])).stdout, /DISPROVED: Jito bundle send path/);
});

test('re-recording an idea supersedes it; spelling variants are the same idea; threads are separate', async () => {
  const root = await project();
  const first = JSON.parse((await attempt(root, 'Nozomi relay', 'speed', 'running')).stdout);
  const second = JSON.parse((await attempt(root, '  nozomi   RELAY. ', 'speed', 'confirmed', ['--result', '-30 ms p50'])).stdout);
  assert.equal(second.superseded, first.attempt.id);
  const again = JSON.parse((await attempt(root, 'nozomi relay.', 'speed', 'confirmed', ['--result', '-30 ms p50'])).stdout);
  assert.equal(again.changed, false);
  assert.equal(again.attempt.id, second.attempt.id);
  const other = JSON.parse((await attempt(root, 'Nozomi relay', 'cost', 'disproved')).stdout);
  assert.equal(other.superseded, null);

  const listed = await listAttempts(root);
  assert.equal(listed.ok, true);
  assert.deepEqual(listed.attempts.map((item) => [item.thread, item.verdict]).sort(), [['cost', 'disproved'], ['speed', 'confirmed']]);
  const records = await ledger(root);
  assert.equal(records.find((record) => record.id === first.attempt.id).status, 'superseded');
  assert.equal((await run(['validate', '--root', root])).code, 0);
});

test('bad input is refused and writes nothing', async () => {
  const root = await project();
  for (const args of [
    ['attempt', 'x', '--verdict', 'running'],
    ['attempt', 'x', '--thread', 'Speed Work', '--verdict', 'running'],
    ['attempt', 'x', '--thread', 'speed', '--verdict', 'maybe'],
    ['attempt', 'x', '--thread', 'speed'],
    ['attempt', 'x', '--thread', 'speed', '--verdict', 'running', '--result', 'r'.repeat(501)],
  ]) {
    const result = await run([...args, '--root', root]);
    assert.notEqual(result.code, 0, args.join(' '));
  }
  assert.throws(() => checkAttemptInput({ thread: 'speed', idea: '   ', verdict: 'running' }), /requires the idea/);
  assert.equal((await ledger(root)).length, 0);
});

test('secrets in an attempt are redacted before they are stored', async () => {
  const root = await project();
  const fake = `sk-${'a1'.repeat(15)}`;
  assert.equal((await attempt(root, 'send with key', 'speed', 'disproved', ['--result', `used ${fake}`])).code, 0);
  const text = await readFile(join(root, '.aw', 'memory', 'events.jsonl'), 'utf8');
  assert.ok(!text.includes(fake));
  assert.match(text, /\[redacted\]/);
});

test('bare attempt prints the card, filtered by thread', async () => {
  const root = await project();
  assert.match((await run(['attempt', '--root', root])).stdout, /No attempts recorded\./);
  await attempt(root, 'Jito bundle', 'speed', 'disproved');
  await attempt(root, 'Smaller instance', 'cost', 'confirmed');
  const all = (await run(['attempt', '--root', root])).stdout;
  assert.match(all, /Thread `speed`/);
  assert.match(all, /Thread `cost`/);
  const speed = (await run(['attempt', '--thread', 'speed', '--root', root])).stdout;
  assert.match(speed, /Ruled out[^\n]*:\n- \d\d-\d\d Jito bundle/);
  assert.doesNotMatch(speed, /cost/);
  const json = JSON.parse((await run(['attempt', '--thread', 'cost', '--json', '--root', root])).stdout);
  assert.deepEqual(json.attempts.map((item) => item.idea), ['Smaller instance']);
});

function fakeAttempt(index, verdict, thread = 'speed', day = '2026-11-20') {
  return {
    id: `mem_attempt_${String(index).padStart(4, '0')}`,
    thread,
    idea: `idea ${index}`,
    verdict,
    text: `${verdict.toUpperCase()}: idea ${index} — ${'measured '.repeat(10)}`,
    created_at: `${day}T${String(10 + (index % 10)).padStart(2, '0')}:00:00Z`,
  };
}

test('the card groups by verdict and, over budget, drops inconclusive and confirmed before ruled-out and running', () => {
  assert.equal(buildAttemptsCard([]), '');
  const attempts = [
    ...Array.from({ length: 30 }, (_, index) => fakeAttempt(index, 'inconclusive')),
    ...Array.from({ length: 30 }, (_, index) => fakeAttempt(100 + index, 'confirmed')),
    ...Array.from({ length: 10 }, (_, index) => fakeAttempt(200 + index, 'disproved')),
    fakeAttempt(300, 'running'),
  ];
  const card = buildAttemptsCard(attempts);
  assert.ok(card.length <= ATTEMPT_CARD_CHARS, `card is ${card.length} chars`);
  const order = ['Running:', 'Ruled out', 'Confirmed:'].map((heading) => card.indexOf(heading));
  assert.ok(order.every((at) => at >= 0), card);
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  for (let index = 200; index < 210; index += 1) assert.match(card, new RegExp(`idea ${index} `));
  assert.match(card, /idea 300 /);
  assert.doesNotMatch(card, /Inconclusive:/);
  assert.match(card, /\+\d+ more: `aw-memory attempt --thread speed`/);
});

test('the card leaves out threads with no attempt in the last 30 days', () => {
  const now = new Date('2026-11-21T00:00:00Z');
  const record = (thread, verdict, at) => ({
    id: `mem_attempt_${thread}`,
    type: 'experiment',
    status: 'accepted',
    superseded_by: [],
    subject: `attempt ${thread}: an idea`,
    statement: `${verdict.toUpperCase()}: an idea`,
    tags: ['attempt', verdict],
    created_at: at,
  });
  const records = [record('old', 'disproved', '2026-09-01T00:00:00Z'), record('new', 'running', '2026-11-20T00:00:00Z')];
  assert.deepEqual(selectAttempts(records, { sinceDays: 30, now }).map((item) => item.thread), ['new']);
  assert.deepEqual(selectAttempts(records, { now }).map((item) => item.thread).sort(), ['new', 'old']);
  assert.equal(ideaKey(' Same  Idea! '), 'same idea');
});

test('session-start shows the attempts card after compaction, in lite and full boot modes', async () => {
  const root = await project();
  const empty = sessionContext((await run(['hook', 'session-start', '--root', root], { input: JSON.stringify({ source: 'compact' }) })).stdout);
  assert.doesNotMatch(empty, /Attempts recorded in memory/);
  assert.match(empty, /aw-memory attempt "<idea>"/, 'the protocol line teaches the command before any attempt exists');

  await attempt(root, 'Jito bundle', 'speed', 'disproved', ['--result', '412 vs 398 ms']);
  const lite = sessionContext((await run(['hook', 'session-start', '--root', root], { input: JSON.stringify({ source: 'compact' }) })).stdout);
  assert.match(lite, /re-injected after context compaction/);
  assert.match(lite, /Attempts recorded in memory[\s\S]*Thread `speed`[\s\S]*Ruled out[^\n]*\n- \d\d-\d\d Jito bundle — 412 vs 398 ms/);
  assert.ok(lite.indexOf('Stage:') < lite.indexOf('Attempts recorded'), 'the card follows the boot card');

  const policyPath = join(root, '.aw', 'memory', 'policy.yaml');
  const policyText = await readFile(policyPath, 'utf8');
  const comments = policyText.split('\n').filter((line) => line.startsWith('#'));
  const policy = JSON.parse(policyText.split('\n').filter((line) => !line.startsWith('#')).join('\n'));
  await writeFile(policyPath, `${[...comments, JSON.stringify({ ...policy, context: { ...(policy.context ?? {}), boot: 'full' } }, null, 2)].join('\n')}\n`);
  const full = sessionContext((await run(['hook', 'session-start', '--root', root], { input: JSON.stringify({ source: 'clear' }) })).stdout);
  assert.match(full, /re-injected after the conversation was cleared/);
  assert.match(full, /Ruled out[^\n]*\n- \d\d-\d\d Jito bundle/);
});
