import {
  CONFIDENCE_LEVELS,
  EVIDENCE_KINDS,
  MEMORY_CREATORS,
  MEMORY_SCOPES,
  MEMORY_SCHEMA_VERSION,
  MEMORY_STATUSES,
  MEMORY_TYPES,
  REVIEW_STATES,
  REVIEWERS,
} from './schema.mjs';
import { findRedactionIssues } from './redaction.mjs';

const enumSets = Object.freeze({
  types: new Set(MEMORY_TYPES),
  scopes: new Set(MEMORY_SCOPES),
  statuses: new Set(MEMORY_STATUSES),
  evidenceKinds: new Set(EVIDENCE_KINDS),
  confidence: new Set(CONFIDENCE_LEVELS),
  reviewStates: new Set(REVIEW_STATES),
  reviewers: new Set(REVIEWERS),
  creators: new Set(MEMORY_CREATORS),
});

function diagnostic(code, path, message) {
  return { code, path, message };
}

function isPlainObject(value) {
  return Object.prototype.toString.call(value) === '[object Object]';
}

function fieldPath(basePath, field) {
  return `${basePath}.${field}`;
}

function indexedPath(basePath, index) {
  return `${basePath}[${index}]`;
}

function assertString(errors, value, path) {
  if (typeof value !== 'string') {
    errors.push(diagnostic('schema.type', path, 'must be a string'));
    return false;
  }

  if (value.trim() === '') {
    errors.push(diagnostic('schema.empty', path, 'must not be empty'));
    return false;
  }

  return true;
}

function assertEnum(errors, value, values, path) {
  if (!values.has(value)) {
    errors.push(diagnostic('schema.enum', path, `must be one of: ${[...values].join(', ')}`));
  }
}

function isIsoTimestamp(value) {
  return (
    typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)
    && !Number.isNaN(Date.parse(value))
  );
}

function assertIsoTimestamp(errors, value, path) {
  if (!isIsoTimestamp(value)) {
    errors.push(diagnostic('schema.timestamp', path, 'must be a UTC ISO-8601 timestamp like 2026-09-18T04:44:16Z'));
  }
}

function assertNullableIsoTimestamp(errors, value, path) {
  if (value === null) return;
  assertIsoTimestamp(errors, value, path);
}

function assertStringArray(errors, value, path) {
  if (!Array.isArray(value)) {
    errors.push(diagnostic('schema.type', path, 'must be an array'));
    return;
  }

  for (const [index, item] of value.entries()) {
    if (assertString(errors, item, indexedPath(path, index)) && !/^mem_[a-z0-9_]+$/.test(item)) {
      errors.push(diagnostic('schema.id', indexedPath(path, index), 'must be a memory id like mem_example_0001'));
    }
  }
}

function validateEvidence(errors, evidence, path) {
  if (!isPlainObject(evidence)) {
    errors.push(diagnostic('schema.type', path, 'must be an object'));
    return;
  }

  assertEnum(errors, evidence.kind, enumSets.evidenceKinds, fieldPath(path, 'kind'));
  assertString(errors, evidence.ref, fieldPath(path, 'ref'));

  if (evidence.quote !== null && evidence.quote !== undefined) {
    if (assertString(errors, evidence.quote, fieldPath(path, 'quote'))) {
      const wordCount = evidence.quote.trim().split(/\s+/).length;
      if (wordCount > 25) {
        errors.push(diagnostic('schema.quote_length', fieldPath(path, 'quote'), 'must be 25 words or fewer'));
      }
    }
  }

  assertIsoTimestamp(errors, evidence.observed_at, fieldPath(path, 'observed_at'));
}

