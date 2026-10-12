import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromRepoRoot } from './lib/paths.mjs';

// Hermetic: never discover AI CLIs, LM Studio, the user config, or the Keychain
// on the machine running the tests (ai-config.mjs). Tests that exercise
// discovery pass their own environment.
process.env.AW_MEMORY_DISCOVERY = 'off';

const fixturesDir = fromRepoRoot('.aw_registry', 'evals', 'fixtures', 'project-memory');
const expectedPath = fromRepoRoot(
  '.aw_registry',
  'evals',
  'expected',
  'project-memory',
  'phase-0-contract.json',
);
const modelPath = fromRepoRoot(
  '.aw_registry',
  'workspace',
  'references',
  'project-memory-model.md',
);

const allowed = Object.freeze({
  types: new Set([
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
    'state',
    'handoff',
  ]),
  scopes: new Set(['project', 'workspace', 'repo', 'module', 'file', 'command']),
  statuses: new Set(['candidate', 'accepted', 'superseded', 'rejected', 'retired']),
  evidenceKinds: new Set(['file', 'command', 'commit', 'test', 'url', 'conversation']),
  confidence: new Set(['low', 'medium', 'high']),
  reviewStates: new Set(['unreviewed', 'reviewed', 'needs-human', 'rejected']),
  reviewers: new Set(['human', 'agent', null]),
  creators: new Set(['agent', 'human', 'importer']),
});

function assertIsoTimestamp(value, field) {
  assert.equal(typeof value, 'string', `${field} must be a string`);
  assert.match(value, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, `${field} must be UTC ISO-8601`);
  assert.equal(Number.isNaN(Date.parse(value)), false, `${field} must parse as a date`);
}

function assertNullableIsoTimestamp(value, field) {
  if (value === null) return;
  assertIsoTimestamp(value, field);
}

async function loadExpected() {
  return JSON.parse(await readFile(expectedPath, 'utf8'));
}

async function listFixtureFiles() {
  return (await readdir(fixturesDir))
    .filter((file) => file.endsWith('.jsonl'))
    .sort();
}

async function loadFixture(file) {
  const contents = await readFile(join(fixturesDir, file), 'utf8');
  return contents
    .trim()
    .split('\n')
    .map((line, index) => {
      try {
        return JSON.parse(line);
      } catch (error) {
        error.message = `${file}:${index + 1}: ${error.message}`;
        throw error;
      }
    });
}

async function loadAllRecords() {
  const byFixture = new Map();
  const allRecords = [];

  for (const file of await listFixtureFiles()) {
    const records = await loadFixture(file);
    byFixture.set(file, records);
    allRecords.push(...records);
  }

  return { allRecords, byFixture };
}

function assertString(value, field) {
  assert.equal(typeof value, 'string', `${field} must be a string`);
  assert.notEqual(value.trim(), '', `${field} must not be empty`);
}

function assertStringArray(value, field) {
  assert.equal(Array.isArray(value), true, `${field} must be an array`);

  for (const [index, item] of value.entries()) {
    assertString(item, `${field}[${index}]`);
  }
}

