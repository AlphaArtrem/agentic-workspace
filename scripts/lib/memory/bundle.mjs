// Portable memory bundles for moving project memory between checkouts or
// projects. A bundle is a directory:
//
//   <bundle>/
//     manifest.json      format, schema version, created_at, and per-file sha256
//     events.jsonl       byte-for-byte copy of the ledger
//     inbox.jsonl        byte-for-byte copy of the review queue (when present)
//     policy.yaml        project policy (when present)
//     schemas.lock.json  schema lock (when present)
//
// cache/ (SQLite index, embeddings) and projections/ are never exported; they
// are regenerated from the ledger. Checksums detect corruption and accidental
// edits. They are not signatures: anyone who can edit the files can also edit
// the manifest.
//
// Import verifies every checksum and validates the bundle on its own and
// merged with the target before writing anything. It never overwrites or
// rewrites an existing record: any id already in the target refuses the whole
// import. Into an empty target the ledger and inbox are written byte-for-byte;
// into a compatible non-empty target the bundle lines are appended.
import { createHash } from 'node:crypto';
import { appendFile, lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { MEMORY_SCHEMA_VERSION } from './schema.mjs';
import { initMemoryProject, memoryPaths, parseJsonl } from './store.mjs';
import { validateMemoryRecords } from './validate.mjs';
import { parsePolicyText, renderDefaultPolicyFile } from './policy.mjs';

export const BUNDLE_FORMAT = 'aw-memory.bundle.v1';
export const BUNDLE_MANIFEST = 'manifest.json';

// Bundle file name -> memoryPaths key. Nothing else is read from a bundle.
export const BUNDLE_FILES = Object.freeze({
  'events.jsonl': 'events',
  'inbox.jsonl': 'inbox',
  'policy.yaml': 'policy',
  'schemas.lock.json': 'schemasLock',
});

export const BUNDLE_LIMITS = Object.freeze({ bytes: 64 * 1024 * 1024 });

function diagnostic(code, path, message) {
  return { code, path, message };
}

function failure(diagnostics) {
  return { ok: false, diagnostics };
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function isInside(parent, target) {
  const rel = relative(parent, target);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}

async function readIfExists(path) {
  try {
    return await readFile(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function lstatOrNull(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function countJsonlRecords(text) {
  return text.split(/\r?\n/).filter((line) => line.trim() !== '').length;
}

// Writes a file through a temp file and a rename, so a reader never sees a
// half-written ledger.
async function writeAtomically(path, contents) {
  const tempPath = `${path}.aw-memory-import.tmp`;
  try {
    await writeFile(tempPath, contents, { flag: 'wx' });
    await rename(tempPath, path);
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Export

// Copies the memory files into a new or empty directory and writes the
// manifest last, so a bundle without a manifest is visibly incomplete. The
// caller validates the memory before exporting.
export async function writeMemoryBundle(root, outDir, { now = new Date() } = {}) {
  const paths = memoryPaths(root);
  const target = resolve(outDir);
  if (isInside(paths.dir, target)) {
    return failure([diagnostic('export.inside_memory', outDir, 'the bundle directory must be outside .aw/memory')]);
  }

  const existing = await lstatOrNull(target);
  if (existing && (!existing.isDirectory() || (await readdir(target)).length > 0)) {
    return failure([diagnostic('export.exists', outDir, 'the bundle directory must not exist or must be empty')]);
  }
  await mkdir(target, { recursive: true });

  const files = [];
  for (const [name, key] of Object.entries(BUNDLE_FILES)) {
    const contents = await readIfExists(paths[key]);
    if (contents === null) continue;
    await writeFile(join(target, name), contents, { flag: 'wx' });
    const entry = { path: name, bytes: contents.length, sha256: sha256(contents) };
    if (name.endsWith('.jsonl')) entry.records = countJsonlRecords(contents.toString('utf8'));
    files.push(entry);
  }
  files.sort((left, right) => (left.path < right.path ? -1 : Number(left.path > right.path)));

  const manifest = {
    format: BUNDLE_FORMAT,
    schema_version: MEMORY_SCHEMA_VERSION,
    created_at: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    excluded: ['cache/', 'projections/'],
    files,
  };
  await writeFile(join(target, BUNDLE_MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
  return { ok: true, path: target, manifest };
}

// ---------------------------------------------------------------------------
// Import

function checkManifest(manifest) {
  const diagnostics = [];
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return [diagnostic('bundle.manifest', BUNDLE_MANIFEST, 'must be a JSON object')];
  }
  if (manifest.format !== BUNDLE_FORMAT) diagnostics.push(diagnostic('bundle.format', `${BUNDLE_MANIFEST}.format`, `must be ${BUNDLE_FORMAT}`));
  if (manifest.schema_version !== MEMORY_SCHEMA_VERSION) {
    diagnostics.push(diagnostic('bundle.schema_version', `${BUNDLE_MANIFEST}.schema_version`, `must be ${MEMORY_SCHEMA_VERSION}`));
  }
  if (!Array.isArray(manifest.files)) {
    diagnostics.push(diagnostic('bundle.manifest', `${BUNDLE_MANIFEST}.files`, 'must be an array'));
    return diagnostics;
  }
  const seen = new Set();
  manifest.files.forEach((entry, index) => {
    const path = `${BUNDLE_MANIFEST}.files[${index}]`;
    if (entry === null || typeof entry !== 'object' || !Object.hasOwn(BUNDLE_FILES, entry.path)) {
      diagnostics.push(diagnostic('bundle.file', path, `path must be one of: ${Object.keys(BUNDLE_FILES).join(', ')}`));
      return;
    }
    if (seen.has(entry.path)) diagnostics.push(diagnostic('bundle.file', path, `duplicates ${entry.path}`));
    seen.add(entry.path);
    if (typeof entry.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(entry.sha256)) diagnostics.push(diagnostic('bundle.file', `${path}.sha256`, 'must be a hex sha256 digest'));
    if (!Number.isInteger(entry.bytes) || entry.bytes < 0 || entry.bytes > BUNDLE_LIMITS.bytes) {
      diagnostics.push(diagnostic('bundle.file', `${path}.bytes`, `must be an integer from 0 to ${BUNDLE_LIMITS.bytes}`));
    }
  });
  if (!seen.has('events.jsonl')) diagnostics.push(diagnostic('bundle.file', `${BUNDLE_MANIFEST}.files`, 'must include events.jsonl'));
  return diagnostics;
}

// Reads the manifest and every listed file, verifying sizes and checksums.
// Symlinks and non-regular files are refused, so a bundle cannot point the
// importer at a file outside it.
export async function readMemoryBundle(bundleDir) {
  const dir = resolve(bundleDir);
  const manifestPath = join(dir, BUNDLE_MANIFEST);
  const manifestStat = await lstatOrNull(manifestPath);
  if (!manifestStat || !manifestStat.isFile()) {
    return failure([diagnostic('bundle.missing', bundleDir, `is not a memory bundle (no regular ${BUNDLE_MANIFEST})`)]);
  }

  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch (error) {
    return failure([diagnostic('bundle.manifest', BUNDLE_MANIFEST, `is not valid JSON (${error.message})`)]);
  }
  const manifestIssues = checkManifest(manifest);
  if (manifestIssues.length > 0) return failure(manifestIssues);

  const files = {};
  const diagnostics = [];
  for (const entry of manifest.files) {
    const path = join(dir, entry.path);
    const info = await lstatOrNull(path);
    if (!info || !info.isFile()) {
      diagnostics.push(diagnostic('bundle.file', entry.path, 'is listed in the manifest but is not a regular file in the bundle'));
      continue;
    }
    if (info.size !== entry.bytes) {
      diagnostics.push(diagnostic('bundle.checksum', entry.path, `size ${info.size} does not match the manifest (${entry.bytes})`));
      continue;
    }
    const contents = await readFile(path);
    if (sha256(contents) !== entry.sha256) {
      diagnostics.push(diagnostic('bundle.checksum', entry.path, 'sha256 does not match the manifest; the bundle was modified or corrupted'));
      continue;
    }
    files[entry.path] = contents.toString('utf8');
  }
  if (diagnostics.length > 0) return failure(diagnostics);
  return { ok: true, manifest, files };
}

function parseBundleJsonl(files, name) {
  const text = files[name] ?? '';
  return { text, ...parseJsonl(text, { source: `bundle:${name}` }) };
}

function checkSchemasLock(text) {
  if (text === undefined) return [];
  try {
    const lock = JSON.parse(text);
    const event = lock?.schemas?.find?.((schema) => schema?.name === 'event');
    if (event?.version === MEMORY_SCHEMA_VERSION) return [];
  } catch (error) {
    return [diagnostic('bundle.schemas_lock', 'schemas.lock.json', `is not valid JSON (${error.message})`)];
  }
  return [diagnostic('bundle.schemas_lock', 'schemas.lock.json', `must lock the event schema at ${MEMORY_SCHEMA_VERSION}`)];
}

// Reads the target's current memory for the compatibility check.
async function readTargetMemory(root) {
  const paths = memoryPaths(root);
  const events = (await readIfExists(paths.events))?.toString('utf8') ?? null;
  const inbox = (await readIfExists(paths.inbox))?.toString('utf8') ?? null;
  const policy = (await readIfExists(paths.policy))?.toString('utf8') ?? null;
  const lockExists = (await readIfExists(paths.schemasLock)) !== null;
  const ledger = parseJsonl(events ?? '', { source: relative(process.cwd(), paths.events) || paths.events });
  const queue = parseJsonl(inbox ?? '', { source: relative(process.cwd(), paths.inbox) || paths.inbox });
  return { paths, events, inbox, policy, lockExists, ledger, queue };
}

function nonEmptyLines(text) {
  return text.split(/\r?\n/).filter((line) => line.trim() !== '');
}

async function appendLines(path, existing, text) {
  const lines = nonEmptyLines(text);
  if (lines.length === 0) return;
  const prefix = existing === null || existing === '' || existing.endsWith('\n') ? '' : '\n';
  await appendFile(path, `${prefix}${lines.join('\n')}\n`, 'utf8');
}

// Validates a bundle against itself and the target, then restores it unless
// `dryRun`. Returns what was (or would be) written per file.
export async function importMemoryBundle(root, bundleDir, { dryRun = false } = {}) {
  const bundle = await readMemoryBundle(bundleDir);
  if (!bundle.ok) return bundle;

  const events = parseBundleJsonl(bundle.files, 'events.jsonl');
  const inbox = parseBundleJsonl(bundle.files, 'inbox.jsonl');
  const parseIssues = [...events.diagnostics, ...inbox.diagnostics, ...checkSchemasLock(bundle.files['schemas.lock.json'])];
  let bundlePolicy = null;
  if (bundle.files['policy.yaml'] !== undefined) {
    const parsed = parsePolicyText(bundle.files['policy.yaml'], { file: 'bundle:policy.yaml' });
    parseIssues.push(...parsed.diagnostics);
    bundlePolicy = bundle.files['policy.yaml'];
  }
  if (parseIssues.length > 0) return failure(parseIssues);

  const ownIssues = [
    ...validateMemoryRecords(events.records, { path: 'bundle:events.jsonl' }),
    ...validateMemoryRecords([...events.records, ...inbox.records], {
      path: 'bundle:corpus',
      requireSupersessionBacklinks: false,
      requireSupersededStatus: false,
    }),
  ];
  if (ownIssues.length > 0) return failure(ownIssues);

  const target = await readTargetMemory(root);
  if (target.ledger.diagnostics.length > 0 || target.queue.diagnostics.length > 0) {
    return failure([...target.ledger.diagnostics, ...target.queue.diagnostics]);
  }
  const existingIds = new Set([...target.ledger.records, ...target.queue.records].map((record) => record.id));
  const clashes = [...events.records, ...inbox.records].map((record) => record.id).filter((id) => existingIds.has(id));
  if (clashes.length > 0) {
    return failure([diagnostic(
      'import.clobber',
      clashes.slice(0, 10).join(', '),
      `${clashes.length} bundle record id(s) already exist in the target; import never overwrites records`,
    )]);
  }

  const mergedIssues = [
    ...validateMemoryRecords([...target.ledger.records, ...events.records], { path: 'merged:events' }),
    ...validateMemoryRecords([...target.ledger.records, ...events.records, ...target.queue.records, ...inbox.records], {
      path: 'merged:corpus',
      requireSupersessionBacklinks: false,
      requireSupersededStatus: false,
    }),
  ];
  if (mergedIssues.length > 0) return failure(mergedIssues);

  // A policy is written only when the target has none or has the untouched
  // default; a customized target policy is kept.
  const targetPolicyIsDefault = target.policy === null || target.policy === renderDefaultPolicyFile();
  const plan = {
    'events.jsonl': target.ledger.records.length === 0 ? 'written' : 'appended',
    'inbox.jsonl': inbox.records.length === 0 ? 'unchanged' : (target.queue.records.length === 0 ? 'written' : 'appended'),
    'policy.yaml': bundlePolicy === null || bundlePolicy === target.policy ? 'unchanged' : (targetPolicyIsDefault ? 'written' : 'kept_existing'),
    'schemas.lock.json': bundle.files['schemas.lock.json'] === undefined || target.lockExists ? 'unchanged' : 'written',
  };
  const counts = { events: events.records.length, inbox: inbox.records.length };
  if (dryRun) return { ok: true, dry_run: true, manifest: bundle.manifest, files: plan, records: counts };

  await initMemoryProject(root);
  const { paths } = target;
  if (plan['events.jsonl'] === 'written') await writeAtomically(paths.events, events.text);
  else await appendLines(paths.events, target.events, events.text);
  if (plan['inbox.jsonl'] === 'written') await writeAtomically(paths.inbox, inbox.text);
  else if (plan['inbox.jsonl'] === 'appended') await appendLines(paths.inbox, target.inbox, inbox.text);
  if (plan['policy.yaml'] === 'written') {
    await rm(paths.policy, { force: true });
    await writeAtomically(paths.policy, bundlePolicy);
  }
  if (plan['schemas.lock.json'] === 'written') {
    await rm(paths.schemasLock, { force: true });
    await writeAtomically(paths.schemasLock, bundle.files['schemas.lock.json']);
  }
  return { ok: true, dry_run: false, manifest: bundle.manifest, files: plan, records: counts };
}