function validateReview(errors, review, path, status) {
  if (!isPlainObject(review)) {
    errors.push(diagnostic('schema.type', path, 'must be an object'));
    return;
  }

  assertEnum(errors, review.state, enumSets.reviewStates, fieldPath(path, 'state'));
  assertEnum(errors, review.reviewed_by, enumSets.reviewers, fieldPath(path, 'reviewed_by'));
  assertNullableIsoTimestamp(errors, review.reviewed_at, fieldPath(path, 'reviewed_at'));

  if (status === 'candidate' && review.state === 'rejected') {
    errors.push(diagnostic('schema.review_state', fieldPath(path, 'state'), 'candidate records cannot use rejected review state'));
  }

  if (['accepted', 'superseded', 'retired'].includes(status) && !['reviewed', 'needs-human'].includes(review.state)) {
    errors.push(
      diagnostic(
        'schema.review_state',
        fieldPath(path, 'state'),
        `${status} records must be reviewed or marked needs-human`,
      ),
    );
  }

  if (status === 'rejected' && review.state !== 'rejected') {
    errors.push(diagnostic('schema.review_state', fieldPath(path, 'state'), 'rejected records must use rejected review state'));
  }
}

function validateTags(errors, tags, path) {
  if (!Array.isArray(tags)) {
    errors.push(diagnostic('schema.type', path, 'must be an array'));
    return;
  }

  for (const [index, tag] of tags.entries()) {
    const tagPath = indexedPath(path, index);
    if (assertString(errors, tag, tagPath) && !/^[a-z0-9][a-z0-9-]*$/.test(tag)) {
      errors.push(diagnostic('schema.tag', tagPath, 'must be lowercase alphanumeric text with optional hyphens'));
    }
  }
}

export function validateMemoryRecord(record, { path = '$' } = {}) {
  const errors = [];

  if (!isPlainObject(record)) {
    return [diagnostic('schema.type', path, 'must be an object')];
  }

  if (record.schema_version !== MEMORY_SCHEMA_VERSION) {
    errors.push(
      diagnostic(
        'schema.version',
        fieldPath(path, 'schema_version'),
        `must be ${MEMORY_SCHEMA_VERSION}`,
      ),
    );
  }

  if (assertString(errors, record.id, fieldPath(path, 'id')) && !/^mem_[a-z0-9_]+$/.test(record.id)) {
    errors.push(diagnostic('schema.id', fieldPath(path, 'id'), 'must be a stable id like mem_example_0001'));
  }

  assertEnum(errors, record.type, enumSets.types, fieldPath(path, 'type'));
  assertEnum(errors, record.scope, enumSets.scopes, fieldPath(path, 'scope'));
  assertString(errors, record.subject, fieldPath(path, 'subject'));
  assertString(errors, record.statement, fieldPath(path, 'statement'));
  assertEnum(errors, record.status, enumSets.statuses, fieldPath(path, 'status'));
  assertNullableIsoTimestamp(errors, record.valid_from, fieldPath(path, 'valid_from'));
  assertNullableIsoTimestamp(errors, record.valid_until, fieldPath(path, 'valid_until'));
  assertStringArray(errors, record.supersedes, fieldPath(path, 'supersedes'));
  assertStringArray(errors, record.superseded_by, fieldPath(path, 'superseded_by'));

  if (isIsoTimestamp(record.valid_from) && isIsoTimestamp(record.valid_until)) {
    if (Date.parse(record.valid_until) < Date.parse(record.valid_from)) {
      errors.push(diagnostic('schema.validity', fieldPath(path, 'valid_until'), 'must not be before valid_from'));
    }
  }

  if (!Array.isArray(record.evidence)) {
    errors.push(diagnostic('schema.type', fieldPath(path, 'evidence'), 'must be an array'));
  } else if (record.evidence.length === 0) {
    errors.push(diagnostic('schema.evidence', fieldPath(path, 'evidence'), 'must include at least one evidence entry'));
  } else {
    record.evidence.forEach((evidence, index) => {
      validateEvidence(errors, evidence, indexedPath(fieldPath(path, 'evidence'), index));
    });
  }

  assertEnum(errors, record.confidence, enumSets.confidence, fieldPath(path, 'confidence'));
  validateReview(errors, record.review, fieldPath(path, 'review'), record.status);
  validateTags(errors, record.tags, fieldPath(path, 'tags'));
  assertEnum(errors, record.created_by, enumSets.creators, fieldPath(path, 'created_by'));
  assertIsoTimestamp(errors, record.created_at, fieldPath(path, 'created_at'));

  for (const issue of findRedactionIssues(record, path)) {
    errors.push(diagnostic(issue.code, issue.path, issue.message));
  }

  return errors;
}

