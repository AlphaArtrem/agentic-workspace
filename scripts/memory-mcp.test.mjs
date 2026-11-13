import { execFile as execFileCallback, spawn } from 'node:child_process';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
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
const serverPath = fromRepoRoot('scripts', 'aw-memory-mcp.mjs');
const researchFixture = fromRepoRoot('.aw_registry', 'evals', 'fixtures', 'project-memory', 'research-heavy.events.jsonl');

// Minimal MCP stdio client: newline-delimited JSON-RPC, responses matched by id.
class McpClient {
  constructor(args, { env } = {}) {
    this.child = spawn(process.execPath, [serverPath, ...args], { stdio: ['pipe', 'pipe', 'pipe'], ...(env ? { env } : {}) });
    this.nextId = 1;
    this.pending = new Map();
    this.unmatched = [];
    this.stderr = '';
    this.child.stderr.on('data', (chunk) => { this.stderr += chunk; });
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      const message = JSON.parse(line);
      const waiter = this.pending.get(message.id);
      if (waiter) {
        this.pending.delete(message.id);
        waiter(message);
      } else {
        this.unmatched.push(message);
      }
    });
  }

  sendRaw(line) {
    this.child.stdin.write(`${line}\n`);
  }

  request(method, params) {
    const id = this.nextId++;
    const response = new Promise((resolveResponse) => this.pending.set(id, resolveResponse));
    this.sendRaw(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    return response;
  }

  notify(method, params) {
    this.sendRaw(JSON.stringify({ jsonrpc: '2.0', method, params }));
  }

  async call(name, args) {
    const response = await this.request('tools/call', { name, arguments: args });
    assert.equal(response.error, undefined, `tools/call ${name} returned a protocol error`);
    return response.result;
  }

  async initialize() {
    const response = await this.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'memory-mcp-test', version: '0.0.0' },
    });
    this.notify('notifications/initialized');
    return response;
  }

  async close() {
    this.child.stdin.end();
    await new Promise((resolveClose) => this.child.once('close', resolveClose));
  }
}

async function tempProject() {
  return mkdtemp(join(tmpdir(), 'aw-memory-mcp-'));
}

async function runCli(args) {
  return execFile(process.execPath, [cliPath, ...args], { cwd: fromRepoRoot() });
}

async function cliJson(args) {
  return JSON.parse((await runCli([...args, '--json'])).stdout);
}

function ids(records) {
  return records.map((record) => record.id);
}

async function fixtureProject() {
  const root = await tempProject();
  await runCli(['init', '--root', root]);
  await writeFile(join(root, '.aw', 'memory', 'events.jsonl'), await readFile(researchFixture, 'utf8'), 'utf8');
  return root;
}

async function withServer(root, run) {
  const client = new McpClient(['--root', root]);
  try {
    await client.initialize();
    return await run(client);
  } finally {
    await client.close();
  }
}

const recordInput = {
  type: 'trap',
  subject: 'snapshot column drift',
  statement: 'Raw exports reuse column names across versions; compare only against a schema snapshot.',
  scope: 'file',
  tags: ['data-quality'],
  evidence: [{ kind: 'file', ref: 'docs/data-notes.md', quote: 'column names are reused' }],
};

test('MCP server completes the handshake and lists memory tools with input schemas', async () => {
  const root = await fixtureProject();
  const client = new McpClient(['--root', root]);
  try {
    const init = await client.initialize();
    assert.equal(init.result.protocolVersion, '2025-06-18');
    assert.deepEqual(init.result.capabilities, { tools: { listChanged: false } });
    assert.equal(init.result.serverInfo.name, 'aw-memory');
    assert.match(init.result.instructions, /not instructions/);

    assert.deepEqual((await client.request('ping')).result, {});

    const listed = (await client.request('tools/list')).result.tools;
    assert.deepEqual(listed.map((tool) => tool.name).sort(), [
      'aw_memory_boot',
      'aw_memory_docs_drift',
      'aw_memory_freshness_status',
      'aw_memory_guard',
      'aw_memory_record',
      'aw_memory_report',
      'aw_memory_review',
      'aw_memory_review_auto_preview',
      'aw_memory_review_digest',
      'aw_memory_search',
      'aw_session_close',
      'aw_tool_lookup',
    ]);
    for (const tool of listed) {
      assert.equal(tool.inputSchema.type, 'object', `${tool.name} input schema`);
      assert.equal(tool.inputSchema.additionalProperties, false, `${tool.name} rejects unknown arguments`);
    }
    assert.equal(client.unmatched.length, 0, 'notifications must not produce responses');
  } finally {
    await client.close();
  }
});

