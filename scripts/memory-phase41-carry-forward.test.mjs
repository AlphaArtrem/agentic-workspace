// Phase 41.1b: values of a stale trusted section that no later applied row
// touches are carried forward as current; touched values stay dated history.
//
// Hermetic: discovery off, temp projects only, no network, a counting stub
// provider.
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initMemoryProject } from './lib/memory/store.mjs';
import { runDocImport } from './lib/memory/doc-import.mjs';
import { runAutoReview } from './lib/memory/auto-review.mjs';
import { searchMemory } from './lib/memory/operations.mjs';
import { defaultPolicy } from './lib/memory/policy.mjs';
import { validateMemoryRecord, validateMemoryRecords } from './lib/memory/validate.mjs';
import { normalizeDocImportConfig } from './lib/memory/doc-import-config.mjs';
import { recheckTrusted } from './lib/memory/trusted-sections.mjs';
import { recordEra } from './lib/memory/era.mjs';
import { rowTouches, stemTokens } from './lib/memory/importers/carry-forward.mjs';

process.env.AW_MEMORY_DISCOVERY = 'off';

const NOW = new Date('2026-10-08T10:00:00Z');
const STATE = 'docs/state.md';

function cleanEnv() {
  const env = { ...process.env };
  for (const key of ['CLAUDE_PROJECT_DIR', 'AW_MEMORY_BIN', 'ANTHROPIC_API_KEY', 'AW_MEMORY_AI_PROVIDER']) delete env[key];
  return env;
}

const ROWS = [
  '| 2026-01-12 | APPLIED | Workers 11 → 9. |',
  '| 2026-01-13 | APPLIED | Service ab12cd retired. |',
  '| 2026-01-14 | APPLIED | Raised `cache.ttlSeconds` to 600. |',
  '| 2026-01-15 | PENDING | retry budget 5 → 8 |',
];

