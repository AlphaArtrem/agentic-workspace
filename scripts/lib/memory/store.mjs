import { mkdir, open, readFile, stat, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { MEMORY_LAYOUT, MEMORY_SCHEMA_VERSION } from './schema.mjs';
import { validateAppendRecords, validateMemoryRecords } from './validate.mjs';
import { heuristicRedactionNote, scrubHeuristicSecrets } from './redaction.mjs';
import { renderDefaultPolicyFile } from './policy.mjs';
import { ensureShim } from './hook-install.mjs';
import { appendDurably, atomicWriteFile } from './atomic-file.mjs';
import { commitJournaled, JOURNAL_FILENAME } from './journal.mjs';
import { appendText, parseJsonl, parseMemoryInput, pathExists, readJsonlFile, renderJsonl } from './jsonl.mjs';
import { projectWriteTarget, recoverPendingWrites, spoolInboxRecords, withMemoryLock, WRITE_LIMITS } from './write-layer.mjs';

export { parseJsonl, parseMemoryInput, readJsonlFile } from './jsonl.mjs';

function layoutPath(root, key) {
  return join(root, ...MEMORY_LAYOUT[key]);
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
    try {
      await writeFile(
        paths.schemasLock,
        `${JSON.stringify({
          schemas: [{ name: 'event', version: MEMORY_SCHEMA_VERSION }],
          created_at: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
        }, null, 2)}\n`,
        { encoding: 'utf8', flag: 'wx' },
      );
    } catch (error) {
      // Another process created it between the check and the write; keep theirs.
      if (error.code !== 'EEXIST') throw error;
    }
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

  // Generated files are ignored in every clone by their own `.gitignore`, so
  // the project's .gitignore never needs editing. The shim lets agents run
  // aw-memory here without a PATH entry.
  for (const dir of [paths.cache, join(paths.root, '.aw', 'bin')]) {
    await mkdir(dir, { recursive: true });
    const ignore = join(dir, '.gitignore');
    if (!await pathExists(ignore)) await writeFile(ignore, '*\n', 'utf8');
  }
  await ensureShim(paths.root);

  return paths;
}

export async function readMemoryLedger(root = process.cwd()) {
  return readJsonlFile(memoryPaths(root).events, { required: true });
}

export async function readMemoryInbox(root = process.cwd()) {
  return readJsonlFile(memoryPaths(root).inbox);
}

async function fileSignature(path) {
  try {
    const info = await stat(path);
    return `${info.ino}:${info.size}:${info.mtimeMs}`;
  } catch (error) {
    if (error.code === 'ENOENT') return 'missing';
    throw error;
  }
}

const SNAPSHOT_ATTEMPTS = 40;
const SNAPSHOT_RETRY_MS = 5;

async function corpusSignature(paths) {
  return [
    await fileSignature(paths.events),
    await fileSignature(paths.inbox),
    await fileSignature(join(paths.cache, JOURNAL_FILENAME)),
  ];
}

// Reads the ledger and the inbox as one consistent snapshot without taking
// the memory lock. A review appends to the ledger and then rewrites the inbox
// under a journal (journal.mjs), so a reader in between would see the
// candidate in both files. The read is repeated while a journal exists or
// either file changed underneath it; a journal that stays (a writer crashed)
// is recovered through the lock before the last read.
export async function readMemoryCorpus(root = process.cwd(), { recover = true } = {}) {
  const paths = memoryPaths(root);
  let ledger;
  let inbox;
  for (let attempt = 0; ; attempt += 1) {
    const before = await corpusSignature(paths);
    ledger = await readMemoryLedger(root);
    inbox = await readMemoryInbox(root);
    const after = await corpusSignature(paths);
    if (!recover && (before[2] !== 'missing' || after[2] !== 'missing')) {
      throw new Error('project memory has a pending journal');
    }
    const settled = before.join('|') === after.join('|') && after[2] === 'missing';
    if (settled) break;
    if (attempt === SNAPSHOT_ATTEMPTS) {
      if (recover && after[2] !== 'missing' && (await recoverPendingWrites(root)).length > 0) {
        ledger = await readMemoryLedger(root);
        inbox = await readMemoryInbox(root);
      }
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, SNAPSHOT_RETRY_MS));
  }

  return {
    records: [...ledger.records, ...inbox.records],
    diagnostics: [...ledger.diagnostics, ...inbox.diagnostics],
  };
}