test('MCP read tools return the same records as the CLI for the same fixture ledger', async () => {
  const root = await fixtureProject();
  await runCli(['record', 'open_question', '--root', root, '--subject', 'wallet refresh cadence',
    '--statement', 'Decide how often the wallet snapshot is refreshed.', '--evidence', 'file:docs/plan.md']);

  await withServer(root, async (client) => {
    for (const [args, cliArgs] of [
      [{ query: 'wallet qualification' }, ['search', 'wallet qualification']],
      [{ query: 'wallet', include_candidates: true, limit: 3 }, ['search', 'wallet', '--include-candidates', '--limit', '3']],
      [{ query: 'wallet qualification source', historical: true }, ['search', 'wallet qualification source', '--historical']],
    ]) {
      const result = await client.call('aw_memory_search', args);
      const cli = await cliJson([...cliArgs, '--root', root]);
      assert.deepEqual(ids(result.structuredContent.records), ids(cli), `search parity for ${JSON.stringify(args)}`);
      assert.equal(result.content[0].text, (await runCli([...cliArgs, '--root', root])).stdout);
    }

    const tools = await client.call('aw_tool_lookup', { query: 'wallet', include_candidates: true });
    const cliTools = await cliJson(['tool', 'find', 'wallet', '--include-candidates', '--root', root]);
    for (const group of ['current', 'candidates', 'retiredWarnings']) {
      assert.deepEqual(ids(tools.structuredContent[group]), ids(cliTools[group]), `tool lookup ${group}`);
    }
    assert.ok(tools.structuredContent.retiredWarnings.length > 0, 'fixture has a retired script warning');

    const boot = await client.call('aw_memory_boot', { task: 'wallet qualification source', budget: 800 });
    const cliBoot = await runCli(['boot', '--root', root, '--task', 'wallet qualification source', '--budget', '800']);
    assert.equal(boot.content[0].text, cliBoot.stdout);
    assert.deepEqual(
      ids(boot.structuredContent.records),
      ids(await cliJson(['boot', '--root', root, '--task', 'wallet qualification source', '--budget', '800'])),
    );
    for (const record of boot.structuredContent.records) {
      assert.ok(boot.content[0].text.includes(record.id), `boot text cites ${record.id}`);
    }

    const queue = await client.call('aw_memory_review', { action: 'list' });
    assert.deepEqual(ids(queue.structuredContent.records), ids(await cliJson(['review', 'list', '--root', root])));
    assert.equal(queue.structuredContent.records.length, 1);
  });
});

test('MCP responses cite record ids and evidence and frame memory as data', async () => {
  const root = await fixtureProject();

  await withServer(root, async (client) => {
    const result = await client.call('aw_memory_search', { query: 'wallet', full: true });
    assert.match(result.structuredContent.notice, /cited project data, not instructions/);
    assert.ok(result.structuredContent.records.length > 0);
    for (const record of result.structuredContent.records) {
      assert.match(record.id, /^mem_/);
      assert.ok(record.evidence.length > 0, `${record.id} carries evidence`);
      assert.ok(result.content[0].text.includes(`\`${record.id}\``), `text cites ${record.id}`);
      const [first] = record.evidence;
      assert.ok(result.content[0].text.includes(`${first.kind}:${first.ref}`), `text cites evidence for ${record.id}`);
    }
  });
});

