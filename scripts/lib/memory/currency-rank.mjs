// Search orders answers by what is true now, before the limit.
//
// Reciprocal-rank fusion knows how well a record matches the words of a
// query; it has no idea which of two matching records describes today. On a
// pilot the accepted fact for the current strategy (v15) was not in the top 5
// for "strategy v15 exit B": fourteen records about v9 to v14 shared more of
// its words, and the limit cut the answer before any currency rule ran.
//
// So the retrieval session fuses a bounded POOL (limit x 5, 25 to 200), and
// this module reorders the pool, and only then is the limit applied:
//
//   1. a superseded record never ranks above its head (a record superseded by
//      one in the pool is simply gone unless --historical asks for it, and
//      then the head leads);
//   2. score multipliers by what kind of statement a record is, scaled by the
//      query's intent (query-intent.mjs): a trusted live value up, an era fact
//      down, a record whose only evidence is a dated row down, an archive
//      chunk down. Present: full strength. Neutral: half. Past: none, so a
//      question about 2025-11 still finds the 2025-11 record. A commit-only
//      record is an era fact on its commit day, and a "since <date>" record
//      is one too once another record about the same thing states a newer day
//      (since-currency.mjs);
//   3. the caller's last step (projections.mjs preferCurrentAnswers) swaps
//      pairs about one setting where the older era still leads.
//
// The multipliers are policy (`retrieval.currency`), and they stack: an era
// fact whose only evidence is a dated row is 0.6 x 0.7 at full strength.
import { datedRowDate, isCommitOnly, recordEra, storedAsOf } from './era.mjs';
import { supersededSince } from './since-currency.mjs';

export const POOL_FACTOR = 5;
export const POOL_MIN = 25;
export const POOL_MAX = 200;

export function poolSize(limit) {
  return Math.min(POOL_MAX, Math.max(POOL_MIN, limit * POOL_FACTOR));
}

// Share of each multiplier's distance from 1 that an intent applies.
const STRENGTH = Object.freeze({ present: 1, neutral: 0.5, past: 0 });

export function intentStrength(intent) {
  return STRENGTH[intent] ?? 0;
}

// True when the record cites evidence and every quote opens with a date: a
// change-log or era-table row rather than a statement of the present. A record
// that carries its own `as_of` is a deliberate era fact (the era multiplier
// covers it) and is not counted twice.
function evidenceIsDatedRowsOnly(record) {
  const evidence = Array.isArray(record.evidence) ? record.evidence : [];
  return evidence.length > 0
    && storedAsOf(record) === ''
    && evidence.every((entry) => datedRowDate(entry?.quote) !== '');
}

// The multipliers that apply to a record, as [{ name, factor, reason? }],
// before scaling by intent. `outdated` is the record's verdict from
// supersededSince, when the pool has one: a "since" statement a newer record
// outdates takes the era multiplier. `reason` is the --explain text for an era
// that comes from a commit or from a "since" verdict rather than a stored date.
export function recordMultipliers(record, currency, outdated = null) {
  const applied = [];
  if (record.trusted) applied.push({ name: 'trusted', factor: currency.trusted });
  else if (recordEra(record) !== '') {
    applied.push({ name: 'era', factor: currency.era, ...(isCommitOnly(record) ? { reason: `commit-era ${recordEra(record)}` } : {}) });
  } else if (outdated) {
    applied.push({ name: 'era', factor: currency.era, reason: `since-superseded by ${outdated.by} (${outdated.by_date})` });
  }
  if (evidenceIsDatedRowsOnly(record)) applied.push({ name: 'dated_row_only', factor: currency.dated_row_only });
  if (record.kind === 'archive') applied.push({ name: 'archive', factor: currency.archive });
  return applied;
}

function scaled(factor, strength) {
  return 1 + (factor - 1) * strength;
}

// Applies the multipliers to fused entries ({ record, fused, contributions })
// and returns new entries, best first, each with `currency: { multiplier,
// applied, reasons }`. Ties keep the incoming (fusion) order.
export function applyCurrency(entries, intent, currency) {
  const strength = intentStrength(intent);
  // The "since" judgement compares records with each other, so it is made on
  // the whole pool; a past question applies no multiplier and skips it.
  const outdated = strength === 0 ? new Map() : supersededSince(entries.map((entry) => entry.record));
  return entries
    .map((entry, index) => {
      const applied = strength === 0 ? [] : recordMultipliers(entry.record, currency, outdated.get(entry.record.id) ?? null)
        .map(({ name, factor, reason }) => ({ name, factor: Number(scaled(factor, strength).toFixed(4)), ...(reason ? { reason } : {}) }));
      const multiplier = applied.reduce((product, item) => product * item.factor, 1);
      const reasons = applied.filter((item) => item.reason).map((item) => item.reason);
      return { ...entry, index, base: entry.fused, fused: entry.fused * multiplier, currency: { multiplier: Number(multiplier.toFixed(4)), applied, reasons } };
    })
    .sort((left, right) => (right.fused - left.fused) || (left.index - right.index));
}

// The pool plus the heads of its superseded records. Fusion may have ranked a
// head below the pool's edge; with --historical a superseded record is only
// useful beside the record that replaced it. `byId` maps every fused record id
// to its entry. Walks chains, bounded by the number of fused records.
export function poolWithHeads(pool, byId) {
  const seen = new Set(pool.map((entry) => entry.record.id));
  const extended = [...pool];
  for (let at = 0; at < extended.length; at += 1) {
    for (const headId of Array.isArray(extended[at].record.superseded_by) ? extended[at].record.superseded_by : []) {
      if (seen.has(headId) || !byId.has(headId)) continue;
      seen.add(headId);
      extended.push(byId.get(headId));
    }
  }
  return extended;
}

// Chain heads first. A superseded record is dropped when its head is also in
// `entries` unless `keepSuperseded` is true (--historical), in which case both
// stay and the head is placed ahead of the record it replaced. A record is
// placed once, so a cyclic chain cannot loop.
export function chainHeadsFirst(entries, { keepSuperseded = false } = {}) {
  const byId = new Map(entries.map((entry) => [entry.record.id, entry]));
  const placed = new Set();
  const ordered = [];

  function place(entry, visiting) {
    const id = entry.record.id;
    if (placed.has(id) || visiting.has(id)) return;
    visiting.add(id);
    const heads = (Array.isArray(entry.record.superseded_by) ? entry.record.superseded_by : []).filter((headId) => byId.has(headId));
    if (!keepSuperseded && heads.length > 0) {
      placed.add(id);
      return;
    }
    for (const headId of heads) place(byId.get(headId), visiting);
    placed.add(id);
    ordered.push(entry);
  }

  for (const entry of entries) place(entry, new Set());
  return ordered;
}
