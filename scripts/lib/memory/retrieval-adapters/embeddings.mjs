// Optional semantic retrieval adapter. Off unless `retrieval.adapters.embeddings`
// enables it (or a caller names it for one call).
//
// Providers:
// - `local` (default): a deterministic hashed bag of stemmed words and
//   character trigrams, L2-normalized, compared by cosine similarity. No model,
//   no dependency, no network. It catches morphology and near-spelling that the
//   substring scorer misses ("migrating" vs "migration"); it does not know
//   synonyms.
// - `command`: a project-configured argv. It reads {"model", "texts"} as JSON
//   on stdin and writes {"vectors": [[number, ...], ...]} with one vector per
//   text, all the same length. Whether it calls a local model or a service is
//   the project's choice.
//
// Record vectors are cached under .aw/memory/cache/embeddings/<provider>.json,
// keyed by a hash of the embedded text, so an unchanged record is embedded
// once. The cache is disposable: a missing, corrupt, or unwritable cache only
// costs recomputation.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { memoryPaths } from '../store.mjs';
import { runJsonCommand } from './command.mjs';

export const LOCAL_DIMENSIONS = 512;
const LOCAL_PROVIDER_VERSION = 'local-v1';
const CACHE_SCHEMA = 'project-memory.embeddings.v1';
const MAX_CACHE_ENTRIES = 10000;
const MAX_DIMENSIONS = 8192;

const STOPWORDS = new Set([
  'a', 'about', 'after', 'all', 'an', 'and', 'any', 'are', 'as', 'at', 'be', 'because', 'been', 'before', 'but', 'by',
  'can', 'do', 'does', 'for', 'from', 'has', 'have', 'how', 'if', 'in', 'into', 'is', 'it', 'its', 'not', 'of', 'on',
  'only', 'or', 'our', 'should', 'so', 'than', 'that', 'the', 'their', 'then', 'there', 'these', 'this', 'to', 'up',
  'use', 'uses', 'used', 'was', 'we', 'were', 'what', 'when', 'which', 'while', 'who', 'why', 'will', 'with', 'without',
]);

// Longest suffix first, with what replaces it. Kept small and predictable so
// related forms meet: migration, migrations, migrating, migrate -> migrat.
// This is not a full stemmer.
const SUFFIXES = [
  ['ations', 'at'], ['ation', 'at'], ['ings', ''], ['ing', ''], ['ions', ''], ['ion', ''], ['ers', ''], ['er', ''],
  ['ies', 'y'], ['ied', 'y'], ['ed', ''], ['es', ''], ['ly', ''], ['s', ''],
];

export function stemWord(word) {
  for (const [suffix, replacement] of SUFFIXES) {
    if (word.endsWith(suffix) && word.length - suffix.length >= 3) {
      return `${word.slice(0, -suffix.length)}${replacement}`;
    }
  }
  return word.length > 4 && word.endsWith('e') ? word.slice(0, -1) : word;
}

function localTerms(text) {
  return String(text ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 2 && !STOPWORDS.has(word) && !/^\d+$/.test(word))
    .map(stemWord);
}

// 32-bit FNV-1a. Deterministic across platforms and Node versions.
function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

function addFeature(vector, feature, weight) {
  const hash = fnv1a(feature);
  const sign = (hash >>> 31) === 1 ? -1 : 1;
  vector[hash % LOCAL_DIMENSIONS] += sign * weight;
}

// Each term adds its stem with weight 1 and its boundary-padded trigrams with
// a combined weight of 0.5.
export function localEmbedding(text) {
  const vector = new Array(LOCAL_DIMENSIONS).fill(0);
  for (const term of localTerms(text)) {
    addFeature(vector, `w:${term}`, 1);
    const padded = `^${term}$`;
    const trigramCount = padded.length - 2;
    for (let index = 0; index < trigramCount; index += 1) {
      addFeature(vector, `t:${padded.slice(index, index + 3)}`, 0.5 / trigramCount);
    }
  }
  const norm = Math.hypot(...vector);
  return norm === 0 ? vector : vector.map((value) => Number((value / norm).toFixed(6)));
}

export function cosineSimilarity(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length || left.length === 0) return 0;
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index];
    leftNorm += left[index] * left[index];
    rightNorm += right[index] * right[index];
  }
  if (leftNorm === 0 || rightNorm === 0) return 0;
  return dot / Math.sqrt(leftNorm * rightNorm);
}