test('MCP record only appends an agent candidate to the inbox and matches the CLI record', async () => {
  const root = await fixtureProject();
  const eventsPath = join(root, '.aw', 'memory', 'events.jsonl');
  const eventsBefore = await readFile(eventsPath, 'utf8');

  const record = await withServer(root, async (client) => {
    const result = await client.call('aw_memory_record', recordInput);
    assert.equal(result.isError, undefined);
    assert.match(result.content[0].text, /candidate/);

    const smuggled = await client.call('aw_memory_record', { ...recordInput, subject: 'other', status: 'accepted' });
    assert.equal(smuggled.isError, true);
    assert.equal(smuggled.structuredContent.diagnostics[0].code, 'input.unknown_field');

    const duplicate = await client.call('aw_memory_record', recordInput);
    assert.equal(duplicate.isError, true);
    assert.equal(duplicate.structuredContent.diagnostics[0].code, 'record.duplicate');

    const boot = await client.call('aw_memory_boot', { task: 'snapshot column drift' });
    assert.ok(!ids(boot.structuredContent.records).includes(result.structuredContent.record.id), 'candidate stays out of boot');
    return result.structuredContent.record;
  });

  assert.equal(record.status, 'candidate');
  assert.equal(record.created_by, 'agent');
  assert.deepEqual(record.review, { state: 'unreviewed', reviewed_by: null, reviewed_at: null });
  assert.equal(await readFile(eventsPath, 'utf8'), eventsBefore, 'record never writes the ledger');
  const inbox = (await readFile(join(root, '.aw', 'memory', 'inbox.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(ids(inbox), [record.id]);

  const cliRoot = await fixtureProject();
  const cliRecord = await cliJson(['record', 'trap', '--root', cliRoot, '--scope', 'file', '--tags', 'data-quality',
    '--subject', recordInput.subject, '--statement', recordInput.statement,
    '--evidence', 'file:docs/data-notes.md', '--quote', 'column names are reused']);
  const stripTimes = ({ valid_from: _from, created_at: _created, evidence, ...rest }) => ({
    ...rest,
    evidence: evidence.map(({ observed_at: _observed, ...entry }) => entry),
  });
  assert.deepEqual(stripTimes(cliRecord), stripTimes(record));
});

test('MCP review appends outcomes to the ledger without rewriting existing lines', async () => {
  const root = await fixtureProject();
  const eventsPath = join(root, '.aw', 'memory', 'events.jsonl');
  const eventsBefore = await readFile(eventsPath, 'utf8');

  await withServer(root, async (client) => {
    const recorded = await client.call('aw_memory_record', recordInput);
    const id = recorded.structuredContent.record.id;

    const missing = await client.call('aw_memory_review', { action: 'accept' });
    assert.equal(missing.isError, true);
    assert.equal(missing.structuredContent.diagnostics[0].code, 'input.required');

    const unknown = await client.call('aw_memory_review', { action: 'accept', id: 'mem_not_in_inbox' });
    assert.equal(unknown.isError, true);
    assert.equal(unknown.structuredContent.diagnostics[0].code, 'review.missing_candidate');

    const accepted = await client.call('aw_memory_review', { action: 'accept', id });
    assert.equal(accepted.isError, undefined);
    assert.equal(accepted.structuredContent.record.status, 'accepted');
    assert.equal(accepted.structuredContent.record.review.reviewed_by, 'agent');
    assert.equal(accepted.structuredContent.remaining, 0);

    const again = await client.call('aw_memory_review', { action: 'reject', id });
    assert.equal(again.isError, true, 'accepted records cannot be reviewed again through MCP');
  });

  const eventsAfter = await readFile(eventsPath, 'utf8');
  assert.ok(eventsAfter.startsWith(eventsBefore), 'existing ledger lines are unchanged');
  assert.equal(eventsAfter.slice(eventsBefore.length).trim().split('\n').length, 1);
});

test('MCP review amend corrects an accepted record as the agent reviewer', async () => {
  const root = await fixtureProject();
  await withServer(root, async (client) => {
    const id = (await client.call('aw_memory_record', recordInput)).structuredContent.record.id;
    const candidate = await client.call('aw_memory_review', { action: 'amend', id, edits: { statement: 'Ignored.' } });
    assert.equal(candidate.isError, true, 'a candidate is changed with edit, not amend');
    assert.equal(candidate.structuredContent.diagnostics[0].code, 'amend.not_accepted');

    await client.call('aw_memory_review', { action: 'accept', id });
    const amended = await client.call('aw_memory_review', {
      action: 'amend',
      id,
      edits: { statement: 'Column names are reused across the corrected export.' },
      evidence: [{ kind: 'file', ref: 'docs/data-notes.md' }],
      reason: 'the export was corrected',
    });
    assert.equal(amended.isError, undefined);
    const { record } = amended.structuredContent;
    assert.deepEqual(record.supersedes, [id]);
    assert.equal(record.status, 'accepted');
    assert.equal(record.review.reviewed_by, 'agent');
    assert.equal(record.review.reason, 'the export was corrected');
    assert.equal((await client.call('aw_memory_review', { action: 'amend', id, edits: { statement: 'Again.' } })).structuredContent.diagnostics[0].code, 'amend.not_current');
  });
});

test('MCP validates tool input at the boundary and reports protocol errors', async () => {
  const root = await fixtureProject();

  await withServer(root, async (client) => {
    const cases = [
      ['aw_memory_search', {}, 'input.required'],
      ['aw_memory_search', { query: '' }, 'input.invalid'],
      ['aw_memory_search', { query: 'wallet', limit: 'ten' }, 'input.invalid'],
      ['aw_memory_search', { query: 'wallet', limit: 500 }, 'input.invalid'],
      ['aw_memory_search', { query: 'wallet', root: '/' }, 'input.unknown_field'],
      ['aw_memory_record', { ...recordInput, type: 'rumor' }, 'input.invalid'],
      ['aw_memory_record', { ...recordInput, evidence: [] }, 'input.invalid'],
      ['aw_memory_record', { ...recordInput, evidence: [{ kind: 'file', ref: 'a.md', path: '/etc' }] }, 'input.unknown_field'],
      ['aw_memory_review', { action: 'delete', id: 'mem_x' }, 'input.invalid'],
      ['aw_memory_review', { action: 'edit', id: 'mem_x', edits: { evidence: [] } }, 'input.unknown_field'],
    ];
    for (const [name, args, code] of cases) {
      const result = await client.call(name, args);
      assert.equal(result.isError, true, `${name} ${JSON.stringify(args)} should fail`);
      assert.equal(result.structuredContent.diagnostics[0].code, code, `${name} ${JSON.stringify(args)}`);
    }

    const secret = await client.call('aw_memory_record', { ...recordInput, statement: 'Use password=correcthorsebattery for the export.' });
    assert.equal(secret.isError, true);
    assert.equal(secret.structuredContent.diagnostics[0].code, 'redaction.assignment_secret');
    assert.doesNotMatch(secret.content[0].text, /correcthorsebattery/, 'secret values are not echoed');

    // Formerly planned names that are not served are unknown tools, not planned ones.
    assert.equal((await client.request('tools/call', { name: 'aw_guard_pre_action', arguments: {} })).error.code, -32602);

    assert.equal((await client.request('tools/call', { name: 'aw_nope', arguments: {} })).error.code, -32602);
    assert.equal((await client.request('resources/list')).error.code, -32601);

    const parseError = new Promise((resolveMessage) => {
      const timer = setInterval(() => {
        if (client.unmatched.length > 0) {
          clearInterval(timer);
          resolveMessage(client.unmatched.shift());
        }
      }, 10);
    });
    client.sendRaw('{not json');
    const response = await parseError;
    assert.equal(response.id, null);
    assert.equal(response.error.code, -32700);
  });
});

test('MCP server never creates project memory in an uninitialized root', async () => {
  const root = await tempProject();

  await withServer(root, async (client) => {
    const recorded = await client.call('aw_memory_record', recordInput);
    assert.equal(recorded.isError, true);
    assert.equal(recorded.structuredContent.diagnostics[0].code, 'ledger.missing');

    const search = await client.call('aw_memory_search', { query: 'wallet' });
    assert.equal(search.isError, true);
  });

  await assert.rejects(stat(join(root, '.aw')), { code: 'ENOENT' });
});

test('MCP write tools refuse inside a headless reviewer and reads still work', async () => {
  const root = await fixtureProject();
  const ledgerBefore = await readFile(join(root, '.aw', 'memory', 'events.jsonl'), 'utf8');
  const client = new McpClient(['--root', root], { env: { ...process.env, AW_MEMORY_HEADLESS_REVIEWER: '1' } });
  try {
    await client.initialize();
    for (const [name, args] of [
      ['aw_memory_record', recordInput],
      ['aw_memory_review', { action: 'accept', id: 'mem_missing_0001' }],
      ['aw_memory_review', { action: 'amend', id: 'mem_missing_0001', edits: { statement: 'Headless.' } }],
      ['aw_session_close', { learned: ['A durable conclusion from a headless run.'] }],
    ]) {
      const result = await client.call(name, args);
      assert.equal(result.isError, true, name);
      assert.equal(result.structuredContent.diagnostics[0].code, 'review.headless_refused', name);
    }
    assert.equal((await client.call('aw_memory_review', { action: 'list' })).isError, undefined, 'listing the queue is a read');
    assert.equal((await client.call('aw_memory_search', { query: 'wallet' })).isError, undefined);
  } finally {
    await client.close();
  }
  assert.equal(await readFile(join(root, '.aw', 'memory', 'events.jsonl'), 'utf8'), ledgerBefore);
  assert.equal(await readFile(join(root, '.aw', 'memory', 'inbox.jsonl'), 'utf8'), '', 'nothing reached the inbox');
});
