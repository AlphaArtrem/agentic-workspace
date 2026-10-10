// Retrieval adapters and fusion.
//
// Order of operations for every search, boot, and tool lookup:
//   1. exact filters (status, type, currency, validity) chosen by the caller
//   2. lexical ranking (sqlite-fts adapter, always on)
//   3. optional semantic ranking (embeddings adapter)
//   4. optional code-reference ranking (code-graph adapter)
//   5. weighted reciprocal rank fusion
//   6. for answers about the project (search, boot task): a bounded pool of
//      limit x 5 is reordered by currency (currency-rank.mjs), then the limit
//
// The filter runs here, before any adapter sees a record, and adapters only
// receive the filtered candidates. A hit whose id is not a candidate (a
// superseded, rejected, out-of-scope, or unknown id) is dropped and counted,
// so an adapter can reorder the eligible set but can never add to it. Adapters
// return scores; ranks are computed here from those scores with record order
// as the tie-break, so an adapter's own ordering cannot break determinism.
//
// Adapter interface:
//   {
//     name: string,                  // unique, e.g. 'embeddings'
//     kind: 'lexical' | 'semantic' | 'graph',
//     weight: number,                // RRF weight; lexical is 1, optional adapters (0, 1]
//     archive?: boolean,             // true: also receives archive chunks (lexical always does)
//     available(context) -> Promise<{ ok: boolean, detail?: string, reason?: string }>,
//     search(query, candidates, { context, limit })
//       -> Promise<{ hits: [{ id, score, reason }], notes?: string[], warnings?: string[] }>
//   `notes` appear in --explain; `warnings` (an adapter that had to degrade,
//   such as embeddings falling back to the local provider) also appear in the
//   search output.
//   }
// `context` is { root, corpus }. `available` runs once per session; an adapter
// that is unavailable, throws, or times out is skipped for that session or
// call and reported, and the other adapters still answer.
import { compareRecords, sortMemoryRecords } from '../lexical.mjs';
import { LEXICAL_ADAPTER, OPTIONAL_ADAPTERS, defaultRetrievalConfig } from './config.mjs';
import { createCodeGraphAdapter } from './code-graph.mjs';
import { createEmbeddingsAdapter } from './embeddings.mjs';
import { createSqliteFtsAdapter } from './sqlite-fts.mjs';
import { applyCurrency, chainHeadsFirst, poolSize, poolWithHeads } from '../currency-rank.mjs';
import { queryIntent } from '../query-intent.mjs';

// Registry of optional adapter factories, keyed by the name used in config and
// on the command line.
export const OPTIONAL_ADAPTER_FACTORIES = Object.freeze({
  embeddings: createEmbeddingsAdapter,
  'code-graph': createCodeGraphAdapter,
});

export function assertAdapter(adapter) {
  const valid = adapter
    && typeof adapter.name === 'string' && adapter.name !== ''
    && typeof adapter.search === 'function'
    && typeof adapter.available === 'function'
    && typeof adapter.weight === 'number' && adapter.weight > 0 && adapter.weight <= 1;
  if (!valid) throw new TypeError(`invalid retrieval adapter: ${adapter?.name ?? '(unnamed)'}`);
  return adapter;
}

// The lexical adapter first, then enabled optional adapters in registry order.
export function createConfiguredAdapters(config = defaultRetrievalConfig(), { useIndex = true } = {}) {
  const adapters = [createSqliteFtsAdapter({ useIndex })];
  for (const name of OPTIONAL_ADAPTERS) {
    const settings = config.adapters[name];
    if (settings.enabled) adapters.push(OPTIONAL_ADAPTER_FACTORIES[name](settings));
  }
  return adapters;
}

function errorText(error) {
  return String(error?.message ?? error).split('\n')[0];
}

// Keeps hits for candidate ids with finite positive scores, first occurrence
// only, ordered by score and then record order.
export function sanitizeHits(hits, candidateIndex) {
  const seen = new Set();
  const kept = [];
  let ignored = 0;
  for (const hit of Array.isArray(hits) ? hits : []) {
    const valid = hit && typeof hit.id === 'string' && candidateIndex.has(hit.id)
      && Number.isFinite(hit.score) && hit.score > 0 && !seen.has(hit.id);
    if (!valid) {
      ignored += 1;
      continue;
    }
    seen.add(hit.id);
    kept.push({ id: hit.id, score: hit.score, reason: typeof hit.reason === 'string' ? hit.reason.slice(0, 200) : '' });
  }
  kept.sort((left, right) => (right.score - left.score) || (candidateIndex.get(left.id) - candidateIndex.get(right.id)));
  return { hits: kept.map((hit, index) => ({ ...hit, rank: index + 1 })), ignored };
}