// The text embedded for a record: what the record claims plus its evidence
// excerpts. Ids, status, and evidence refs are not embedded.
export function recordEmbeddingText(record) {
  return [
    record.subject,
    record.statement,
    (record.tags ?? []).join(' '),
    ...(record.evidence ?? []).map((evidence) => evidence.quote).filter(Boolean),
  ].join('\n');
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

function checkVectors(vectors, count) {
  if (!Array.isArray(vectors) || vectors.length !== count) {
    throw new Error(`embedding command returned ${Array.isArray(vectors) ? vectors.length : 'no'} vectors for ${count} texts`);
  }
  const dimensions = vectors[0]?.length;
  const valid = Number.isInteger(dimensions) && dimensions > 0 && dimensions <= MAX_DIMENSIONS
    && vectors.every((vector) => Array.isArray(vector) && vector.length === dimensions && vector.every(Number.isFinite));
  if (!valid) throw new Error(`embedding command vectors must be finite number arrays of one length up to ${MAX_DIMENSIONS}`);
  return vectors;
}

export function createEmbeddingProvider(settings, { root }) {
  if (settings.provider === 'command') {
    const key = `command-${sha256(JSON.stringify({ command: settings.command, model: settings.model })).slice(0, 16)}`;
    return {
      key,
      description: `command provider (${settings.command[0]})`,
      async embed(texts) {
        const output = await runJsonCommand(settings.command, { model: settings.model, texts }, { cwd: root, timeoutMs: settings.timeout_ms });
        return checkVectors(output.vectors, texts.length);
      },
    };
  }
  return {
    key: `${LOCAL_PROVIDER_VERSION}-${LOCAL_DIMENSIONS}`,
    description: 'local hashed-token provider',
    async embed(texts) {
      return texts.map(localEmbedding);
    },
  };
}

function cachePath(root, providerKey) {
  return join(memoryPaths(root).cache, 'embeddings', `${providerKey}.json`);
}

async function readCache(path, providerKey, notes) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') notes.push(`embedding cache unreadable (${error.code ?? error.message}); recomputing`);
    return new Map();
  }
  try {
    const parsed = JSON.parse(text);
    if (parsed.schema !== CACHE_SCHEMA || parsed.provider !== providerKey || typeof parsed.vectors !== 'object') {
      notes.push('embedding cache has a different format or provider; recomputing');
      return new Map();
    }
    return new Map(Object.entries(parsed.vectors));
  } catch (error) {
    notes.push(`embedding cache is not valid JSON (${error.message}); recomputing`);
    return new Map();
  }
}

// Writes through a temp file and rename. Keys are sorted so the file is stable.
async function writeCache(path, providerKey, entries, notes) {
  const vectors = Object.fromEntries([...entries].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)));
  const tempPath = `${path}.tmp`;
  try {
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(tempPath, `${JSON.stringify({ schema: CACHE_SCHEMA, provider: providerKey, vectors })}\n`, 'utf8');
    await rename(tempPath, path);
  } catch (error) {
    notes.push(`embedding cache not written (${error.code ?? error.message})`);
    await rm(tempPath, { force: true }).catch((cleanupError) => notes.push(`embedding cache temp file not removed (${cleanupError.code ?? cleanupError.message})`));
  }
}

// Returns one vector per text (cache hits plus one provider call for the rest)
// and the query vector, which is never cached.
async function embedWithCache(provider, texts, query, { root, notes }) {
  const path = cachePath(root, provider.key);
  const cache = await readCache(path, provider.key, notes);
  const keys = texts.map(sha256);
  const missing = [...new Set(keys.filter((key) => !cache.has(key)))];
  const textByKey = new Map(keys.map((key, index) => [key, texts[index]]));

  const computed = await provider.embed([...missing.map((key) => textByKey.get(key)), query]);
  const queryVector = computed.pop();
  missing.forEach((key, index) => cache.set(key, computed[index]));

  if (missing.length > 0) {
    const used = new Set(keys);
    const entries = cache.size > MAX_CACHE_ENTRIES ? [...cache].filter(([key]) => used.has(key)) : [...cache];
    await writeCache(path, provider.key, entries, notes);
  }
  return { vectors: keys.map((key) => cache.get(key)), queryVector, computed: missing.length };
}

export function createEmbeddingsAdapter(settings) {
  let provider = null;
  return {
    name: 'embeddings',
    kind: 'semantic',
    weight: settings.weight,
    async available(context) {
      provider = createEmbeddingProvider(settings, context);
      return { ok: true, detail: provider.description };
    },
    async search(query, candidates, { context }) {
      const notes = [];
      const { vectors, queryVector, computed } = await embedWithCache(
        provider,
        candidates.map(recordEmbeddingText),
        query,
        { root: context.root, notes },
      );
      if (computed > 0) notes.push(`embedded ${computed} record text(s); cache updated`);

      const hits = [];
      candidates.forEach((record, index) => {
        if (vectors[index]?.length !== queryVector.length) {
          notes.push(`cached vector for ${record.id} has a different dimension; ignored`);
          return;
        }
        const score = cosineSimilarity(queryVector, vectors[index]);
        if (score >= settings.min_score && score > 0) {
          hits.push({ id: record.id, score: Number(score.toFixed(6)), reason: `cosine ${score.toFixed(3)}` });
        }
      });
      return { hits, notes };
    },
  };
}
