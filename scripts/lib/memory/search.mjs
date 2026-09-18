// Record eligibility filters and search entry points. Synchronous in-memory
// search (searchMemoryRecords, findToolRecords) serves projections and other
// pure callers. The async entry points go through retrieval fusion
// (retrieval-adapters/index.mjs), which applies these same filters before any
// adapter ranks a record; with only the default lexical adapter, fusion
// returns exactly the in-memory ranking.
import { rankLexical, sortMemoryRecords } from './lexical.mjs';
import { createRetrievalSession } from './retrieval-adapters/index.mjs';

export { sortMemoryRecords };

export function hasNoSupersession(record) {
  return !Array.isArray(record.superseded_by) || record.superseded_by.length === 0;
}

export function isStillValid(record) {
  return record.valid_until === null || record.valid_until === undefined;
}

export function currentAcceptedRecords(records) {
  return sortMemoryRecords(records)
    .filter((record) => record.status === 'accepted')
    .filter(hasNoSupersession)
    .filter(isStillValid);
}

export function projectionEligibleRecords(records, { includeCandidates = false, includeRetired = false } = {}) {
  const statuses = new Set(['accepted']);
  if (includeCandidates) statuses.add('candidate');
  if (includeRetired) statuses.add('retired');

  return sortMemoryRecords(records)
    .filter((record) => statuses.has(record.status))
    .filter(hasNoSupersession)
    .filter(isStillValid);
}

// Search eligibility: accepted and retired records, plus candidates on request.
// Superseded and expired records only with `includeHistorical`. Rejected
// records never.
export function searchFilter({ includeCandidates = false, includeHistorical = false } = {}) {
  const statuses = new Set(['accepted', 'retired']);
  if (includeCandidates) statuses.add('candidate');
  if (includeHistorical) statuses.add('superseded');
  return (record) => statuses.has(record.status)
    && (includeHistorical || (hasNoSupersession(record) && isStillValid(record)));
}

// Tool lookup eligibility for one group: current script records in `statuses`.
export function toolFilter(statuses) {
  return (record) => record.type === 'script'
    && statuses.has(record.status)
    && hasNoSupersession(record)
    && isStillValid(record);
}

export const TOOL_GROUPS = Object.freeze({
  current: new Set(['accepted']),
  candidates: new Set(['candidate']),
  retiredWarnings: new Set(['retired']),
});

function lexicalTop(records, query, filter, limit) {
  return rankLexical(records.filter(filter), query).slice(0, limit).map((match) => match.record);
}

export function searchMemoryRecords(records, query, {
  includeCandidates = false,
  includeHistorical = false,
  limit = 10,
} = {}) {
  return lexicalTop(records, query, searchFilter({ includeCandidates, includeHistorical }), limit);
}

export function findToolRecords(records, query, {
  includeCandidates = false,
  limit = 5,
} = {}) {
  return {
    current: lexicalTop(records, query, toolFilter(TOOL_GROUPS.current), limit),
    candidates: includeCandidates ? lexicalTop(records, query, toolFilter(TOOL_GROUPS.candidates), limit) : [],
    retiredWarnings: lexicalTop(records, query, toolFilter(TOOL_GROUPS.retiredWarnings), limit),
  };
}

// Fused search. Returns { records, explain }.
export async function searchRecordsFused(session, records, query, {
  includeCandidates = false,
  includeHistorical = false,
  limit = 10,
} = {}) {
  return session.rank(query, records, { filter: searchFilter({ includeCandidates, includeHistorical }), limit });
}

// Fused tool lookup. Returns { matches: { current, candidates, retiredWarnings }, explain }
// with one explain object per ranked group.
export async function findToolRecordsFused(session, records, query, {
  includeCandidates = false,
  limit = 5,
} = {}) {
  const matches = { current: [], candidates: [], retiredWarnings: [] };
  const explain = {};
  for (const [group, statuses] of Object.entries(TOOL_GROUPS)) {
    if (group === 'candidates' && !includeCandidates) continue;
    const ranked = await session.rank(query, records, { filter: toolFilter(statuses), limit });
    matches[group] = ranked.records;
    explain[group] = ranked.explain;
  }
  return { matches, explain };
}

// Default-configuration wrappers (lexical adapter with the FTS5 cross-check).
export async function searchMemoryRecordsWithIndex(root, records, query, options = {}) {
  const session = createRetrievalSession({ root, corpus: records });
  return (await searchRecordsFused(session, records, query, options)).records;
}

export async function findToolRecordsWithIndex(root, records, query, options = {}) {
  const session = createRetrievalSession({ root, corpus: records });
  return (await findToolRecordsFused(session, records, query, options)).matches;
}
