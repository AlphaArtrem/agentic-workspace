import { execFile as execFileCallback, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromRepoRoot } from './lib/paths.mjs';
import { PROMPT_CONTEXT_BUDGET, sessionStartDeltaLine } from '../packages/mnema/lib/memory/hooks.mjs';
import { MEMORY_DATA_NOTICE } from '../packages/mnema/lib/memory/projections.mjs';

const execFile = promisify(execFileCallback);
const AW_MEMORY_CLI = fromRepoRoot('scripts', 'aw-memory.mjs');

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

function cleanContractEnv(home, extra = {}) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(AW_MEMORY_|AW_HOME|AW_USER_SETTINGS|MNEMA_|CLAUDE_PROJECT_DIR|CLAUDE_SESSION_ID)/.test(key)) {
      delete env[key];
    }
  }
  return {
    ...env,
    HOME: home,
    AW_HOME: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    AW_MEMORY_DISCOVERY: 'off',
    ...extra,
  };
}

function runAwMemory(args, { cwd, env, input } = {}) {
  return spawnSync(process.execPath, [AW_MEMORY_CLI, ...args], {
    cwd,
    env,
    input,
    encoding: 'utf8',
    timeout: 60_000,
  });
}

function extractContext(harness, stdout) {
  const parsed = JSON.parse(stdout);
  if (harness === 'antigravity') {
    return parsed.injectSteps?.[0]?.systemMessage?.systemMessage ?? '';
  }
  if (harness === 'cursor') {
    return parsed.additional_context ?? '';
  }
  if (harness === 'copilot-cli' || harness === 'opencode') {
    return parsed.additionalContext ?? '';
  }
  return parsed.hookSpecificOutput?.additionalContext ?? '';
}

function heavyLedgerEvents() {
  const ts = '2026-12-13T12:00:00Z';
  const lines = [];
  for (let i = 0; i < 50; i += 1) {
    lines.push(JSON.stringify({
      schema_version: 'project-memory.event.v1',
      id: `mem_trap_heavy_${String(i).padStart(3, '0')}`,
      type: 'trap',
      scope: 'repo',
      subject: `Heavy trap subject ${i}: long boundary rule`,
      statement: `Trap ${i}: keep strict budget enforcement on every hook injection and never leak unbudgeted records across harnesses (${'x'.repeat(120)}).`,
      status: 'accepted',
      valid_from: ts,
      valid_until: null,
      supersedes: [],
      superseded_by: [],
      evidence: [{ kind: 'file', ref: 'README.md', observed_at: ts }],
      confidence: 'high',
      review: { state: 'reviewed', reviewed_by: 'agent', reviewed_at: ts },
      tags: ['contract', 'trap'],
      created_by: 'agent',
      created_at: ts,
    }));
  }
  for (let i = 0; i < 200; i += 1) {
    const verdict = i % 3 === 0 ? 'confirmed' : (i % 3 === 1 ? 'disproved' : 'inconclusive');
    lines.push(JSON.stringify({
      schema_version: 'project-memory.event.v1',
      id: `mem_attempt_heavy_${String(i).padStart(3, '0')}`,
      type: 'experiment',
      scope: 'project',
      subject: `attempt thread-${i % 10}: heavy attempt ${i}`,
      statement: `[${verdict}] Attempt ${i} measured payload trim and verified stability across runs (${'y'.repeat(80)}).`,
      status: 'accepted',
      valid_from: ts,
      valid_until: null,
      supersedes: [],
      superseded_by: [],
      evidence: [{ kind: 'conversation', ref: 'cli: aw-memory attempt', observed_at: ts }],
      confidence: 'medium',
      review: { state: 'reviewed', reviewed_by: 'auto', reviewed_at: ts },
      tags: ['attempt', verdict, 'agent-recorded', `idea-heavy-${String(i).padStart(3, '0')}`],
      created_by: 'agent',
      created_at: ts,
    }));
  }
  return `${lines.join('\n')}\n`;
}

