// Local lexical search over skills and references: BM25F-style scoring with
// per-field weights. Pure and stdlib-only so it runs anywhere node does.
const K1 = 1.2;
const B = 0.75;
const FIELD_WEIGHTS = Object.freeze({ name: 3, description: 2, body: 1 });
const STOPWORDS = new Set(
  'a an and are as at be by for from how i in into is it of on or our that the this to we what when with you your use using should can do does not but if so then than too very more most many much any all each every no never one two my me us they them their its has have had was were will would could cannot may might also just about after before over under again why who where which while there here up out off tell today tonight week'.split(' '),
);

// Light suffix stripping so "limiting", "limits" and "limit" meet.
function stem(token) {
  if (token.length <= 4) return token;
  if (token.endsWith('ing') && token.length > 5) return token.slice(0, -3);
  if (token.endsWith('ed') && token.length > 4) return token.slice(0, -2);
  if (token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1);
  return token;
}

export function tokenize(text) {
  return String(text ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token && !STOPWORDS.has(token))
    .map(stem);
}

function termCounts(tokens) {
  const counts = new Map();
  for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
  return counts;
}

// docs: [{ name, type, description, path, body }]
export function buildSkillIndex(docs) {
  const entries = docs.map((doc) => {
    const fields = {
      name: tokenize(doc.name),
      description: tokenize(doc.description),
      body: tokenize(doc.body),
    };
    const counts = Object.fromEntries(Object.entries(fields).map(([field, tokens]) => [field, termCounts(tokens)]));
    const length = Object.entries(fields).reduce((sum, [field, tokens]) => sum + FIELD_WEIGHTS[field] * tokens.length, 0);
    return { doc, counts, length };
  });
  const avgLength = entries.reduce((sum, entry) => sum + entry.length, 0) / Math.max(entries.length, 1) || 1;
  const docFreq = new Map();
  for (const { counts } of entries) {
    const seen = new Set(Object.values(counts).flatMap((map) => [...map.keys()]));
    for (const term of seen) docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
  }
  return { entries, avgLength, docFreq };
}

export function searchSkills(index, query, { limit = 3, type } = {}) {
  const terms = [...new Set(tokenize(query))];
  const total = index.entries.length;
  const hits = [];

  for (const { doc, counts, length } of index.entries) {
    if (type && doc.type !== type) continue;
    let score = 0;
    for (const term of terms) {
      const weightedTf = Object.entries(FIELD_WEIGHTS).reduce(
        (sum, [field, weight]) => sum + weight * (counts[field].get(term) ?? 0),
        0,
      );
      if (weightedTf === 0) continue;
      const df = index.docFreq.get(term) ?? 0;
      const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5));
      score += idf * ((weightedTf * (K1 + 1)) / (weightedTf + K1 * (1 - B + B * (length / index.avgLength))));
    }
    if (score > 0) hits.push({ name: doc.name, type: doc.type, description: doc.description, path: doc.path, score });
  }

  return hits.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, limit);
}