export function validateMemoryRecords(records, {
  path = '$',
  requireSupersessionBacklinks = true,
  requireSupersededStatus = true,
} = {}) {
  const errors = [];

  if (!Array.isArray(records)) {
    return [diagnostic('schema.type', path, 'must be an array of memory records')];
  }

  const byId = new Map();

  records.forEach((record, index) => {
    const recordPath = indexedPath(path, index);
    errors.push(...validateMemoryRecord(record, { path: recordPath }));

    if (!isPlainObject(record) || typeof record.id !== 'string') return;

    const existing = byId.get(record.id);
    if (existing) {
      errors.push(diagnostic('ledger.duplicate_id', fieldPath(recordPath, 'id'), `duplicates ${existing.path}`));
      return;
    }

    byId.set(record.id, { record, path: recordPath });
  });

  for (const { record, path: recordPath } of byId.values()) {
    for (const [field, inverseField] of [
      ['supersedes', 'superseded_by'],
      ['superseded_by', 'supersedes'],
    ]) {
      if (!Array.isArray(record[field])) continue;

      record[field].forEach((targetId, index) => {
        const targetPath = indexedPath(fieldPath(recordPath, field), index);
        if (targetId === record.id) {
          errors.push(diagnostic('ledger.supersession_self', targetPath, 'must not reference the same record'));
          return;
        }

        const target = byId.get(targetId);
        if (!target) {
          errors.push(diagnostic('ledger.supersession_missing', targetPath, `references missing record ${targetId}`));
          return;
        }

        if (requireSupersessionBacklinks && !target.record[inverseField]?.includes(record.id)) {
          errors.push(
            diagnostic(
              'ledger.supersession_link',
              targetPath,
              `${targetId}.${inverseField} must link back to ${record.id}`,
            ),
          );
        }
      });
    }

    if (requireSupersededStatus && record.superseded_by?.length > 0 && record.status !== 'superseded') {
      errors.push(
        diagnostic(
          'ledger.supersession_status',
          fieldPath(recordPath, 'status'),
          'records with superseded_by links must use superseded status',
        ),
      );
    }
  }

  return errors;
}

export function validateAppendRecords(existingRecords, newRecords) {
  const errors = [];
  if (!Array.isArray(newRecords)) {
    return [diagnostic('schema.type', '$', 'append input must be an array of memory records')];
  }

  if (newRecords.length === 0) {
    return [diagnostic('schema.empty', '$', 'append input must include at least one memory record')];
  }

  const existingIds = new Set(existingRecords.map((record) => record.id));
  const incomingIds = new Set();
  const allRecords = [...existingRecords, ...newRecords];

  errors.push(
    ...validateMemoryRecords(allRecords, {
      requireSupersessionBacklinks: false,
      requireSupersededStatus: false,
    }).filter((error) => !error.path.startsWith('$[') || Number(error.path.match(/^\$\[(\d+)\]/)?.[1]) >= existingRecords.length),
  );

  newRecords.forEach((record, index) => {
    const recordPath = `$[${index}]`;
    if (!record || typeof record.id !== 'string') return;

    if (existingIds.has(record.id)) {
      errors.push(diagnostic('ledger.duplicate_id', fieldPath(recordPath, 'id'), 'already exists in the memory ledger'));
    }

    if (incomingIds.has(record.id)) {
      errors.push(diagnostic('ledger.duplicate_id', fieldPath(recordPath, 'id'), 'duplicates another incoming memory record'));
    }

    incomingIds.add(record.id);

    if (!Array.isArray(record.supersedes)) return;
    for (const [targetIndex, targetId] of record.supersedes.entries()) {
      if (!existingIds.has(targetId) && !incomingIds.has(targetId)) {
        errors.push(
          diagnostic(
            'ledger.supersession_missing',
            indexedPath(fieldPath(recordPath, 'supersedes'), targetIndex),
            `cannot supersede missing record ${targetId}`,
          ),
        );
      }
    }
  });

  return errors;
}

export function formatDiagnostics(diagnostics) {
  return diagnostics
    .map(({ code, path, message }) => `${code} ${path}: ${message}`)
    .join('\n');
}
