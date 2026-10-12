// Project stage and session handoff: two light record kinds that pass "where
// are we" and "what is next" between sessions. They are written by dedicated
// commands, accepted at once (reviewed_by auto, never in the inbox), and
// latest-wins: each write supersedes the previous current record of its type
// through the ledger's own supersession links. The text is redacted first.
import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';
import { MEMORY_SCHEMA_VERSION } from './schema.mjs';
import { redactSecrets } from './redaction.mjs';
import { validateMemoryRecords } from './validate.mjs';
import { appendText, parseJsonl, replaceJsonlLines } from './jsonl.mjs';
import { stableMemoryId } from './importers/common.mjs';
import { commitJournaled } from './journal.mjs';
import { initMemoryProject, memoryPaths } from './store.mjs';
import { withMemoryLock } from './write-layer.mjs';
import { readFile } from 'node:fs/promises';

const execFile = promisify(execFileCallback);

export const STAGE_MAX_CHARS = 500;
export const HANDOFF_MAX_CHARS = 6000;
export const HANDOFF_MAX_LINES = 80;

const KINDS = Object.freeze({
  state: { subject: 'project stage', command: 'stage', prefix: 'stage' },
  handoff: { subject: 'session handoff', command: 'handoff', prefix: 'handoff' },
});

function timestamp(now) {
  return now.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

// Returns the trimmed text, or throws an Error naming the limit that failed.
export function checkStageText(text) {
  const value = String(text ?? '').trim();
  if (value === '') throw new Error('stage text must not be empty');
  if (value.length > STAGE_MAX_CHARS) throw new Error(`stage text is ${value.length} characters; the limit is ${STAGE_MAX_CHARS}`);
  return value;
}

export function checkHandoffText(text) {
  const value = String(text ?? '').trim();
  if (value === '') throw new Error('handoff text must not be empty');
  if (value.length > HANDOFF_MAX_CHARS) throw new Error(`handoff text is ${value.length} characters; the limit is ${HANDOFF_MAX_CHARS}`);
  const lines = value.split(/\r?\n/).length;
  if (lines > HANDOFF_MAX_LINES) throw new Error(`handoff text is ${lines} lines; the limit is ${HANDOFF_MAX_LINES}`);
  return value;
}

async function gitShortSha(root) {
  try {
    const { stdout } = await execFile('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, timeout: 5000 });
    return stdout.trim() || null;
  } catch {
    // Not a git repository (or no commits yet): provenance simply has no sha.
    return null;
  }
}

// The latest accepted record of `type` in one pass over the ledger text.
// Later lines win; a record with superseded_by links is never current.
async function readCurrent(root, type, paths) {
  let text = '';
  try {
    text = await readFile(paths.events, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return { text, ...pickCurrent(text, type) };
}

function pickCurrent(text, type) {
  const parsed = parseJsonl(text);
  let current = null;
  for (const record of parsed.records) {
    if (record.type === type && record.status === 'accepted' && (record.superseded_by ?? []).length === 0) current = record;
  }
  return { current, records: parsed.records, diagnostics: parsed.diagnostics };
}

function summarize(record) {
  return record ? { id: record.id, text: record.statement, created_at: record.created_at } : null;
}

async function currentOf(root, type) {
  const { current } = await readCurrent(root, type, memoryPaths(root));
  return summarize(current);
}

// { id, text, created_at } of the current stage, or null.
export function currentStage(root) {
  return currentOf(root, 'state');
}

// { id, text, created_at } of the current handoff, or null.
export function currentHandoff(root) {
  return currentOf(root, 'handoff');
}

function buildRecord(kind, text, { now, sha, previous }) {
  const at = timestamp(now);
  const info = KINDS[kind];
  return {
    schema_version: MEMORY_SCHEMA_VERSION,
    id: stableMemoryId(info.prefix, [text, at, previous?.id ?? '']),
    type: kind,
    scope: 'project',
    subject: info.subject,
    statement: text,
    status: 'accepted',
    valid_from: at,
    valid_until: null,
    supersedes: previous ? [previous.id] : [],
    superseded_by: [],
    evidence: [{ kind: 'conversation', ref: `cli: aw-memory ${info.command}${sha ? ` @ ${sha}` : ''}`, observed_at: at }],
    confidence: 'high',
    review: { state: 'reviewed', reviewed_by: 'auto', reviewed_at: at },
    tags: [info.command],
    created_by: 'agent',
    created_at: at,
  };
}

// Records `text` as the current stage or handoff. Returns
// { changed, record: {id,text,created_at}, superseded } or { ok:false, diagnostics }.
// An identical text is a no-op (changed: false).
export async function writeStageOrHandoff(root, kind, rawText, { now = new Date() } = {}) {
  const text = redactSecrets(kind === 'state' ? checkStageText(rawText) : checkHandoffText(rawText));
  const paths = await initMemoryProject(root);
  const sha = await gitShortSha(root);

  return withMemoryLock(root, async () => {
    const { text: ledgerText, current, records, diagnostics } = await readCurrent(root, kind, paths);
    if (diagnostics.length > 0) return { ok: false, diagnostics };
    if (current && current.statement === text) return { ok: true, changed: false, record: summarize(current), superseded: null };

    const record = buildRecord(kind, text, { now, sha, previous: current });
    const replacements = new Map();
    if (current) {
      replacements.set(current.id, {
        ...current,
        status: 'superseded',
        valid_until: current.valid_until ?? (Date.parse(record.valid_from) < Date.parse(current.valid_from ?? '') ? current.valid_from : record.valid_from),
        superseded_by: [...new Set([...(current.superseded_by ?? []), record.id])],
      });
    }

    const next = [...records.map((item) => replacements.get(item.id) ?? item), record];
    const errors = validateMemoryRecords(next);
    if (errors.length > 0) return { ok: false, diagnostics: errors };

    const step = replacements.size > 0
      ? { path: paths.events, contents: replaceJsonlLines(ledgerText, replacements, [record]) }
      : { path: paths.events, append: appendText(ledgerText, [record]) };
    await commitJournaled(paths.cache, 'stage-handoff', [step]);
    return { ok: true, changed: true, record: summarize(record), superseded: current?.id ?? null };
  }, { purpose: `${KINDS[kind].command} write` });
}