function round(value) {
  return Number(value.toFixed(6));
}

// Weighted reciprocal rank fusion over sanitized adapter results.
export function fuseRankings(runs, candidates, { rrfK }) {
  const byId = new Map(candidates.map((record) => [record.id, { record, fused: 0, contributions: [] }]));
  for (const run of runs) {
    for (const hit of run.hits) {
      const entry = byId.get(hit.id);
      entry.fused += run.weight / (rrfK + hit.rank);
      entry.contributions.push({ adapter: run.name, rank: hit.rank, score: hit.score, reason: hit.reason });
    }
  }
  return [...byId.values()]
    .filter((entry) => entry.contributions.length > 0)
    .sort((left, right) => (right.fused - left.fused) || compareRecords(left.record, right.record));
}

// A retrieval session holds adapters for one operation, so availability checks
// (index rebuild, git ls-files) run once even when tool lookup ranks three
// groups. `adapters` overrides the configured set (used by tests and embedders).
export function createRetrievalSession({
  root,
  corpus = [],
  config = defaultRetrievalConfig(),
  useIndex = true,
  adapters = null,
} = {}) {
  const active = (adapters ?? createConfiguredAdapters(config, { useIndex })).map(assertAdapter);
  const names = active.map((adapter) => adapter.name);
  if (new Set(names).size !== names.length) throw new TypeError(`duplicate retrieval adapter names: ${names.join(', ')}`);

  const context = { root, corpus };
  const availability = new Map();
  const disabled = adapters ? [] : OPTIONAL_ADAPTERS.filter((name) => !config.adapters[name].enabled);

  async function ensureAvailable(adapter) {
    if (!availability.has(adapter.name)) {
      availability.set(adapter.name, (async () => {
        try {
          const result = await adapter.available(context);
          return result?.ok ? { ok: true, detail: result.detail ?? '' } : { ok: false, reason: result?.reason ?? 'unavailable' };
        } catch (error) {
          return { ok: false, reason: errorText(error) };
        }
      })());
    }
    return availability.get(adapter.name);
  }

  async function runAdapter(adapter, query, candidates, candidateIndex, limit) {
    const state = await ensureAvailable(adapter);
    const report = { name: adapter.name, kind: adapter.kind ?? 'custom', weight: adapter.weight, hits: 0, ignored: 0, notes: [] };
    if (!state.ok) return { report: { ...report, status: 'unavailable', detail: state.reason }, hits: [] };
    try {
      // Each adapter gets its own copy, so it cannot change a record's status
      // or links for the fusion step or for other adapters. Archive chunks go
      // to the lexical adapter and to an adapter that declares `archive: true`
      // (embeddings, from cached vectors only): without a semantic vote a
      // chunk that is lexical #1 loses under rank fusion to any record that
      // appears in both lists. Graph-matching every chunk of every report
      // would cost far more than the ranking is worth.
      const eligible = adapter.kind === 'lexical' || adapter.archive === true ? candidates : candidates.filter((record) => record.kind !== 'archive');
      const output = await adapter.search(query, structuredClone(eligible), { context, limit });
      const { hits, ignored } = sanitizeHits(output?.hits, candidateIndex);
      const notes = (Array.isArray(output?.notes) ? output.notes : []).filter((note) => typeof note === 'string').map((note) => note.slice(0, 300));
      const warnings = (Array.isArray(output?.warnings) ? output.warnings : []).filter((warning) => typeof warning === 'string').map((warning) => warning.slice(0, 300));
      return { report: { ...report, status: 'used', detail: state.detail, hits: hits.length, ignored, notes, ...(warnings.length > 0 ? { warnings } : {}) }, hits };
    } catch (error) {
      return { report: { ...report, status: 'failed', detail: errorText(error) }, hits: [] };
    }
  }

  // Filters, ranks, and fuses. `filter` is the exact eligibility predicate;
  // it is applied before any adapter runs.
  //
  // With `currency`, the answer is ordered by what is true now before the
  // limit: fuse, keep a pool of limit x 5, apply the query intent's score
  // multipliers and chain order, let `refine` (a pure reorder of records, such
  // as preferCurrentAnswers) have the last word, then cut. `keepSuperseded`
  // is for --historical: both versions stay, the head first.
  async function rank(query, records, { filter = () => true, limit = 10, currency = false, keepSuperseded = false, refine = null } = {}) {
    const candidates = sortMemoryRecords(records.filter(filter));
    const candidateIndex = new Map(candidates.map((record, index) => [record.id, index]));

    const runs = [];
    const reports = [];
    for (const adapter of active) {
      const { report, hits } = await runAdapter(adapter, query, candidates, candidateIndex, limit);
      reports.push(report);
      if (hits.length > 0) runs.push({ name: adapter.name, weight: adapter.weight, hits });
    }

    const fusedAll = fuseRankings(runs, candidates, { rrfK: config.rrf_k });
    let intent = null;
    let ordered;
    if (currency) {
      intent = queryIntent(query);
      const byId = new Map(fusedAll.map((entry) => [entry.record.id, entry]));
      const pool = poolWithHeads(fusedAll.slice(0, poolSize(limit)), byId);
      ordered = chainHeadsFirst(applyCurrency(pool, intent, { ...defaultRetrievalConfig().currency, ...config.currency }, { query }), { keepSuperseded });
      if (refine) {
        const entries = new Map(ordered.map((entry) => [entry.record.id, entry]));
        ordered = refine(ordered.map((entry) => entry.record), intent).map((record) => entries.get(record.id));
      }
    } else {
      ordered = fusedAll;
    }
    const fused = ordered.slice(0, limit);
    return {
      records: fused.map((entry) => entry.record),
      explain: {
        rrf_k: config.rrf_k,
        candidates: candidates.length,
        ...(currency ? { intent, pool: ordered.length } : {}),
        adapters: [...reports, ...disabled.map((name) => ({ name, status: 'disabled' }))],
        results: fused.map((entry) => ({
          id: entry.record.id,
          fused: round(entry.fused),
          ...(entry.currency ? { base: round(entry.base), multiplier: entry.currency.multiplier, applied: entry.currency.applied.map((item) => item.name), reasons: entry.currency.reasons } : {}),
          contributions: entry.contributions,
        })),
      },
    };
  }

  return { rank, adapters: names };
}