function assertRecordShape(record, expectedSchemaVersion) {
  assert.equal(record.schema_version, expectedSchemaVersion, `${record.id} schema_version`);
  assertString(record.id, 'id');
  assert.match(record.id, /^mem_[a-z0-9_]+$/, `${record.id} must use a stable mem_ id`);
  assert.equal(allowed.types.has(record.type), true, `${record.id} type ${record.type}`);
  assert.equal(allowed.scopes.has(record.scope), true, `${record.id} scope ${record.scope}`);
  assertString(record.subject, `${record.id}.subject`);
  assertString(record.statement, `${record.id}.statement`);
  assert.equal(allowed.statuses.has(record.status), true, `${record.id} status ${record.status}`);
  assertNullableIsoTimestamp(record.valid_from, `${record.id}.valid_from`);
  assertNullableIsoTimestamp(record.valid_until, `${record.id}.valid_until`);
  assertStringArray(record.supersedes, `${record.id}.supersedes`);
  assertStringArray(record.superseded_by, `${record.id}.superseded_by`);
  assert.equal(Array.isArray(record.evidence), true, `${record.id}.evidence must be an array`);
  assert.ok(record.evidence.length > 0, `${record.id} must cite evidence`);

  for (const [index, evidence] of record.evidence.entries()) {
    assert.equal(
      allowed.evidenceKinds.has(evidence.kind),
      true,
      `${record.id}.evidence[${index}].kind ${evidence.kind}`,
    );
    assertString(evidence.ref, `${record.id}.evidence[${index}].ref`);
    if (evidence.quote !== null && evidence.quote !== undefined) {
      assertString(evidence.quote, `${record.id}.evidence[${index}].quote`);
      assert.ok(
        evidence.quote.split(/\s+/).length <= 25,
        `${record.id}.evidence[${index}].quote should stay short`,
      );
    }
    assertIsoTimestamp(evidence.observed_at, `${record.id}.evidence[${index}].observed_at`);
  }

  assert.equal(allowed.confidence.has(record.confidence), true, `${record.id} confidence`);
  assert.equal(typeof record.review, 'object', `${record.id}.review must be an object`);
  assert.equal(
    allowed.reviewStates.has(record.review.state),
    true,
    `${record.id} review state ${record.review.state}`,
  );
  assert.equal(
    allowed.reviewers.has(record.review.reviewed_by),
    true,
    `${record.id} reviewed_by ${record.review.reviewed_by}`,
  );
  assertNullableIsoTimestamp(record.review.reviewed_at, `${record.id}.review.reviewed_at`);
  assertStringArray(record.tags, `${record.id}.tags`);
  assert.equal(allowed.creators.has(record.created_by), true, `${record.id} created_by`);
  assertIsoTimestamp(record.created_at, `${record.id}.created_at`);
}

function currentRecords(records) {
  return records.filter((record) => record.status === 'accepted' && record.superseded_by.length === 0);
}

function conflictSubjects(records) {
  const byKey = new Map();

  for (const record of currentRecords(records)) {
    const key = `${record.type}\u0000${record.scope}\u0000${record.subject}`;
    const matches = byKey.get(key) ?? [];
    matches.push(record);
    byKey.set(key, matches);
  }

  return [...byKey.values()]
    .filter((matches) => new Set(matches.map((record) => record.statement)).size > 1)
    .map((matches) => matches[0].subject)
    .sort();
}

