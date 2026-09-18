export const MEMORY_SCHEMA_VERSION = 'project-memory.event.v1';

export const MEMORY_TYPES = Object.freeze([
  'decision',
  'trap',
  'invariant',
  'script',
  'experiment',
  'result',
  'open_question',
  'operator_action',
  'artifact',
  'workflow',
  'failure',
  'supersession',
]);

export const MEMORY_SCOPES = Object.freeze([
  'project',
  'workspace',
  'repo',
  'module',
  'file',
  'command',
]);

export const MEMORY_STATUSES = Object.freeze([
  'candidate',
  'accepted',
  'superseded',
  'rejected',
  'retired',
]);

export const EVIDENCE_KINDS = Object.freeze([
  'file',
  'command',
  'commit',
  'test',
  'url',
  'conversation',
]);

export const CONFIDENCE_LEVELS = Object.freeze(['low', 'medium', 'high']);
export const REVIEW_STATES = Object.freeze(['unreviewed', 'reviewed', 'needs-human', 'rejected']);
// `auto` is the automatic reviewer (auto-review.mjs). Only that pipeline writes
// it; the review CLI and MCP accept `agent` or `human`.
export const REVIEWERS = Object.freeze(['human', 'agent', 'auto', null]);

// Machine evidence verification (evidence-verify.mjs), stored on the review
// object as `review.verification` so later freshness checks can detect drift.
export const VERIFICATION_STATUSES = Object.freeze(['verified', 'unverifiable', 'contradicted']);

// Automatic review (auto-review.mjs), stored as `review.auto_review`.
export const AUTO_REVIEW_DECISIONS = Object.freeze(['accept', 'reject', 'merge', 'escalate']);
export const AUTO_REVIEW_STAGES = Object.freeze(['schema', 'evidence', 'duplicates', 'risk', 'ai']);
export const AUTO_REVIEW_STAGE_STATUSES = Object.freeze(['pass', 'fail', 'skip', 'escalate']);
export const RISK_TIERS = Object.freeze(['low', 'high']);
export const AI_VERDICTS = Object.freeze(['supports', 'contradicts', 'insufficient']);
export const MEMORY_CREATORS = Object.freeze(['agent', 'human', 'importer']);

export const MEMORY_LAYOUT = Object.freeze({
  dir: ['.aw', 'memory'],
  events: ['.aw', 'memory', 'events.jsonl'],
  inbox: ['.aw', 'memory', 'inbox.jsonl'],
  schemasLock: ['.aw', 'memory', 'schemas.lock.json'],
  policy: ['.aw', 'memory', 'policy.yaml'],
  projections: ['.aw', 'memory', 'projections'],
  cache: ['.aw', 'memory', 'cache'],
  index: ['.aw', 'memory', 'cache', 'memory.sqlite'],
});
