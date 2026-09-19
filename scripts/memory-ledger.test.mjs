import { execFile as execFileCallback } from 'node:child_process';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromRepoRoot } from './lib/paths.mjs';

// Hermetic: never discover AI CLIs, LM Studio, the user config, or the Keychain
// on the machine running the tests (ai-config.mjs). Tests that exercise
// discovery pass their own environment.
process.env.AW_MEMORY_DISCOVERY = 'off';

const execFile = promisify(execFileCallback);
const cliPath = fromRepoRoot('scripts', 'aw-memory.mjs');

function iso(hour = '09') {
  return `2026-09-18T${hour}:00:00Z`;
}

function memoryRecord(overrides = {}) {
  return {
    schema_version: 'project-memory.event.v1',
    id: 'mem_test_0001',
    type: 'decision',
    scope: 'project',
    subject: 'memory fixture format',
    statement: 'Project memory tests use JSONL records for append-only ledger checks.',
    status: 'accepted',
    valid_from: iso(),
    valid_until: null,
    supersedes: [],
    superseded_by: [],
    evidence: [
      {
        kind: 'test',
        ref: 'node --test scripts/memory-ledger.test.mjs',
        quote: 'append-only ledger checks',
        observed_at: iso(),
      },
    ],
    confidence: 'high',
    review: {
      state: 'reviewed',
      reviewed_by: 'agent',
      reviewed_at: iso(),
    },
    tags: ['project-memory', 'test'],
    created_by: 'agent',
    created_at: iso(),
    ...overrides,
  };
}

async function tempProject() {
  return mkdtemp(join(tmpdir(), 'aw-memory-'));
}

async function runCli(args, options = {}) {
  return execFile(process.execPath, [cliPath, ...args], {
    cwd: options.cwd ?? fromRepoRoot(),
    input: options.input,
  });
}

async function writeJson(projectRoot, name, value) {
  const path = join(projectRoot, name);
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  return path;
}

async function assertCliFailure(args, pattern) {
  await assert.rejects(
    runCli(args),
    (error) => {
      assert.match(error.stderr, pattern);
      return true;
    },
  );
}

test('aw-memory init creates the local ledger layout without requiring existing memory', async () => {
  const projectRoot = await tempProject();
  const result = await runCli(['init', '--root', projectRoot]);

  assert.match(result.stdout, /Initialized project memory/);
  await stat(join(projectRoot, '.aw', 'memory', 'events.jsonl'));
  await stat(join(projectRoot, '.aw', 'memory', 'inbox.jsonl'));
  await stat(join(projectRoot, '.aw', 'memory', 'schemas.lock.json'));
  await stat(join(projectRoot, '.aw', 'memory', 'policy.yaml'));
  await stat(join(projectRoot, '.aw', 'memory', 'projections'));
  await stat(join(projectRoot, '.aw', 'memory', 'cache'));
});

test('aw-memory append writes valid records as JSONL and list/show can read accepted and candidate records', async () => {
  const projectRoot = await tempProject();
  const accepted = memoryRecord();
  const candidate = memoryRecord({
    id: 'mem_test_0002',
    status: 'candidate',
    review: { state: 'unreviewed', reviewed_by: null, reviewed_at: null },
    created_at: iso('10'),
  });
  const inputPath = await writeJson(projectRoot, 'records.json', [accepted, candidate]);

  await runCli(['append', '--root', projectRoot, '--file', inputPath]);

  const ledger = await readFile(join(projectRoot, '.aw', 'memory', 'events.jsonl'), 'utf8');
  assert.equal(ledger.trim().split('\n').length, 2);
  assert.equal(JSON.parse(ledger.trim().split('\n')[0]).id, accepted.id);

  const listed = await runCli(['list', '--root', projectRoot]);
  assert.match(listed.stdout, /mem_test_0001\taccepted\tdecision\tproject\tmemory fixture format/);
  assert.match(listed.stdout, /mem_test_0002\tcandidate\tdecision\tproject\tmemory fixture format/);

  const shown = await runCli(['show', accepted.id, '--root', projectRoot]);
  assert.equal(JSON.parse(shown.stdout).id, accepted.id);
});