function stateDoc({ at = '2026-01-10T08:00Z', id = 'a1b2c3d4', rows = ROWS } = {}) {
  return [
    '# State',
    '',
    `## 1. Current state — verified ${at} against cfg \`${id}\``,
    '',
    '| key | value |',
    '| --- | --- |',
    '| Workers | 11 |',
    '| request timeout | 30 s |',
    '| `cache.ttlSeconds` | 300 |',
    '| service-07-ab12cd | on |',
    '| retry budget | 5 |',
    '',
    '### Pools — 4 items since 2026-01-02',
    '',
    '## 3. Changes',
    '',
    '| Date | State | Change |',
    '| --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
}

const AI_STUB = `
import { appendFileSync, readFileSync } from 'node:fs';
const input = JSON.parse(readFileSync(0, 'utf8'));
appendFileSync(new URL('./ai-requests.jsonl', import.meta.url), JSON.stringify(input) + '\\n');
process.stdout.write(JSON.stringify({ verdict: 'supports', confidence: 0.95, reason: 'ok' }));
`;

async function fixtureProject(text = stateDoc()) {
  const root = await mkdtemp(join(tmpdir(), 'aw-p41-carry-'));
  await initMemoryProject(root, { now: NOW });
  const policy = { ...defaultPolicy(), doc_import: { trusted_sections: [{ doc: STATE }] }, auto_review: { low_risk_types: ['script'], ai: { provider: 'command', command: ['node', 'ai-stub.mjs'] } } };
  await writeFile(join(root, '.aw', 'memory', 'policy.yaml'), `${JSON.stringify(policy, null, 2)}\n`, 'utf8');
  await writeFile(join(root, 'ai-stub.mjs'), AI_STUB, 'utf8');
  await mkdir(dirname(join(root, STATE)), { recursive: true });
  await writeFile(join(root, STATE), text, 'utf8');
  return root;
}

async function importDocs(root) {
  const result = await runDocImport(root, { ai: 'off', now: NOW, env: cleanEnv(), paths: ['docs'] });
  assert.equal(result.ok, true, result.ok ? '' : JSON.stringify(result.diagnostics));
  return result;
}

async function review(root) {
  const result = await runAutoReview(root, { now: NOW, env: cleanEnv() });
  assert.equal(result.ok, true, result.ok ? '' : JSON.stringify(result.diagnostics));
  return result;
}

async function jsonl(root, name) {
  const text = await readFile(join(root, '.aw', 'memory', name), 'utf8').catch(() => '');
  return text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

const valueOf = (records, label) => records.find((record) => record.statement.replace(/`/g, '').startsWith(`${label}:`));
const carriedOf = (records) => records.filter((record) => record.trusted?.carried);

test('import: untouched values are carried forward; touched ones stay history; sub-headings are not facts', async () => {
  const root = await fixtureProject();
  const result = await importDocs(root);
  const inbox = await jsonl(root, 'inbox.jsonl');
  for (const label of ['request timeout', 'retry budget']) {
    const record = valueOf(inbox, label);
    assert.equal(record.trusted.carried, true, label);
    assert.ok(record.tags.includes('live') && record.tags.includes('carried'));
    assert.ok(!record.as_of);
    assert.equal(record.trusted.stamp, 'a1b2c3d4');
    assert.equal(record.trusted.verified_at, '2026-01-10T08:00:00Z');
    assert.deepEqual(validateMemoryRecord(record), []);
  }
  for (const label of ['Workers', 'service-07-ab12cd', 'cache.ttlSeconds']) {
    const record = valueOf(inbox, label);
    assert.ok(record, label);
    assert.equal(record.as_of, '2026-01-10', label);
    assert.ok(!record.trusted && !record.tags.includes('live'), label);
  }
  assert.ok(!inbox.some((record) => /Pools/.test(record.statement)), 'a sub-heading is not a fact');
  const report = result.docs.find((doc) => doc.path === STATE).trusted_sections[0];
  assert.equal(report.carried_facts, 2);
  assert.equal(report.touched_facts, 3);
  assert.match(result.text, /2 value\(s\) carried forward as current, 3 touched by later rows/);
});

test('touch rule: plural stems, identifier tails and config keys', () => {
  assert.deepEqual(stemTokens('Request timeouts'), ['request', 'timeout']);
  const value = { statement: 'request timeout: 30 s', evidence: [] };
  assert.equal(rowTouches('| 2026-01-12 | APPLIED | request timeouts raised |', value), true);
  assert.equal(rowTouches('| 2026-01-12 | APPLIED | request retries raised |', value), false);
  assert.equal(rowTouches('Service ab12cd retired', { statement: 'service-07-ab12cd: on', evidence: [] }), true);
  assert.equal(rowTouches('Raised `cache.ttlSeconds` to 600', { statement: '`cache.ttlSeconds`: 300', evidence: [] }), true);
  assert.equal(rowTouches('Raised ttlSeconds to 600', { statement: 'Cache lifetime: `cache.ttlSeconds` 300', evidence: [] }), true);
});

test('auto-review accepts carried values with no AI call; search serves them first', async () => {
  const root = await fixtureProject();
  await importDocs(root);
  const run = await review(root);
  const ledger = await jsonl(root, 'events.jsonl');
  const carried = carriedOf(ledger);
  assert.equal(carried.length, 2);
  assert.ok(carried.every((record) => record.status === 'accepted' && record.review.auto_review.ai === null && /trusted/.test(record.review.auto_review.reason)));
  assert.ok(run.ai_calls >= 0);
  assert.deepEqual(validateMemoryRecords(ledger), []);
  const found = await searchMemory(root, 'what is the request timeout now', {});
  assert.ok(found.records[0].trusted?.carried && found.records[0].statement.startsWith('request timeout'));
});

test('a later applied row on a carried value demotes it; recheck says not current', async () => {
  const root = await fixtureProject();
  await importDocs(root);
  await review(root);
  const before = carriedOf(await jsonl(root, 'events.jsonl')).find((record) => record.statement.startsWith('request timeout'));
  const changed = stateDoc({ rows: [...ROWS, '| 2026-01-16 | APPLIED | request timeout 30 → 45 s |'] });
  const entries = normalizeDocImportConfig({ trusted_sections: [{ doc: STATE }] }).trusted_sections;
  assert.equal(recheckTrusted(stateDoc(), entries, before.trusted, before).current, true);
  assert.equal(recheckTrusted(changed, entries, before.trusted, before).current, false);
  assert.equal(recheckTrusted(stateDoc().replace('30 s', '31 s'), entries, before.trusted, before).current, false, 'a changed quote is not current');

  await writeFile(join(root, STATE), changed, 'utf8');
  const result = await importDocs(root);
  assert.equal(result.trusted_demoted.length, 1);
  const ledger = await jsonl(root, 'events.jsonl');
  const now = ledger.find((record) => record.id === before.id);
  assert.ok(!('trusted' in now) && now.as_of === '2026-01-10');
  assert.ok(!now.tags.includes('live') && !now.tags.includes('carried'));
  // The untouched carried value stays carried.
  const retry = ledger.find((record) => record.statement.startsWith('retry budget'));
  assert.equal(retry.trusted.carried, true);
  assert.deepEqual(validateMemoryRecords(ledger), []);
});

test('a re-stamp retires carried values with the old group', async () => {
  const root = await fixtureProject();
  await importDocs(root);
  await review(root);
  const before = carriedOf(await jsonl(root, 'events.jsonl'));
  assert.equal(before.length, 2);
  await writeFile(join(root, STATE), stateDoc({ at: '2026-01-20T09:00Z', id: 'f9e8d7c6' }), 'utf8');
  const result = await importDocs(root);
  assert.equal(result.trusted_retired.length, 1);
  for (const record of before) assert.ok(result.trusted_retired[0].retired.includes(record.id));
});

test('validate: carried is true only, and never with row_day', async () => {
  const root = await fixtureProject();
  await importDocs(root);
  const record = carriedOf(await jsonl(root, 'inbox.jsonl'))[0];
  assert.deepEqual(validateMemoryRecord(record), []);
  assert.ok(validateMemoryRecord({ ...record, trusted: { ...record.trusted, carried: false } }).some((item) => item.path.endsWith('trusted.carried')));
  assert.ok(validateMemoryRecord({ ...record, trusted: { ...record.trusted, row_day: '2026-01-12' } }).some((item) => item.path.endsWith('trusted.carried')));
});

test('ranking: a carried record has no era even when its quote says "since <date>"', () => {
  const trusted = { doc: STATE, heading: 'h', stamp: 'a1b2c3d4', verified_at: '2026-01-10T08:00:00Z', carried: true };
  const record = { id: 'c', statement: 'Pools: 4 since 2026-01-02', evidence: [{ kind: 'file', ref: `${STATE}:9`, quote: '2026-01-02 | Pools | 4 since 2026-01-02' }], trusted };
  assert.equal(recordEra(record), '');
  assert.equal(recordEra({ ...record, trusted: undefined }), '2026-01-02');
});

test('carry-forward: a row that changes an entity of the section touches every value naming it', async () => {
  const { sectionEntities, touchingDays } = await import('./lib/memory/importers/carry-forward.mjs');
  const lines = [
    '| name | setting |',
    '|---|---|',
    '| alpha | 0.30 |',
    '| beta | 0.20 |',
    '| svc-07-ab12cd | on |',
    '- overrides: alpha + beta',
    '- request timeout: 30 s',
  ];
  const entities = sectionEntities(lines);
  assert.deepEqual([...entities].sort(), ['ab12cd', 'alpha', 'beta']);
  const rows = [{ day: '2026-01-12', text: '| 2026-01-12 | APPLIED | **alpha retired.** |' }];
  const overrides = { statement: 'overrides: alpha + beta', evidence: [{ quote: 'overrides: alpha + beta' }] };
  const timeout = { statement: 'request timeout: 30 s', evidence: [{ quote: 'request timeout: 30 s' }] };
  assert.deepEqual(touchingDays(rows, overrides, entities), ['2026-01-12']);
  assert.deepEqual(touchingDays(rows, overrides), [], 'without the section entities only the label counts');
  assert.deepEqual(touchingDays(rows, timeout, entities), []);
});
