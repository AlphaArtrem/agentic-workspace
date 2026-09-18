import { appendFile, mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { MEMORY_LAYOUT, MEMORY_SCHEMA_VERSION } from './schema.mjs';
import { validateAppendRecords, validateMemoryRecords } from './validate.mjs';
import { renderDefaultPolicyFile } from './policy.mjs';

function layoutPath(root, key) {
  return join(root, ...MEMORY_LAYOUT[key]);
}

async function pathExists(path) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

export function memoryPaths(root = process.cwd()) {
  const projectRoot = resolve(root);
  return {
    root: projectRoot,
    dir: layoutPath(projectRoot, 'dir'),
    events: layoutPath(projectRoot, 'events'),
    inbox: layoutPath(projectRoot, 'inbox'),
    freshness: layoutPath(projectRoot, 'freshness'),
    schemasLock: layoutPath(projectRoot, 'schemasLock'),
    policy: layoutPath(projectRoot, 'policy'),
    projections: layoutPath(projectRoot, 'projections'),
    cache: layoutPath(projectRoot, 'cache'),
    index: layoutPath(projectRoot, 'index'),
  };
}

export async function initMemoryProject(root = process.cwd(), { now = new Date() } = {}) {
  const paths = memoryPaths(root);

  await mkdir(paths.dir, { recursive: true });
  await mkdir(paths.projections, { recursive: true });
  await mkdir(paths.cache, { recursive: true });

  for (const file of [paths.events, paths.inbox]) {
    const handle = await open(file, 'a');
    await handle.close();
  }

  if (!await pathExists(paths.schemasLock)) {
    await writeFile(
      paths.schemasLock,
      `${JSON.stringify({
        schemas: [{ name: 'event', version: MEMORY_SCHEMA_VERSION }],
        created_at: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
      }, null, 2)}\n`,
      'utf8',
    );
  }

  // Never overwrite a project's policy, including an older comment-only file
  // (which the policy loader reads as the default policy).
  if (!await pathExists(paths.policy)) {
    try {
      await writeFile(paths.policy, renderDefaultPolicyFile(), { encoding: 'utf8', flag: 'wx' });
    } catch (error) {
      // Another process created it between the check and the write; keep theirs.
      if (error.code !== 'EEXIST') throw error;
    }
  }

  return paths;
}

export function parseJsonl(contents, { source = 'events.jsonl' } = {}) {
  const records = [];
  const diagnostics = [];
  const lines = contents.split(/\r?\n/);

  lines.forEach((line, index) => {
    if (line.trim() === '') return;

    try {
      records.push(JSON.parse(line));
    } catch (error) {
      diagnostics.push({
        code: 'ledger.malformed_jsonl',
        path: `${source}:${index + 1}`,
        message: error.message,
      });
    }
  });

  return { records, diagnostics };
}

// Reads one JSONL file of memory records. A missing file is empty, unless
// `required`, which reports `ledger.missing` (the project ledger must exist;
// a shared store's files appear on first write).
export async function readJsonlFile(filePath, { required = false } = {}) {
  const source = relative(process.cwd(), filePath) || filePath;
  if (!await pathExists(filePath)) {
    if (!required) return { records: [], diagnostics: [] };
    return {
      records: [],
      diagnostics: [{
        code: 'ledger.missing',
        path: source,
        message: 'memory ledger does not exist; run aw-memory init first',
      }],
    };
  }

  const contents = await readFile(filePath, 'utf8');
  return parseJsonl(contents, { source });
}

export async function readMemoryLedger(root = process.cwd()) {
  return readJsonlFile(memoryPaths(root).events, { required: true });
}

export async function readMemoryInbox(root = process.cwd()) {
  return readJsonlFile(memoryPaths(root).inbox);
}

export async function readMemoryCorpus(root = process.cwd()) {
  const [ledger, inbox] = await Promise.all([
    readMemoryLedger(root),
    readMemoryInbox(root),
  ]);

  return {
    records: [...ledger.records, ...inbox.records],
    diagnostics: [...ledger.diagnostics, ...inbox.diagnostics],
  };
}

export async function readMemoryInput(filePath) {
  const contents = await readFile(filePath, 'utf8');
  const trimmed = contents.trim();

  if (trimmed === '') return [];

  if (trimmed.startsWith('{')) return [JSON.parse(trimmed)];
  if (trimmed.startsWith('[')) return JSON.parse(trimmed);

  const parsed = parseJsonl(contents, { source: filePath });
  if (parsed.diagnostics.length > 0) {
    const error = new Error(parsed.diagnostics.map((item) => item.message).join('\n'));
    error.diagnostics = parsed.diagnostics;
    throw error;
  }
  return parsed.records;
}

export async function writeJsonlRecords(filePath, records) {
  const contents = records.length > 0
    ? `${records.map((record) => JSON.stringify(record)).join('\n')}\n`
    : '';
  await writeFile(filePath, contents, 'utf8');
}

async function fileEndsWithNewline(filePath) {
  const contents = await readFile(filePath, 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  return contents.length === 0 || contents.endsWith('\n');
}

// Appends records to a JSONL file without touching existing lines.
export async function appendJsonlRecords(filePath, records) {
  if (records.length === 0) return;
  const prefix = await fileEndsWithNewline(filePath) ? '' : '\n';
  const contents = `${prefix}${records.map((record) => JSON.stringify(record)).join('\n')}\n`;
  await appendFile(filePath, contents, 'utf8');
}

// Replaces whole lines for the given record ids and appends new records in one
// atomic write (temp file + rename). Lines for every other record are kept
// byte-for-byte. This exists only for supersession backlinks, which the record
// contract stores on the replaced record itself; see project-memory-model.md.
export async function replaceAndAppendJsonlRecords(filePath, replacements, appended = []) {
  const contents = await readFile(filePath, 'utf8');
  const pending = new Map(replacements);
  const lines = contents.split(/\r?\n/).filter((line) => line.trim() !== '').map((line) => {
    const id = JSON.parse(line).id;
    if (!pending.has(id)) return line;
    const replacement = pending.get(id);
    pending.delete(id);
    return JSON.stringify(replacement);
  });

  if (pending.size > 0) {
    throw new Error(`cannot replace missing ledger record(s): ${[...pending.keys()].join(', ')}`);
  }

  const output = [...lines, ...appended.map((record) => JSON.stringify(record))];
  const tempPath = `${filePath}.tmp`;
  try {
    await writeFile(tempPath, output.length > 0 ? `${output.join('\n')}\n` : '', 'utf8');
    await rename(tempPath, filePath);
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  }
}

export async function appendMemoryRecords(root, records) {
  const paths = await initMemoryProject(root);
  const ledger = await readMemoryLedger(root);

  if (ledger.diagnostics.length > 0) {
    return { appended: 0, diagnostics: ledger.diagnostics };
  }

  const existingDiagnostics = validateMemoryRecords(ledger.records);
  if (existingDiagnostics.length > 0) {
    return { appended: 0, diagnostics: existingDiagnostics };
  }

  const diagnostics = validateAppendRecords(ledger.records, records);
  if (diagnostics.length > 0) {
    return { appended: 0, diagnostics };
  }

  await appendJsonlRecords(paths.events, records);

  return { appended: records.length, diagnostics: [] };
}

export async function appendInboxRecords(root, records) {
  const paths = await initMemoryProject(root);
  if (records.length === 0) return { appended: 0, diagnostics: [] };

  const corpus = await readMemoryCorpus(root);

  if (corpus.diagnostics.length > 0) {
    return { appended: 0, diagnostics: corpus.diagnostics };
  }

  const diagnostics = validateMemoryRecords([...corpus.records, ...records], {
    requireSupersessionBacklinks: false,
    requireSupersededStatus: false,
  });
  if (diagnostics.length > 0) {
    return { appended: 0, diagnostics };
  }

  await appendJsonlRecords(paths.inbox, records);

  return { appended: records.length, diagnostics: [] };
}