test('aw-memory append rejects invalid events without writing partial batches', async () => {
  const projectRoot = await tempProject();
  await runCli(['init', '--root', projectRoot]);
  const inputPath = await writeJson(projectRoot, 'invalid.json', [
    memoryRecord({ id: 'mem_test_0003' }),
    memoryRecord({ id: 'mem_test_0004', evidence: [] }),
  ]);

  await assertCliFailure(['append', '--root', projectRoot, '--file', inputPath], /schema\.evidence/);

  const ledger = await readFile(join(projectRoot, '.aw', 'memory', 'events.jsonl'), 'utf8');
  assert.equal(ledger, '');
});

test('aw-memory append rejects duplicate ids and supersession targets that are not already present', async () => {
  const projectRoot = await tempProject();
  const firstPath = await writeJson(projectRoot, 'first.json', memoryRecord());
  await runCli(['append', '--root', projectRoot, '--file', firstPath]);

  const duplicatePath = await writeJson(projectRoot, 'duplicate.json', memoryRecord());
  await assertCliFailure(['append', '--root', projectRoot, '--file', duplicatePath], /ledger\.duplicate_id/);

  const missingSupersessionPath = await writeJson(
    projectRoot,
    'missing-supersession.json',
    memoryRecord({ id: 'mem_test_0005', supersedes: ['mem_missing_0001'] }),
  );
  await assertCliFailure(
    ['append', '--root', projectRoot, '--file', missingSupersessionPath],
    /ledger\.supersession_missing/,
  );
});

test('aw-memory append refuses to extend an invalid existing ledger', async () => {
  const projectRoot = await tempProject();
  await runCli(['init', '--root', projectRoot]);
  await writeFile(
    join(projectRoot, '.aw', 'memory', 'events.jsonl'),
    `${JSON.stringify(memoryRecord({ schema_version: 'project-memory.event.v0' }))}\n`,
    'utf8',
  );

  const inputPath = await writeJson(projectRoot, 'valid.json', memoryRecord({ id: 'mem_test_0009' }));
  await assertCliFailure(['append', '--root', projectRoot, '--file', inputPath], /schema\.version/);
});

test('aw-memory validate reports malformed JSONL, unsupported schema versions, and duplicate ids', async () => {
  const projectRoot = await tempProject();
  await runCli(['init', '--root', projectRoot]);

  const ledgerPath = join(projectRoot, '.aw', 'memory', 'events.jsonl');
  await writeFile(
    ledgerPath,
    [
      JSON.stringify(memoryRecord()),
      '{"schema_version":',
      JSON.stringify(memoryRecord({ schema_version: 'project-memory.event.v0' })),
    ].join('\n'),
    'utf8',
  );

  await assertCliFailure(['validate', '--root', projectRoot], /ledger\.malformed_jsonl/);

  await writeFile(
    ledgerPath,
    [
      JSON.stringify(memoryRecord()),
      JSON.stringify(memoryRecord({ schema_version: 'project-memory.event.v0' })),
    ].join('\n'),
    'utf8',
  );

  await assertCliFailure(['validate', '--root', projectRoot], /schema\.version[\s\S]*ledger\.duplicate_id/);
});

test('aw-memory validate enforces bidirectional supersession consistency for the ledger', async () => {
  const projectRoot = await tempProject();
  await runCli(['init', '--root', projectRoot]);

  await writeFile(
    join(projectRoot, '.aw', 'memory', 'events.jsonl'),
    [
      JSON.stringify(memoryRecord({ id: 'mem_test_0006' })),
      JSON.stringify(memoryRecord({
        id: 'mem_test_0007',
        type: 'supersession',
        subject: 'memory fixture format',
        statement: 'Project memory tests keep supersession links explicit on both records.',
        supersedes: ['mem_test_0006'],
        created_at: iso('10'),
      })),
    ].join('\n'),
    'utf8',
  );

  await assertCliFailure(['validate', '--root', projectRoot], /ledger\.supersession_link/);
});

test('aw-memory append rejects obvious secrets before they enter the ledger', async () => {
  const projectRoot = await tempProject();
  const fakeSecret = ['sk-proj', 'a'.repeat(32)].join('-');
  const inputPath = await writeJson(
    projectRoot,
    'secret.json',
    memoryRecord({
      id: 'mem_test_0008',
      statement: `The test token is ${fakeSecret}.`,
    }),
  );

  await assertCliFailure(['append', '--root', projectRoot, '--file', inputPath], /redaction\.openai_key/);

  const ledger = await readFile(join(projectRoot, '.aw', 'memory', 'events.jsonl'), 'utf8');
  assert.equal(ledger, '');
});
