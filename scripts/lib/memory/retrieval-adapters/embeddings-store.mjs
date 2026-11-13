// Binary vector store behind the embeddings cache (embeddings.mjs).
//
// Per provider, two files in .aw/memory/cache/embeddings/:
//
//   <provider>.vec       16-byte header (magic "AWEV", version u32, dimension
//                        u32, generation u32), then little-endian Float32 rows
//                        of `dim` floats each. Rows are only appended; a prune
//                        marks rows dead in the index, and a compaction rewrites
//                        the file with the live rows.
//   <provider>.idx.json  { schema, provider, dim, generation, rows, garbage,
//                          slots: { <entryKey>: <row> }, archive: { <chunkId>:
//                          <entryKey> } }. `rows` is the authoritative row
//                        count (bytes past it are a torn append and ignored),
//                        `garbage` counts dead rows.
//
// The index is written after the vector bytes, so a crash leaves either the old
// index (still valid, the extra bytes are truncated by the next append) or the
// new one. A compaction or reset gives both files a new `generation`; an index
// and a vector file that disagree on it are a corrupt store, read as empty (the
// cache is disposable).
//
// Writers hold the embeddings cache lock (the caller's job). Readers take no
// lock: the parsed store is memoized per process by path, mtime, and size of
// both files, so repeated reads in one run cost two stat calls.
import { randomInt } from 'node:crypto';
import { open, readFile, stat } from 'node:fs/promises';
import { atomicWriteFile } from '../atomic-file.mjs';

export const CACHE_SCHEMA = 'project-memory.embeddings.v2';
export const STORE_SCHEMA = 'project-memory.embeddings-store.v1';
const MAGIC = 'AWEV';
const STORE_VERSION = 1;
export const HEADER_BYTES = 16;
const FLOAT_BYTES = 4;

export const storePaths = (base) => ({ vec: `${base}.vec`, idx: `${base}.idx.json`, json: `${base}.json` });

// Observable write counters, so a test can prove a run batched its writes.
const writeStats = { appends: 0, rewrites: 0 };
export const embeddingStoreWriteStats = () => ({ ...writeStats });

const memo = new Map();

export async function binaryStoreExists(base) {
  return (await statOrNull(storePaths(base).idx)) !== null;
}

export const emptyStore = () => ({ vectors: new Map(), archive: new Map() });

// Thrown for a store that is unreadable on its own terms (not a missing file).
class CorruptStore extends Error {}

function encodeHeader(dim, generation) {
  const header = Buffer.alloc(HEADER_BYTES);
  header.write(MAGIC, 0, 'latin1');
  header.writeUInt32LE(STORE_VERSION, 4);
  header.writeUInt32LE(dim, 8);
  header.writeUInt32LE(generation, 12);
  return header;
}

function checkHeader(buffer, dim, generation) {
  if (buffer.length < HEADER_BYTES || buffer.toString('latin1', 0, 4) !== MAGIC) throw new CorruptStore('bad vector file header');
  if (buffer.readUInt32LE(4) !== STORE_VERSION) throw new CorruptStore('unknown vector file version');
  if (buffer.readUInt32LE(8) !== dim) throw new CorruptStore('vector file dimension does not match the index');
  if (buffer.readUInt32LE(12) !== generation) throw new CorruptStore('vector file and index are from different writes');
}

// Encodes rows (arrays or typed arrays, all of length `dim`) as Float32 LE.
function encodeRows(rows, dim) {
  const out = Buffer.alloc(rows.length * dim * FLOAT_BYTES);
  let offset = 0;
  for (const row of rows) {
    for (let index = 0; index < dim; index += 1) {
      out.writeFloatLE(row[index], offset);
      offset += FLOAT_BYTES;
    }
  }
  return out;
}

// A Float32Array over `length` floats starting at `byteOffset` of `buffer`.
// A view when aligned on a little-endian host, else a decoded copy.
function floatsAt(buffer, byteOffset, length) {
  const absolute = buffer.byteOffset + byteOffset;
  if (absolute % FLOAT_BYTES === 0 && new Uint8Array(new Uint16Array([1]).buffer)[0] === 1) {
    return new Float32Array(buffer.buffer, absolute, length);
  }
  const copy = new Float32Array(length);
  for (let index = 0; index < length; index += 1) copy[index] = buffer.readFloatLE(byteOffset + index * FLOAT_BYTES);
  return copy;
}

function parseIndex(text, providerKey) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new CorruptStore(`index is not valid JSON (${error.message})`);
  }
  if (parsed?.schema !== STORE_SCHEMA || parsed.provider !== providerKey) return null;
  const { dim, rows, generation, slots } = parsed;
  const counts = [dim, rows, generation, parsed.garbage];
  if (!counts.every((value) => Number.isInteger(value) && value >= 0) || dim === 0 || slots === null || typeof slots !== 'object' || Array.isArray(slots)) {
    throw new CorruptStore('index fields are malformed');
  }
  return parsed;
}