function describeAdapter(report) {
  if (report.status === 'disabled') return `- ${report.name}: disabled`;
  const counts = report.status === 'used' ? `, ${report.hits} hit(s)${report.ignored > 0 ? `, ${report.ignored} ignored` : ''}` : '';
  const lines = [`- ${report.name} (${report.kind}, weight ${report.weight}): ${report.status}${report.detail ? `, ${report.detail}` : ''}${counts}`];
  for (const note of report.notes ?? []) lines.push(`  - note: ${note}`);
  for (const warning of report.warnings ?? []) lines.push(`  - warning: ${warning}`);
  return lines.join('\n');
}

function describeResult(result) {
  const parts = result.contributions.map((item) => `${item.adapter} #${item.rank} (${item.reason || item.score})`);
  const currency = result.multiplier === undefined || result.multiplier === 1
    ? ''
    : `; x${result.multiplier} for ${result.applied.join(' and ')}${(result.reasons ?? []).length > 0 ? ` [${result.reasons.join('; ')}]` : ''} (from ${result.base})`;
  return `- ${result.id}: fused ${result.fused}${currency}; ${parts.join(', ')}`;
}

// Text for --explain / explain: which adapters ran and why each result ranks
// where it does. `sections` maps a heading to one rank() explain object.
export function renderRetrievalExplain(sections) {
  const lines = ['## Retrieval', ''];
  for (const [heading, explain] of Object.entries(sections)) {
    if (!explain) continue;
    lines.push(`### ${heading}`, '', `Eligible records after filters: ${explain.candidates}. Fusion: reciprocal rank, k=${explain.rrf_k}.`, '');
    if (explain.intent) lines.push(`Query intent: ${explain.intent}. Currency multipliers apply ${{ present: 'in full', neutral: 'at half strength', past: 'not at all' }[explain.intent]} to a pool of ${explain.pool}.`, '');
    lines.push(...explain.adapters.map(describeAdapter), '');
    if (explain.results.length > 0) lines.push(...explain.results.map(describeResult), '');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

export { LEXICAL_ADAPTER, OPTIONAL_ADAPTERS };
