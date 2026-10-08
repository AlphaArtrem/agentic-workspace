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
//     "ai_timeout_ms": 300000,
//     "classes": { "archive": ["reports/**"], "transient": ["**/handoff*.md"] }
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
// project did not mean to import (doc-scan.mjs). `classes` maps doc globs to a
// class: `archive` docs (dated reports, history) are selected but never
// extracted into candidates, `transient` docs (session handoff notes) are
// skipped; a doc matching neither is `default` (doc-scan.mjs docClass).

export const DOC_IMPORT_MODES = Object.freeze(['facts', 'placeholder']);
export const DOC_IMPORT_AI = Object.freeze(['auto', 'off']);
// Types a doc fact may have. `artifact`, `experiment`, and `supersession`
// are not extracted from prose.
export const DOC_FACT_TYPES = Object.freeze(['decision', 'trap', 'invariant', 'operator_action', 'script', 'workflow', 'open_question', 'result', 'failure']);

const FIELDS = Object.freeze(['mode', 'ai', 'heading_hints', 'max_facts_per_doc', 'max_docs_per_run', 'max_ai_calls_per_run', 'max_chunk_chars', 'max_chunks_per_doc', 'max_new_docs', 'ai_timeout_ms', 'classes']);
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
export const DOC_CLASSES = Object.freeze(['archive', 'transient']);
const MAX_CLASS_GLOBS = 100;
const MAX_CLASS_GLOB_LENGTH = 200;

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
    // No globs: every doc is `default`, exactly as before Phase 35.
    classes: { archive: [], transient: [] },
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
  diagnostics.push(...validateClasses(raw.classes, `${path}.classes`));
  return diagnostics;
}

// `classes` is an object of at most the two class names, each a bounded list
// of non-empty glob strings. The globs only ever match relative doc paths, so
// they need no further sanitising.
function validateClasses(raw, path) {
  if (raw === undefined) return [];
  if (!isPlainObject(raw)) return [diagnostic('policy.type', path, `must be an object with any of: ${DOC_CLASSES.join(', ')}, each a list of path globs`)];
  const diagnostics = [];
  for (const [name, globs] of Object.entries(raw)) {
    const classPath = `${path}.${name}`;
    if (!DOC_CLASSES.includes(name)) {
      diagnostics.push(diagnostic('policy.unknown_field', classPath, `is not a doc class; allowed classes: ${DOC_CLASSES.join(', ')}`));
    } else if (!Array.isArray(globs)) {
      diagnostics.push(diagnostic('policy.type', classPath, `must be an array of at most ${MAX_CLASS_GLOBS} path globs`));
    } else if (globs.length > MAX_CLASS_GLOBS) {
      diagnostics.push(diagnostic('policy.too_many', classPath, `must include at most ${MAX_CLASS_GLOBS} globs`));
    } else {
      globs.forEach((glob, index) => {
        if (typeof glob !== 'string' || glob.trim() === '' || glob.length > MAX_CLASS_GLOB_LENGTH || /[\r\n]/.test(glob)) {
          diagnostics.push(diagnostic('policy.type', `${classPath}[${index}]`, `must be a non-empty path glob of at most ${MAX_CLASS_GLOB_LENGTH} characters on one line`));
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
  for (const name of DOC_CLASSES) config.classes[name] = [...(raw.classes?.[name] ?? [])];
  return config;
}
