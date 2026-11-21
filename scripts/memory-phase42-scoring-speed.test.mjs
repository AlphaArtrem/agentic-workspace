// Phase 42.10: lexical scoring finds term counts and phrase pairs per query
// instead of building per-part Maps and pair Sets. These are parity guards:
// the golden file holds ids and exact scores recorded from the code before the
// change (scripts/fixtures/phase42-scoring-golden.json). Ids and their order
// must match exactly. Scores must match to a relative 1e-12: the values were
// recorded on arm64, and JIT-compiled float arithmetic can round the last bit
// differently on another CPU architecture (x64 CI differed by ~4e-16), which is
// far below any difference that could reorder results. On the machine that
// recorded them, old and new code matched bit for bit. Hermetic: temp projects,
// no network.
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromRepoRoot } from './lib/paths.mjs';
import { initMemoryProject } from './lib/memory/store.mjs';
import { LEXICAL_FIELD_COUNT, lexicalVersion, prepareCorpus, queryTerms, rankLexical, scoreDocument } from './lib/memory/lexical.mjs';
import { openLexicalStore } from './lib/memory/lexical-store.mjs';

process.env.AW_MEMORY_DISCOVERY = 'off';

const fixtureDir = fromRepoRoot('.aw_registry', 'evals', 'fixtures', 'project-memory');
const golden = JSON.parse(await readFile(fromRepoRoot('scripts', 'fixtures', 'phase42-scoring-golden.json'), 'utf8'));

async function loadCorpus(file) {
  const text = await readFile(join(fixtureDir, file), 'utf8');
  return text.trim().split('\n').map((line) => JSON.parse(line));
}

async function openStore() {
  const root = await mkdtemp(join(tmpdir(), 'aw-scoring-speed-'));
  await initMemoryProject(root, { now: new Date('2026-09-01T10:00:00Z') });
  return { root, open: async () => openLexicalStore(root, { version: await lexicalVersion(), fields: LEXICAL_FIELD_COUNT, notes: [] }) };
}

function actualFor(records, entry, store) {
  const corpus = prepareCorpus(records, store ? { store } : undefined);
  return entry.queries.map((query) => entry.optionSets.map((options) => rankLexical(records, query, corpus, options ?? undefined)
    .slice(0, 40).map((match) => [match.record.id, match.score])));
}

const SCORE_TOLERANCE = 1e-12;

// Ids and order exactly; each score within SCORE_TOLERANCE of the recorded one.
function assertMatchesGolden(actual, expected, label) {
  assert.deepEqual(actual.map((query) => query.map((ranking) => ranking.map(([id]) => id))), expected.map((query) => query.map((ranking) => ranking.map(([id]) => id))), `${label}: ids and order`);
  actual.forEach((query, queryIndex) => query.forEach((ranking, optionIndex) => ranking.forEach(([id, score], position) => {
    const recorded = expected[queryIndex][optionIndex][position][1];
    assert.ok(Math.abs(score - recorded) <= SCORE_TOLERANCE * Math.max(1, Math.abs(recorded)), `${label}: ${id} scored ${score}, recorded ${recorded}`);
  })));
}

test('the golden file covers every fixture corpus with at least 30 queries', () => {
  assert.equal(Object.keys(golden).length, 4);
  for (const entry of Object.values(golden)) assert.ok(entry.queries.length >= 30);
});

test('golden parity: ids match and scores match the recorded ones without a store', async () => {
  for (const [file, entry] of Object.entries(golden)) {
    assertMatchesGolden(actualFor(structuredClone(await loadCorpus(file)), entry, null), entry.expected, file);
  }
});

test('golden parity: a cold store, then a warm reopened store, score identically', async () => {
  for (const [file, entry] of Object.entries(golden)) {
    const base = await loadCorpus(file);
    const { open } = await openStore();
    const cold = await open();
    assertMatchesGolden(actualFor(structuredClone(base), entry, cold), entry.expected, `${file} cold`);
    await cold.persist();
    const warm = await open();
    assertMatchesGolden(actualFor(structuredClone(base), entry, warm), entry.expected, `${file} warm`);
    assert.equal(warm.dirty, false, `${file}: documents came from the file`);
  }
});

test('one document scored for two queries in a row scores like a fresh one for each', async () => {
  const base = await loadCorpus('retrieval-eval.events.jsonl');
  const queries = ['cache invalidation strategy', 'migrating the schema', 'cache cache', 'scripts/migrate.mjs --plan', 'cache invalidation strategy'].map(queryTerms);
  const shared = structuredClone(base);
  const sharedCorpus = prepareCorpus(shared);
  for (const parsed of queries) {
    const fresh = structuredClone(base);
    const freshCorpus = prepareCorpus(fresh);
    shared.forEach((record, index) => {
      const expected = scoreDocument(freshCorpus, freshCorpus.documents.get(fresh[index].id), parsed);
      assert.equal(scoreDocument(sharedCorpus, sharedCorpus.documents.get(record.id), parsed), expected, `${record.id} ${parsed.sequence.join(' ')}`);
    });
  }
});