export async function readMemoryInput(filePath) {
  return parseMemoryInput(await readFile(filePath, 'utf8'), { source: filePath });
}

// Replaces a JSONL file atomically. The caller holds the memory lock.
export async function writeJsonlRecords(filePath, records) {
  await atomicWriteFile(filePath, renderJsonl(records));
}

async function readTextOrEmpty(filePath) {
  try {
    return await readFile(filePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}

// Appends records to a JSONL file without touching existing lines, in one
// write call. The caller holds the lock of the store the file belongs to.
export async function appendJsonlRecords(filePath, records) {
  if (records.length === 0) return;
  await appendDurably(filePath, appendText(await readTextOrEmpty(filePath), records));
}

// Appends accepted records to events.jsonl after validating the whole ledger,
// all inside the memory lock, through the journal (a crash never leaves half
// a line behind).
export async function appendMemoryRecords(root, input) {
  const { records, notes } = Array.isArray(input) ? scrubNewRecords(input) : { records: input, notes: [] };
  const paths = await initMemoryProject(root);
  return withMemoryLock(root, async () => {
    const text = await readTextOrEmpty(paths.events);
    const ledger = parseJsonl(text, { source: relative(process.cwd(), paths.events) || paths.events });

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

    await commitJournaled(paths.cache, 'append', [{ path: paths.events, append: appendText(text, records) }]);
    return { appended: records.length, diagnostics: [], warnings: notes };
  }, { purpose: 'append' });
}

// Appends candidates to inbox.jsonl, validated with the ledger and inbox read
// inside the memory lock. Options:
// - skipExisting: drop records whose id is already in the ledger or inbox
//   (importers and hook captures, which may race with another capture of the
//   same item); `skipped` counts them.
// - onBusy: 'wait' (default) waits up to waitMs and then throws; 'spool'
//   (hooks) waits up to waitMs (default WRITE_LIMITS.hookLockWaitMs) and then
//   writes the records to the spool, which the next lock holder drains.
export async function appendInboxRecords(root, input, { skipExisting = false, onBusy = 'wait', waitMs, recover = true } = {}) {
  const { records, notes } = scrubNewRecords(input);
  const paths = await initMemoryProject(root);
  if (records.length === 0) return { appended: 0, skipped: 0, spooled: 0, diagnostics: [] };

  const spool = onBusy === 'spool';
  return withMemoryLock(root, async () => {
    const corpus = await readMemoryCorpus(root, { recover });

    if (corpus.diagnostics.length > 0) {
      return { appended: 0, skipped: 0, spooled: 0, diagnostics: corpus.diagnostics };
    }

    const existingIds = new Set(corpus.records.map((record) => record.id));
    const wanted = skipExisting ? records.filter((record) => !existingIds.has(record.id)) : records;
    const skipped = records.length - wanted.length;
    const diagnostics = validateMemoryRecords([...corpus.records, ...wanted], {
      requireSupersessionBacklinks: false,
      requireSupersededStatus: false,
    });
    if (diagnostics.length > 0) {
      return { appended: 0, skipped, spooled: 0, diagnostics };
    }

    await appendJsonlRecords(paths.inbox, wanted);
    return { appended: wanted.length, skipped, spooled: 0, diagnostics: [], warnings: notes };
  }, {
    purpose: 'inbox append',
    recover,
    waitMs: waitMs ?? (spool ? WRITE_LIMITS.hookLockWaitMs : WRITE_LIMITS.lockWaitMs),
    onBusy: spool
      ? async () => {
        await spoolInboxRecords(projectWriteTarget(root), records);
        return { appended: 0, skipped: 0, spooled: records.length, diagnostics: [] };
      }
      : 'throw',
  });
}

// New text entering the ledger or inbox: guessed secrets (seed phrases, key
// bytes) are redacted, never rejected, and the caller gets a note per record.
// Records already stored are never passed through this.
export function scrubNewRecords(records) {
  const notes = [];
  const scrubbed = records.map((record, index) => {
    const { value, paths } = scrubHeuristicSecrets(record, `$[${index}]`);
    if (paths.length > 0) notes.push(heuristicRedactionNote(paths));
    return value;
  });
  return { records: scrubbed, notes };
}