test('aw-memory hooks enforce SessionStart, resume, prompt compose, and non-git budgets across Claude, Codex, Cursor, Copilot, OpenCode, and Antigravity', async (t) => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'aw-memory-contract-')));
  t.after(() => rm(base, { recursive: true, force: true }));

  const home = join(base, 'home');
  const repo = join(base, 'repo');
  const nonGitDir = join(base, 'non-git');
  await mkdir(home, { recursive: true });
  await mkdir(repo, { recursive: true });
  await mkdir(nonGitDir, { recursive: true });
  await execFile('git', ['init', '-q', '-b', 'main'], { cwd: repo });

  const env = cleanContractEnv(home);
  const initRes = runAwMemory(['init'], { cwd: repo, env });
  assert.equal(initRes.status, 0, initRes.stderr);
  assert.equal(runAwMemory(['stage', 'contract parity stage'], { cwd: repo, env }).status, 0);

  await writeFile(join(repo, 'README.md'), '# Contract fixture\n', 'utf8');
  await mkdir(join(repo, 'docs'), { recursive: true });
  await writeFile(join(repo, 'docs', 'guide.md'), '# Guide\n', 'utf8');
  await mkdir(join(repo, 'website', 'docs'), { recursive: true });
  await writeFile(join(repo, 'website', 'docusaurus.config.js'), 'module.exports = { title: "Docs" };\n', 'utf8');
  await writeFile(join(repo, 'website', 'docs', 'page.md'), '# Page\n', 'utf8');
  await writeFile(join(repo, '.aw', 'memory', 'policy.yaml'), `${JSON.stringify({
    version: 1,
    context: { boot: 'lite', docs_access: 'block', human_docs: ['docs/**'] },
    upkeep: { enabled: false, catch_up_hours: 0 },
  }, null, 2)}\n`, 'utf8');
  await writeFile(join(repo, '.aw', 'memory', 'events.jsonl'), heavyLedgerEvents(), 'utf8');

  const claudeTx = join(base, 'claude-tx.jsonl');
  await writeFile(claudeTx, `${JSON.stringify({
    type: 'assistant',
    message: { usage: { input_tokens: 10_000, cache_read_input_tokens: 150_000 } },
  })}\n`, 'utf8');

  const codexTx = join(base, 'codex-tx.jsonl');
  await writeFile(codexTx, `${JSON.stringify({
    type: 'event_msg',
    payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 160_000 }, model_context_window: 258_000 } },
  })}\n`, 'utf8');

  const agyTx = join(base, 'agy-tx.jsonl');
  await writeFile(agyTx, `${JSON.stringify({
    step_index: 1,
    type: 'PLANNER_RESPONSE',
    input_tokens: 10_000,
    cache_read_tokens: 150_000,
    tool_calls: [],
  })}\n`, 'utf8');

  const deltaExpected = sessionStartDeltaLine('aw-memory');
  assert.ok(deltaExpected.length <= 120, `expected delta line <= 120, got ${deltaExpected.length}`);

  const harnesses = [
    {
      name: 'claude',
      userHook: false,
      flags: [],
      sessionId: 'contract-claude-1',
      startupInput: { hook_event_name: 'SessionStart', source: 'startup', session_id: 'contract-claude-1', cwd: repo },
      resumeInput: { hook_event_name: 'SessionStart', source: 'resume', session_id: 'contract-claude-1', cwd: repo },
      promptInput: {
        hook_event_name: 'UserPromptSubmit',
        session_id: 'contract-claude-1',
        transcript_path: claudeTx,
        cwd: repo,
        prompt: 'Please read docs/guide.md and check status',
      },
      nonGitInput: { hook_event_name: 'SessionStart', source: 'startup', session_id: 'contract-claude-nongit', cwd: nonGitDir },
    },
    {
      name: 'codex',
      userHook: true,
      flags: ['--codex-user'],
      sessionId: 'contract-codex-1',
      startupInput: { hook_event_name: 'SessionStart', source: 'startup', session_id: 'contract-codex-1', cwd: repo },
      resumeInput: { hook_event_name: 'SessionStart', source: 'resume', session_id: 'contract-codex-1', cwd: repo },
      promptInput: {
        hook_event_name: 'UserPromptSubmit',
        session_id: 'contract-codex-1',
        transcript_path: codexTx,
        cwd: repo,
        prompt: 'Please read docs/guide.md and check status',
      },
      nonGitInput: { hook_event_name: 'SessionStart', source: 'startup', session_id: 'contract-codex-nongit', cwd: nonGitDir },
    },
    {
      name: 'antigravity',
      userHook: true,
      flags: ['--antigravity-user'],
      sessionId: 'contract-agy-1',
      startupInput: { conversationId: 'contract-agy-1', hookEventName: 'SessionStart', source: 'startup', workspacePaths: [repo], cwd: repo },
      resumeInput: { conversationId: 'contract-agy-1', hookEventName: 'SessionStart', source: 'resume', workspacePaths: [repo], cwd: repo },
      promptInput: {
        conversationId: 'contract-agy-1',
        hookEventName: 'PreInvocation',
        invocationNum: 0,
        transcriptPath: agyTx,
        workspacePaths: [repo],
        cwd: repo,
        lastUserInput: '<USER_REQUEST>Please read docs/guide.md and check status</USER_REQUEST>',
      },
      nonGitInput: { conversationId: 'contract-agy-nongit', hookEventName: 'SessionStart', source: 'startup', workspacePaths: [nonGitDir], cwd: nonGitDir },
    },
    {
      name: 'cursor',
      userHook: true,
      flags: ['--cursor-user'],
      sessionId: 'contract-cursor-1',
      startupInput: { hook_event_name: 'sessionStart', source: 'startup', conversation_id: 'contract-cursor-1', workspace_roots: [repo], cwd: repo },
      resumeInput: { hook_event_name: 'sessionStart', source: 'resume', conversation_id: 'contract-cursor-1', workspace_roots: [repo], cwd: repo },
      promptInput: {
        hook_event_name: 'beforeSubmitPrompt',
        conversation_id: 'contract-cursor-1',
        transcript_path: claudeTx,
        workspace_roots: [repo],
        cwd: repo,
        prompt: 'Please read docs/guide.md and check status',
      },
      nonGitInput: { hook_event_name: 'sessionStart', source: 'startup', conversation_id: 'contract-cursor-nongit', workspace_roots: [nonGitDir], cwd: nonGitDir },
    },
    {
      name: 'copilot-cli',
      userHook: true,
      flags: ['--copilot-user'],
      sessionId: 'contract-copilot-cli-1',
      startupInput: { sessionId: 'contract-copilot-cli-1', source: 'startup', cwd: repo },
      resumeInput: { sessionId: 'contract-copilot-cli-1', source: 'resume', cwd: repo },
      promptInput: {
        sessionId: 'contract-copilot-cli-1',
        transcriptPath: claudeTx,
        cwd: repo,
        prompt: 'Please read docs/guide.md and check status',
      },
      nonGitInput: { sessionId: 'contract-copilot-cli-nongit', source: 'startup', cwd: nonGitDir },
    },
    {
      name: 'copilot-vscode',
      userHook: true,
      flags: ['--copilot-user'],
      sessionId: 'contract-copilot-vs-1',
      startupInput: { hookEventName: 'SessionStart', session_id: 'contract-copilot-vs-1', source: 'startup', cwd: repo },
      resumeInput: { hookEventName: 'SessionStart', session_id: 'contract-copilot-vs-1', source: 'resume', cwd: repo },
      promptInput: {
        hookEventName: 'UserPromptSubmit',
        session_id: 'contract-copilot-vs-1',
        transcript_path: claudeTx,
        cwd: repo,
        prompt: 'Please read docs/guide.md and check status',
      },
      nonGitInput: { hookEventName: 'SessionStart', session_id: 'contract-copilot-vs-nongit', source: 'startup', cwd: nonGitDir },
    },
    {
      name: 'opencode',
      userHook: true,
      flags: ['--opencode-user'],
      sessionId: 'contract-opencode-1',
      startupInput: { sessionID: 'contract-opencode-1', source: 'startup', cwd: repo },
      resumeInput: { sessionID: 'contract-opencode-1', source: 'resume', cwd: repo },
      promptInput: {
        sessionID: 'contract-opencode-1',
        transcript_path: claudeTx,
        cwd: repo,
        prompt: 'Please read docs/guide.md and check status',
      },
      nonGitInput: { sessionID: 'contract-opencode-nongit', source: 'startup', cwd: nonGitDir },
    },
  ];

  const nonGitEnv = cleanContractEnv(home, { AW_MEMORY_AUTO_INIT_ALLOW_TMP: '1' });

  const guidePath = join(repo, 'docs', 'guide.md');
  const productPath = join(repo, 'website', 'docs', 'page.md');

  function extractPreToolOutcome(name, res, { userHook }) {
    if (name === 'claude') {
      return {
        denied: res.status === 2,
        text: res.stderr,
        allowedClean: res.status === 0 && res.stdout.trim() === '',
      };
    }
    assert.equal(res.status, 0, `${name} pre-tool-use stderr: ${res.stderr}`);
    if (name === 'codex') {
      if (res.stdout.trim() === '') return { denied: false, text: '', allowedClean: true };
      const parsed = JSON.parse(res.stdout);
      const ctx = parsed?.hookSpecificOutput?.additionalContext ?? '';
      return { denied: false, text: ctx, allowedClean: false };
    }
    const parsed = JSON.parse(res.stdout);
    if (name === 'antigravity') {
      return {
        denied: parsed.decision === 'deny',
        text: parsed.reason ?? '',
        allowedClean: parsed.decision === 'allow' && !parsed.reason,
      };
    }
    if (name === 'cursor') {
      return {
        denied: parsed.permission === 'deny',
        text: parsed.agent_message ?? parsed.additional_context ?? '',
        allowedClean: parsed.permission === 'allow' && !parsed.agent_message && !parsed.additional_context,
      };
    }
    if (name === 'copilot-cli') {
      return {
        denied: parsed.permissionDecision === 'deny',
        text: parsed.permissionDecisionReason ?? parsed.additionalContext ?? '',
        allowedClean: Object.keys(parsed).length === 0,
      };
    }
    if (name === 'copilot-vscode') {
      const out = parsed.hookSpecificOutput ?? {};
      return {
        denied: out.permissionDecision === 'deny',
        text: out.permissionDecisionReason ?? out.additionalContext ?? '',
        allowedClean: Object.keys(parsed).length === 0,
      };
    }
    if (name === 'opencode') {
      return {
        denied: parsed.decision === 'deny',
        text: parsed.reason ?? parsed.additionalContext ?? '',
        allowedClean: parsed.decision === 'allow' && !parsed.additionalContext && !parsed.reason,
      };
    }
    throw new Error(`unknown harness ${name} (userHook=${userHook})`);
  }

  function makePreToolInput(name, sessionId, kind, filePath) {
    if (name === 'claude' || name === 'codex') {
      return {
        hook_event_name: 'PreToolUse',
        session_id: sessionId,
        cwd: repo,
        tool_name: kind === 'read' ? 'Read' : 'Write',
        tool_input: { file_path: filePath },
      };
    }
    if (name === 'antigravity') {
      return {
        hookEventName: 'PreToolUse',
        conversationId: sessionId,
        workspacePaths: [repo],
        toolCall: { name: kind === 'read' ? 'read_file' : 'write_file', args: { Path: filePath } },
      };
    }
    if (name === 'cursor') {
      return {
        hook_event_name: 'preToolUse',
        conversation_id: sessionId,
        cwd: repo,
        workspace_roots: [repo],
        tool_name: kind === 'read' ? 'Read' : 'Write',
        tool_input: { path: filePath },
      };
    }
    if (name === 'copilot-cli') {
      return {
        sessionId,
        cwd: repo,
        toolName: kind === 'read' ? 'read' : 'write',
        toolArgs: JSON.stringify({ path: filePath }),
      };
    }
    if (name === 'copilot-vscode') {
      return {
        hookEventName: 'PreToolUse',
        session_id: sessionId,
        cwd: repo,
        tool_name: kind === 'read' ? 'read_file' : 'create_file',
        tool_input: { file_path: filePath },
      };
    }
    if (name === 'opencode') {
      return {
        sessionID: sessionId,
        cwd: repo,
        tool: kind === 'read' ? 'read' : 'write',
        input: { filePath },
      };
    }
    throw new Error(`unknown harness ${name}`);
  }

  const projectFlagsByHarness = {
    cursor: ['--cursor'],
    'copilot-cli': ['--copilot'],
    'copilot-vscode': ['--copilot'],
    opencode: ['--opencode'],
  };

  for (const h of harnesses) {
    // 1. Heavy ledger startup (50 traps + 200 attempts) stays <= 4000 chars (with MEMORY_DATA_NOTICE for user hooks).
    const startRes = runAwMemory(['hook', 'session-start', ...h.flags], {
      cwd: repo,
      env,
      input: JSON.stringify(h.startupInput),
    });
    assert.equal(startRes.status, 0, `${h.name} startup stderr: ${startRes.stderr}`);
    const startCtx = extractContext(h.name, startRes.stdout);
    assert.ok(startCtx.length > 0 && startCtx.length <= 4000, `${h.name} startup length ${startCtx.length} > 4000`);
    if (h.userHook) {
      assert.ok(startCtx.includes(MEMORY_DATA_NOTICE), `${h.name} user hook startup must include MEMORY_DATA_NOTICE`);
    }

    // 2. Unchanged resume emits <= 120 chars (sessionStartDeltaLine('aw-memory')).
    const resumeRes = runAwMemory(['hook', 'session-start', ...h.flags], {
      cwd: repo,
      env,
      input: JSON.stringify(h.resumeInput),
    });
    assert.equal(resumeRes.status, 0, `${h.name} resume stderr: ${resumeRes.stderr}`);
    const resumeCtx = extractContext(h.name, resumeRes.stdout);
    assert.equal(resumeCtx, deltaExpected, `${h.name} resume delta mismatch`);
    assert.ok(resumeCtx.length <= 120, `${h.name} resume length ${resumeCtx.length} > 120`);

    // 3. Prompt compose (user-prompt-submit / PreInvocation with invocationNum: 0) with transcript watchdog + docs-access enforces <= 3000 chars.
    const promptRes = runAwMemory(['hook', 'user-prompt-submit', ...h.flags], {
      cwd: repo,
      env,
      input: JSON.stringify(h.promptInput),
    });
    assert.equal(promptRes.status, 0, `${h.name} prompt stderr: ${promptRes.stderr}`);
    const promptCtx = extractContext(h.name, promptRes.stdout);
    assert.match(promptCtx, /160K/, `${h.name} prompt should include 160K watchdog`);
    assert.match(promptCtx, /asked for the project docs/, `${h.name} prompt should include docs-access note`);
    assert.ok(promptCtx.length <= PROMPT_CONTEXT_BUDGET, `${h.name} prompt length ${promptCtx.length} > ${PROMPT_CONTEXT_BUDGET}`);

    // 4. Non-git session-start with AW_MEMORY_AUTO_INIT_ALLOW_TMP=1 emits <= 450 char directive.
    const nonGitRes = runAwMemory(['hook', 'session-start', ...h.flags], {
      cwd: nonGitDir,
      env: nonGitEnv,
      input: JSON.stringify(h.nonGitInput),
    });
    assert.equal(nonGitRes.status, 0, `${h.name} non-git stderr: ${nonGitRes.stderr}`);
    const nonGitCtx = extractContext(h.name, nonGitRes.stdout);
    assert.match(nonGitCtx, /not a git repo/, `${h.name} non-git directive missing`);
    assert.ok(nonGitCtx.length <= 450, `${h.name} non-git directive length ${nonGitCtx.length} > 450`);

    // 5. Symmetric docs_access: 'block' (advisory for user-level hooks, denied for project hooks) + product_docs exemption.
    for (const [kind, targetPath] of [['read', guidePath], ['write', guidePath], ['product', productPath]]) {
      const sid = `${h.sessionId}-pre-${kind}`;
      const toolKind = kind === 'read' ? 'read' : 'write';
      const preRes = runAwMemory(['hook', 'pre-tool-use', ...h.flags], {
        cwd: repo,
        env,
        input: JSON.stringify(makePreToolInput(h.name, sid, toolKind, targetPath)),
      });
      const out = extractPreToolOutcome(h.name, preRes, { userHook: h.userHook });
      if (kind === 'product') {
        assert.equal(out.denied, false, `${h.name} product_docs should not be denied`);
        assert.equal(out.allowedClean, true, `${h.name} product_docs should be allowed cleanly`);
      } else if (h.userHook) {
        assert.equal(out.denied, false, `${h.name} user hook is advisory on ${kind}`);
        assert.match(out.text, /docs\/guide\.md/, `${h.name} user hook advisory should cite docs/guide.md on ${kind}`);
      } else {
        assert.equal(out.denied, true, `${h.name} project hook must deny unasked ${kind} on docs/guide.md`);
        assert.match(out.text, /docs\/guide\.md/, `${h.name} deny reason should cite docs/guide.md on ${kind}`);
      }
    }

    const projFlags = projectFlagsByHarness[h.name];
    if (projFlags) {
      for (const [kind, targetPath, expectDeny] of [['read', guidePath, true], ['write', guidePath, true], ['product', productPath, false]]) {
        const sid = `${h.sessionId}-proj-${kind}`;
        const toolKind = kind === 'read' ? 'read' : 'write';
        const projRes = runAwMemory(['hook', 'pre-tool-use', ...projFlags], {
          cwd: repo,
          env,
          input: JSON.stringify(makePreToolInput(h.name, sid, toolKind, targetPath)),
        });
        const out = extractPreToolOutcome(h.name, projRes, { userHook: false });
        if (expectDeny) {
          assert.equal(out.denied, true, `${h.name} project flags must deny unasked ${kind}`);
          assert.match(out.text, /docs\/guide\.md/, `${h.name} project deny reason should cite docs/guide.md`);
        } else {
          assert.equal(out.denied, false, `${h.name} project flags should allow product_docs`);
          assert.equal(out.allowedClean, true, `${h.name} project flags should allow product_docs cleanly`);
        }
      }
    }
  }
});
