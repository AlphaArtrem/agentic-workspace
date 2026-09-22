// Doc import configuration: the optional `doc_import` section of
// .aw/memory/policy.yaml. Validation is strict like the rest of the policy.
//
// {
//   "doc_import": {
//     "mode": "facts",
//     "ai": "auto",
//     "heading_hints": [{ "pattern": "runbook", "type": "operator_action" }],
//     "max_facts_per_doc": 80,
//     "max_docs_per_run": 100,
//     "max_ai_calls_per_run": 20,
//     "max_chunk_chars": 6000,
//     "max_chunks_per_doc": 40,
//     "max_new_docs": 50,
//     "ai_timeout_ms": 300000
//   }
// }
//
// `mode: facts` (the default) extracts typed facts with line-cited quotes;
// `placeholder` keeps the old one-artifact-per-file import. `ai: auto` adds
// AI extraction through the reviewer provider chain when one is available
// (ai-resolve.mjs); `off` uses the deterministic rules only. `heading_hints`
// map a case-insensitive substring of a heading to the type of the facts
// under it; they are checked before the built-in hints. The `max_*` caps keep
// one run bounded; `aw-memory import docs` and upkeep continue where a run
// stopped (doc-coverage.mjs). `max_new_docs` is the safety cap on how many
// docs memory has never seen one run may take on: a run over it stops with an
// error naming the docs, rather than filling the review queue from a tree the
// project did not mean to import (doc-scan.mjs).

export const DOC_IMPORT_MODES = Object.freeze(['facts', 'placeholder']);
export const DOC_IMPORT_AI = Object.freeze(['auto', 'off']);
// Types a doc fact may have. `artifact`, `experiment`, and `supersession`
// are not extracted from prose.
export const DOC_FACT_TYPES = Object.freeze(['decision', 'trap', 'invariant', 'operator_action', 'script', 'workflow', 'open_question', 'result', 'failure']);

const FIELDS = Object.freeze(['mode', 'ai', 'heading_hints', 'max_facts_per_doc', 'max_docs_per_run', 'max_ai_calls_per_run', 'max_chunk_chars', 'max_chunks_per_doc', 'max_new_docs', 'ai_timeout_ms']);
const LIMITS = Object.freeze({
  ai_timeout_ms: [10000, 900000],
  max_facts_per_doc: [1, 500],
  max_docs_per_run: [1, 1000],
  max_ai_calls_per_run: [1, 500],
  max_chunk_chars: [1000, 30000],
  max_chunks_per_doc: [1, 500],
  max_new_docs: [1, 2000],
});
const MAX_HINTS = 50;

export function defaultDocImportConfig() {
  return {
    mode: 'facts',
    ai: 'auto',
    heading_hints: [],
    max_facts_per_doc: 80,
    max_docs_per_run: 100,
    max_ai_calls_per_run: 20,
    max_chunk_chars: 6000,
    max_chunks_per_doc: 40,
    // Docs memory has never seen, per run. A project's whole doc set is
    // usually tens of files; a run that suddenly finds hundreds has found
    // something other than the project's docs (doc-scan.mjs).
    max_new_docs: 50,
    // One extraction answer lists many facts; a headless CLI call took about
    // two minutes in the first live run, past the reviewer's 120 s default.
    ai_timeout_ms: 300000,
  };
}

function diagnostic(code, path, message) {
  return { code, path, message };
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function validateDocImportConfig(raw, path) {
  if (raw === undefined) return [];
  if (!isPlainObject(raw)) return [diagnostic('policy.type', path, `must be an object with any of: ${FIELDS.join(', ')}`)];
  const diagnostics = [];
  for (const key of Object.keys(raw)) {
    if (!FIELDS.includes(key)) diagnostics.push(diagnostic('policy.unknown_field', `${path}.${key}`, `is not a doc_import field; allowed fields: ${FIELDS.join(', ')}`));
  }
  if (raw.mode !== undefined && !DOC_IMPORT_MODES.includes(raw.mode)) {
    diagnostics.push(diagnostic('policy.enum', `${path}.mode`, `must be one of: ${DOC_IMPORT_MODES.join(', ')}`));
  }
  if (raw.ai !== undefined && !DOC_IMPORT_AI.includes(raw.ai)) {
    diagnostics.push(diagnostic('policy.enum', `${path}.ai`, `must be one of: ${DOC_IMPORT_AI.join(', ')}`));
  }
  for (const [field, [min, max]] of Object.entries(LIMITS)) {
    const value = raw[field];
    if (value !== undefined && (!Number.isInteger(value) || value < min || value > max)) {
      diagnostics.push(diagnostic('policy.range', `${path}.${field}`, `must be an integer from ${min} to ${max}`));
    }
  }
  if (raw.heading_hints !== undefined) {
    if (!Array.isArray(raw.heading_hints) || raw.heading_hints.length > MAX_HINTS) {
      diagnostics.push(diagnostic('policy.type', `${path}.heading_hints`, `must be an array of at most ${MAX_HINTS} {pattern, type} objects`));
    } else {
      raw.heading_hints.forEach((hint, index) => {
        const hintPath = `${path}.heading_hints[${index}]`;
        const valid = isPlainObject(hint)
          && Object.keys(hint).sort().join(',') === 'pattern,type'
          && typeof hint.pattern === 'string' && hint.pattern.trim() !== '' && hint.pattern.length <= 60 && !/[\r\n]/.test(hint.pattern)
          && DOC_FACT_TYPES.includes(hint.type);
        if (!valid) {
          diagnostics.push(diagnostic('policy.type', hintPath, `must be {"pattern": "<heading text, 1 to 60 characters>", "type": one of ${DOC_FACT_TYPES.join(', ')}}`));
        }
      });
    }
  }
  return diagnostics;
}

// Effective settings: defaults with the validated section applied. Idempotent.
export function normalizeDocImportConfig(raw) {
  const config = defaultDocImportConfig();
  if (raw === undefined) return config;
  for (const field of ['mode', 'ai', ...Object.keys(LIMITS)]) {
    if (raw[field] !== undefined) config[field] = raw[field];
  }
  if (raw.heading_hints !== undefined) config.heading_hints = raw.heading_hints.map((hint) => ({ pattern: hint.pattern, type: hint.type }));
  return config;
}