test('project memory model reference captures the phase 0 contract and threat model', async () => {
  const expected = await loadExpected();
  const model = await readFile(modelPath, 'utf8');

  assert.match(model, /schema_version/);
  assert.match(model, /project-memory\.event\.v1/);
  assert.match(model, /Record Types/);
  assert.match(model, /Status Semantics/);
  assert.match(model, /Threat Model/);

  for (const term of expected.threatModelRequiredTerms) {
    assert.match(model.toLowerCase(), new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});

test('project memory fixtures satisfy the phase 0 record contract', async () => {
  const expected = await loadExpected();
  const { allRecords } = await loadAllRecords();
  const ids = allRecords.map((record) => record.id);

  assert.equal(new Set(ids).size, ids.length, 'fixture ids must be unique');

  for (const record of allRecords) {
    assertRecordShape(record, expected.schemaVersion);
  }

  const presentTypes = new Set(allRecords.map((record) => record.type));
  const presentStatuses = new Set(allRecords.map((record) => record.status));

  for (const type of expected.requiredTypes) {
    assert.equal(presentTypes.has(type), true, `missing required memory type: ${type}`);
  }

  for (const status of expected.requiredStatuses) {
    assert.equal(presentStatuses.has(status), true, `missing required memory status: ${status}`);
  }
});

test('project memory fixtures preserve supersession links and review consistency', async () => {
  const { allRecords } = await loadAllRecords();
  const byId = new Map(allRecords.map((record) => [record.id, record]));

  for (const record of allRecords) {
    for (const targetId of record.supersedes) {
      assert.ok(byId.has(targetId), `${record.id} supersedes missing record ${targetId}`);
      assert.ok(
        byId.get(targetId).superseded_by.includes(record.id),
        `${targetId} should link back to ${record.id}`,
      );
    }

    for (const targetId of record.superseded_by) {
      assert.ok(byId.has(targetId), `${record.id} superseded_by missing record ${targetId}`);
      assert.ok(
        byId.get(targetId).supersedes.includes(record.id),
        `${targetId} should supersede ${record.id}`,
      );
    }

    if (['accepted', 'superseded', 'retired'].includes(record.status)) {
      assert.match(
        record.review.state,
        /^(reviewed|needs-human)$/,
        `${record.id} promoted or historical records must be reviewed or human-gated`,
      );
    }

    if (record.status === 'rejected') {
      assert.equal(record.review.state, 'rejected', `${record.id} rejected status needs rejected review state`);
    }
  }
});

test('project memory expected scenarios are represented by the pilot fixtures', async () => {
  const expected = await loadExpected();
  const { allRecords, byFixture } = await loadAllRecords();
  const byId = new Map(allRecords.map((record) => [record.id, record]));

  for (const [scenario, recordId] of Object.entries(expected.requiredScenarios)) {
    if (scenario === 'acceptedConflictSubject') continue;
    assert.ok(byId.has(recordId), `${scenario} should point to an existing record`);
  }

  assert.equal(byId.get(expected.requiredScenarios.repeatedTrap).type, 'trap');
  assert.equal(byId.get(expected.requiredScenarios.canonicalScriptLookup).type, 'script');
  assert.equal(byId.get(expected.requiredScenarios.retiredScriptWarning).status, 'retired');
  assert.equal(byId.get(expected.requiredScenarios.supersededDecision).status, 'superseded');
  assert.equal(byId.get(expected.requiredScenarios.supersessionRecord).type, 'supersession');
  assert.equal(byId.get(expected.requiredScenarios.operatorOnlyAction).type, 'operator_action');
  assert.equal(byId.get(expected.requiredScenarios.operatorOnlyAction).review.state, 'needs-human');
  assert.equal(byId.get(expected.requiredScenarios.candidateDoesNotBlock).status, 'candidate');
  assert.equal(byId.get(expected.requiredScenarios.rejectedIsAuditable).status, 'rejected');

  const conflicts = conflictSubjects(allRecords);
  assert.ok(
    conflicts.includes(expected.requiredScenarios.acceptedConflictSubject),
    'fixtures should include at least one accepted stale-memory conflict',
  );

  for (const fixture of expected.fixtures) {
    const records = byFixture.get(fixture.file);
    assert.ok(records, `missing fixture file ${fixture.file}`);
    assert.ok(records.length >= fixture.minimumRecords, `${fixture.file} should have enough records`);

    const types = new Set(records.map((record) => record.type));
    for (const type of fixture.mustContainTypes) {
      assert.equal(types.has(type), true, `${fixture.file} missing type ${type}`);
    }

    const idsByStatus = new Map();
    for (const status of allowed.statuses) {
      idsByStatus.set(status, records.filter((record) => record.status === status).map((record) => record.id).sort());
    }

    assert.deepEqual(currentRecords(records).map((record) => record.id).sort(), fixture.currentRecordIds.sort());

    for (const [field, status] of [
      ['candidateRecordIds', 'candidate'],
      ['retiredRecordIds', 'retired'],
      ['supersededRecordIds', 'superseded'],
      ['rejectedRecordIds', 'rejected'],
    ]) {
      if (fixture[field]) {
        assert.deepEqual(idsByStatus.get(status), fixture[field].sort(), `${fixture.file} ${status} ids`);
      }
    }

    if (fixture.acceptedConflictSubjects) {
      assert.deepEqual(conflictSubjects(records), fixture.acceptedConflictSubjects.sort());
    }
  }
});
