import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isLegacyScriptPlaceholder } from '../auto-review-config.mjs';
import {
  candidateRecord,
  isoNow,
  collectFiles,
  firstUsefulLine,
  readProjectFile,
  shortQuote,
  stableMemoryId,
  subjectFromQualifiedPath,
} from './common.mjs';

const SCRIPT_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.sh', '.py', '.rb', '.go']);
const RETIRED_PATTERN = /\b(retired|deprecated|superseded|do not use|legacy)\b/i;
// Environment variables are recognized by explicit runtime lookups or by the
// UPPER_SNAKE_CASE convention (at least one underscore) to avoid tagging words
// such as TODO or JSON.
const ENV_VAR_PATTERNS = Object.freeze([
  /process\.env\.([A-Z][A-Z0-9_]*)/g,
  /process\.env\[['"]([A-Z][A-Z0-9_]*)['"]\]/g,
  /os\.environ(?:\.get\(|\[)['"]([A-Z][A-Z0-9_]*)['"]/g,
  /\$\{?([A-Z][A-Z0-9_]*)\}?/g,
  /\b([A-Z][A-Z0-9]*_[A-Z0-9_]*[A-Z0-9])\b/g,
]);
const DOC_REFERENCE_PATTERN = /(?:^|[\s('"`])((?:[\w.-]+\/)*[\w.-]+\.mdx?)\b/g;
const MAX_ENV_TAGS = 5;
const MAX_OWNING_DOCS = 3;

// What the script says it does: its first comment line after any shebang,
// or null. Comment markers are removed; the text is bounded.
export function scriptDescription(contents) {
  for (const raw of contents.split(/\r?\n/).slice(0, 40)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#!') || /^['"]use strict['"];?$/.test(line)) continue;
    const comment = line.match(/^(?:\/\/+|#+|\/\*+|\*+|"{3}|'{3})\s*(.*?)\s*(?:\*\/)?$/);
    if (!comment) return null;
    const text = comment[1].replace(/("{3}|'{3})$/, '').replace(/^[-=*]+$/, '').trim().replace(/[.:;]+$/, '');
    if (text.length >= 3) return shortQuote(text);
  }
  return null;
}

// How the file is run, from its extension. Shared with script-purpose.mjs, so
// a placeholder described from the file names the same command the importer
// would have recorded.
export function commandFor(file) {
  if (file.endsWith('.sh')) return `bash ${file}`;
  if (file.endsWith('.py')) return `python ${file}`;
  if (file.endsWith('.rb')) return `ruby ${file}`;
  if (file.endsWith('.go')) return `go run ${file}`;
  return `node ${file}`;
}

// Tags must match the schema pattern ^[a-z0-9][a-z0-9-]*$, so LIVE_EXPORT_TOKEN
// becomes env-live-export-token.
export function envVarTag(name) {
  return `env-${name.toLowerCase().replaceAll('_', '-')}`;
}

function envVarNames(contents) {
  const names = new Set();
  for (const pattern of ENV_VAR_PATTERNS) {
    for (const match of contents.matchAll(pattern)) names.add(match[1]);
  }
  return [...names].sort().slice(0, MAX_ENV_TAGS);
}

async function isProjectFile(root, path) {
  const info = await stat(resolve(root, path)).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  return Boolean(info?.isFile());
}

// Owning docs are markdown files the script itself references and that exist
// in the project; they are cited as extra evidence, never trusted as content.
async function owningDocEvidence(root, file, contents, observedAt) {
  const refs = [...new Set([...contents.matchAll(DOC_REFERENCE_PATTERN)].map((match) => match[1]))].sort();
  const evidence = [];
  for (const ref of refs) {
    if (evidence.length >= MAX_OWNING_DOCS) break;
    // Only cite paths inside the project root.
    if (ref.split('/').includes('..')) continue;
    if (!await isProjectFile(root, ref)) continue;
    evidence.push({ kind: 'file', ref, quote: `referenced by ${file}`, observed_at: observedAt });
  }
  return evidence;
}

// Accepted script records still carrying the pre-Phase-20 placeholder
// statement, by the path they cite. The statement changed in Phase 20 but the
// id is derived from the file, command, and first line, so a re-import
// produced the same id, was skipped as a duplicate, and the placeholder stayed
// accepted and rankable by `tool find` (pilot defect D4). Those records are
// given a distinct id and a `supersedes` link so the re-import replaces them
// through normal review instead of sitting beside them.
function placeholdersByPath(existing) {
  const byPath = new Map();
  for (const record of existing) {
    if (record.status !== 'accepted' || (record.superseded_by ?? []).length > 0) continue;
    if (!isLegacyScriptPlaceholder(record)) continue;
    const ref = (record.evidence ?? []).find((entry) => entry.kind === 'file')?.ref;
    if (typeof ref === 'string') byPath.set(ref.replace(/(?::\d+(?:-\d+)?|#L\d+(?:-L?\d+)?)$/, ''), record.id);
  }
  return byPath;
}

// Options: `now`, and `existing` (the current corpus) to upgrade pre-Phase-20
// placeholder records in place of duplicating them.
export async function importScriptCandidates(root, paths = ['scripts'], { now = new Date(), existing = [] } = {}) {
  const files = await collectFiles(root, paths, SCRIPT_EXTENSIONS);
  const placeholders = placeholdersByPath(existing);
  const records = [];

  for (const file of files) {
    const contents = await readProjectFile(root, file);
    const quote = firstUsefulLine(contents);
    const retired = RETIRED_PATTERN.test(contents);
    const command = commandFor(file);
    const observedAt = isoNow(now);
    const tags = ['imported', 'script', ...envVarNames(contents).map(envVarTag)];
    if (retired) tags.push('retired-tool');

    const description = scriptDescription(contents);
    const supersedes = placeholders.has(file) ? [placeholders.get(file)] : [];
    records.push(candidateRecord({
      // A replacement for a placeholder needs an id of its own: the plain one
      // is already taken by the record it replaces.
      id: stableMemoryId('import_script', supersedes.length > 0 ? [file, command, quote, 'described'] : [file, command, quote]),
      supersedes,
      type: 'script',
      scope: 'command',
      // Path-qualified, so scripts/a/run.sh and scripts/b/run.sh never collide.
      subject: subjectFromQualifiedPath(file),
      statement: retired
        ? `Script \`${command}\` may be retired: its text mentions a retired, deprecated, or legacy status; check before use.`
        : `Script \`${command}\`: ${description ?? 'no description in the file'}.`,
      evidence: [
        { kind: 'file', ref: file, quote: shortQuote(quote), observed_at: observedAt },
        ...await owningDocEvidence(root, file, contents, observedAt),
      ],
      tags,
      confidence: retired ? 'medium' : 'low',
      now,
    }));
  }

  return records;
}
