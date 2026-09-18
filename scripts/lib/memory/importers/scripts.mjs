import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  candidateRecord,
  isoNow,
  collectFiles,
  firstUsefulLine,
  readProjectFile,
  shortQuote,
  stableMemoryId,
  subjectFromPath,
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

function commandFor(file) {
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

export async function importScriptCandidates(root, paths = ['scripts'], { now = new Date() } = {}) {
  const files = await collectFiles(root, paths, SCRIPT_EXTENSIONS);
  const records = [];

  for (const file of files) {
    const contents = await readProjectFile(root, file);
    const quote = firstUsefulLine(contents);
    const retired = RETIRED_PATTERN.test(contents);
    const command = commandFor(file);
    const observedAt = isoNow(now);
    const tags = ['imported', 'script', ...envVarNames(contents).map(envVarTag)];
    if (retired) tags.push('retired-tool');

    records.push(candidateRecord({
      id: stableMemoryId('import_script', [file, command, quote]),
      type: 'script',
      scope: 'command',
      subject: subjectFromPath(file),
      statement: retired
        ? `Review whether ${command} is retired before use; imported script text mentions a retired or legacy status.`
        : `Review imported script command ${command} before adding it to accepted tool memory.`,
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