const archiveMap = (archive) => new Map(Object.entries(archive !== null && typeof archive === 'object' && !Array.isArray(archive) ? archive : {}).filter(([, key]) => typeof key === 'string'));

async function statOrNull(path) {
  try {
    return await stat(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

// Reads the binary store. Returns { state, store }: 'missing' (no index file),
// 'invalid' (foreign provider or corrupt; a note says why, the store is empty),
// or 'ok'.
export async function readBinaryStore(base, providerKey, notes) {
  const paths = storePaths(base);
  const indexStat = await statOrNull(paths.idx);
  if (!indexStat) return { state: 'missing', store: emptyStore() };
  try {
    const vecStat = await statOrNull(paths.vec);
    if (!vecStat) throw new CorruptStore('vector file is missing');
    const signature = `${providerKey}|${indexStat.mtimeMs}:${indexStat.size}|${vecStat.mtimeMs}:${vecStat.size}`;
    const hit = memo.get(paths.idx);
    if (hit?.signature === signature) return { state: 'ok', store: hit.store };

    const index = parseIndex(await readFile(paths.idx, 'utf8'), providerKey);
    if (!index) {
      notes.push('embedding cache has a different format, provider, or model; recomputing');
      return { state: 'invalid', store: emptyStore() };
    }
    const buffer = await readFile(paths.vec);
    checkHeader(buffer, index.dim, index.generation);
    if (buffer.length < HEADER_BYTES + index.rows * index.dim * FLOAT_BYTES) throw new CorruptStore('vector file is shorter than the index says');
    const vectors = new Map();
    for (const [key, row] of Object.entries(index.slots)) {
      if (!Number.isInteger(row) || row < 0 || row >= index.rows) throw new CorruptStore('index points past the vector file');
      vectors.set(key, floatsAt(buffer, HEADER_BYTES + row * index.dim * FLOAT_BYTES, index.dim));
    }
    const store = { vectors, archive: archiveMap(index.archive) };
    memo.set(paths.idx, { signature, store });
    return { state: 'ok', store };
  } catch (error) {
    if (!(error instanceof CorruptStore)) throw error;
    notes.push(`embedding cache is corrupt (${error.message}); recomputing`);
    return { state: 'invalid', store: emptyStore() };
  }
}

// The writable state of the store under the lock: the index and the vector
// file's bytes when both are valid for `providerKey`, else null (a missing,
// foreign, or corrupt store is replaced).
async function loadForWrite(paths, providerKey) {
  try {
    const text = await readFile(paths.idx, 'utf8');
    const index = parseIndex(text, providerKey);
    if (!index) return null;
    const handle = await open(paths.vec, 'r');
    try {
      const header = Buffer.alloc(HEADER_BYTES);
      await handle.read(header, 0, HEADER_BYTES, 0);
      checkHeader(header, index.dim, index.generation);
      const { size } = await handle.stat();
      if (size < HEADER_BYTES + index.rows * index.dim * FLOAT_BYTES) throw new CorruptStore('vector file is shorter than the index says');
    } finally {
      await handle.close();
    }
    return index;
  } catch (error) {
    if (error instanceof CorruptStore || error.code === 'ENOENT') return null;
    throw error;
  }
}

const byKey = ([left], [right]) => (left < right ? -1 : left > right ? 1 : 0);

async function writeIndex(paths, providerKey, state) {
  const { dim, generation, rows, garbage, slots, archive } = state;
  const body = {
    schema: STORE_SCHEMA,
    provider: providerKey,
    dim,
    generation,
    rows,
    garbage,
    slots: Object.fromEntries([...slots].sort(byKey)),
    ...(archive.size > 0 ? { archive: Object.fromEntries([...archive].sort(byKey)) } : {}),
  };
  await atomicWriteFile(paths.idx, `${JSON.stringify(body)}\n`, { fsync: false });
}

// Writes a whole new vector file (reset or compaction): `rowsByKey` is the live
// vectors in row order. Returns the slots for the new numbering.
async function rewriteStore(paths, providerKey, { dim, rowsByKey, archive }) {
  const generation = randomInt(1, 0xffffffff);
  const body = Buffer.concat([encodeHeader(dim, generation), encodeRows(rowsByKey.map(([, row]) => row), dim)]);
  await atomicWriteFile(paths.vec, body, { fsync: false });
  const slots = new Map(rowsByKey.map(([key], row) => [key, row]));
  await writeIndex(paths, providerKey, { dim, generation, rows: rowsByKey.length, garbage: 0, slots, archive });
  writeStats.rewrites += 1;
}

// Truncates the vector file to the index's row count (dropping a torn append)
// and appends `newRows`.
async function appendRows(paths, index, newRows) {
  const handle = await open(paths.vec, 'r+');
  try {
    const end = HEADER_BYTES + index.rows * index.dim * FLOAT_BYTES;
    await handle.truncate(end);
    await handle.write(encodeRows(newRows, index.dim), 0, newRows.length * index.dim * FLOAT_BYTES, end);
  } finally {
    await handle.close();
  }
  writeStats.appends += 1;
}

// The live rows of an existing store as [key, Float32Array] in row order.
async function liveRows(paths, index) {
  const buffer = await readFile(paths.vec);
  return [...Object.entries(index.slots)]
    .sort(([, left], [, right]) => left - right)
    .map(([key, row]) => [key, floatsAt(buffer, HEADER_BYTES + row * index.dim * FLOAT_BYTES, index.dim)]);
}

// Merges `entries` (Map key -> vector) into the store under the lock the caller
// holds. Options:
//   archive   Map chunk id -> entry key replacing the archive map (default: keep)
//   keep      Set of entry keys; past `maxEntries` only these and the archive's
//             vectors survive
//   compact   compact even when garbage is under half the rows
// Returns { pruned, dropped }: archive vectors dropped because their chunk left
// the map, and entries refused for a different dimension.
export async function updateBinaryStore(base, providerKey, entries, { archive = null, keep = null, maxEntries = Infinity, compact = false } = {}) {
  const paths = storePaths(base);
  const existing = await loadForWrite(paths, providerKey);
  const slots = new Map(existing ? Object.entries(existing.slots) : []);
  const currentArchive = existing ? archiveMap(existing.archive) : new Map();
  const nextArchive = archive ?? currentArchive;
  const dim = existing?.dim ?? [...entries.values()].find((vector) => vector.length > 0)?.length ?? 0;

  // Entries of another dimension cannot share the file; they are recomputed.
  const usable = new Map([...entries].filter(([, vector]) => vector.length === dim && dim > 0));
  const dropped = entries.size - usable.size;

  const dead = new Set();
  let pruned = 0;
  if (archive) {
    const live = new Set(archive.values());
    for (const key of new Set(currentArchive.values())) {
      if (!live.has(key) && slots.has(key)) {
        dead.add(key);
        pruned += 1;
      }
    }
  }
  const added = new Map([...usable].filter(([key]) => !slots.has(key)));
  const archiveKeys = new Set(nextArchive.values());
  const total = slots.size - dead.size + added.size;
  if (keep && total > maxEntries) {
    const survives = (key) => keep.has(key) || archiveKeys.has(key);
    for (const key of slots.keys()) if (!dead.has(key) && !survives(key)) dead.add(key);
    for (const key of [...added.keys()]) if (!survives(key)) added.delete(key);
  }

  const archiveChanged = archive !== null && !(archive.size === currentArchive.size && [...archive].every(([id, key]) => currentArchive.get(id) === key));
  if (dim === 0) return { pruned, dropped };
  if (existing && dead.size === 0 && added.size === 0 && !archiveChanged && !compact) return { pruned, dropped };
  if (!existing && added.size === 0 && nextArchive.size === 0) return { pruned, dropped };

  // A new or replaced store starts from nothing; so does a compaction.
  const garbage = (existing?.garbage ?? 0) + dead.size;
  const rowsAfter = (existing?.rows ?? 0) + added.size;
  const mustRewrite = !existing || garbage * 2 > rowsAfter || (compact && garbage > 0);
  if (mustRewrite) {
    const kept = existing ? (await liveRows(paths, existing)).filter(([key]) => !dead.has(key)) : [];
    await rewriteStore(paths, providerKey, { dim, rowsByKey: [...kept, ...added], archive: nextArchive });
    return { pruned, dropped };
  }
  for (const key of dead) slots.delete(key);
  let row = existing.rows;
  for (const key of added.keys()) {
    slots.set(key, row);
    row += 1;
  }
  if (added.size > 0) await appendRows(paths, existing, [...added.values()]);
  await writeIndex(paths, providerKey, { dim, generation: existing.generation, rows: row, garbage, slots, archive: nextArchive });
  return { pruned, dropped };
}

// Writes a brand-new store from a Map key -> vector of one dimension (used by
// the JSON migration). Throws when the vectors are ragged or not numeric.
export async function createBinaryStore(base, providerKey, vectors, archive) {
  const rows = [...vectors].sort(byKey);
  const dim = rows[0]?.[1]?.length ?? 0;
  for (const [key, vector] of rows) {
    if (!Array.isArray(vector) || vector.length !== dim || !vector.every(Number.isFinite)) throw new Error(`vector ${key.slice(0, 8)} is not ${dim} numbers`);
  }
  if (rows.length === 0) throw new Error('no vectors to convert');
  await rewriteStore(storePaths(base), providerKey, { dim, rowsByKey: rows, archive });
}
