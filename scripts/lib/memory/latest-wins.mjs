// Latest-wins writes for records the CLI accepts at once (stage, handoff,
// attempt). Under the memory lock: find the current record the new one
// replaces, mark it superseded, append the new one, validate the whole
// ledger, and commit through the journal. Nothing here enters the review
// queue; callers build fully reviewed, accepted records.
import { execFile as execFileCallback } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { validateMemoryRecords } from './validate.mjs';
import { appendText, parseJsonl, replaceJsonlLines } from './jsonl.mjs';
import { commitJournaled } from './journal.mjs';
import { initMemoryProject } from './store.mjs';
import { withMemoryLock } from './write-layer.mjs';

const execFile = promisify(execFileCallback);

// ISO time without milliseconds, the ledger's timestamp form.
export function isoSecond(now) {
  return now.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export async function gitShortSha(root) {
  try {
    const { stdout } = await execFile('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, timeout: 5000 });
    return stdout.trim() || null;
  } catch {
    // Not a git repository (or no commits yet): provenance simply has no sha.
    return null;
  }
}

// The ledger text and its parsed records ('' and [] when there is no ledger yet).
export async function readLedger(eventsPath) {
  let text = '';
  try {
    text = await readFile(eventsPath, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return { text, ...parseJsonl(text) };
}

// True for an accepted record nothing has superseded yet.
export function isCurrent(record) {
  return record.status === 'accepted' && (record.superseded_by ?? []).length === 0;
}

function supersededCopy(current, record) {
  // A replacement dated before the old record (clock skew) closes it at its own start.
  const closesAt = Date.parse(record.valid_from) < Date.parse(current.valid_from ?? '') ? current.valid_from : record.valid_from;
  return {
    ...current,
    status: 'superseded',
    valid_until: current.valid_until ?? closesAt,
    superseded_by: [...new Set([...(current.superseded_by ?? []), record.id])],
  };
}

// findCurrent(records) -> the record the new one replaces, or null.
// isUnchanged(current) -> true when writing would repeat it (a no-op).
// build(current) -> the new accepted record (with supersedes set by the caller).
// Returns { ok, changed: false, current } | { ok, changed: true, record, superseded }
// | { ok: false, diagnostics }.
export async function writeLatestWins(root, { purpose, journal, findCurrent, isUnchanged, build }) {
  const paths = await initMemoryProject(root);
  return withMemoryLock(root, async () => {
    const { text, records, diagnostics } = await readLedger(paths.events);
    if (diagnostics.length > 0) return { ok: false, diagnostics };
    const current = findCurrent(records);
    if (current && isUnchanged(current)) return { ok: true, changed: false, current };

    const record = build(current);
    const replacements = new Map();
    if (current) replacements.set(current.id, supersededCopy(current, record));

    const next = [...records.map((item) => replacements.get(item.id) ?? item), record];
    const errors = validateMemoryRecords(next);
    if (errors.length > 0) return { ok: false, diagnostics: errors };

    const step = replacements.size > 0
      ? { path: paths.events, contents: replaceJsonlLines(text, replacements, [record]) }
      : { path: paths.events, append: appendText(text, [record]) };
    await commitJournaled(paths.cache, journal, [step]);
    return { ok: true, changed: true, record, superseded: current?.id ?? null };
  }, { purpose });
}
