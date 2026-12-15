import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createAwOverlay } from './lib/aw-mcp-overlay.mjs';

const overlay = createAwOverlay();
const tool = (name) => overlay.tools.find((t) => t.name === name);
const call = (name, args) => tool(name).handler('/unused', args, {});

test('five read-only tools with closed, bounded schemas', () => {
  assert.deepEqual(overlay.resources, []);
  assert.deepEqual(overlay.tools.map((t) => t.name).sort(), ['aw_advisor_consult', 'aw_health_status', 'aw_rule_for_path', 'aw_skill_find', 'aw_skill_read']);
  for (const t of overlay.tools) {
    assert.equal(t.annotations.readOnlyHint, true, t.name);
    assert.equal(t.inputSchema.additionalProperties, false, t.name);
    for (const p of Object.values(t.inputSchema.properties)) {
      if (p.type === 'string' && !p.enum) assert.ok(p.maxLength > 0, t.name);
      if (p.type === 'integer') assert.ok(p.minimum >= 1 && p.maximum <= 10, t.name);
    }
  }
  const find = tool('aw_skill_find').inputSchema.properties;
  assert.equal(find.query.maxLength, 200);
  assert.equal(find.limit.default, 3);
});

test('aw_skill_find returns ranked hits from the real registry', async () => {
  const r = await call('aw_skill_find', { query: 'incident report postmortem', limit: 2 });
  const { results } = r.structuredContent;
  assert.ok(results.length >= 1 && results.length <= 2);
  assert.ok(results[0].slug && results[0].description && results[0].score > 0);
  const refsOnly = await call('aw_skill_find', { query: 'testing patterns', type: 'reference' });
  assert.ok(refsOnly.structuredContent.results.every((x) => x.type === 'reference'));
});

test('aw_skill_read returns SKILL.md and refuses traversal without echoing paths', async () => {
  const good = await call('aw_skill_read', { name: 'aw-core-incident-report' });
  assert.ok(!good.isError);
  assert.ok(good.content[0].text.length > 0 && good.content[0].text.length <= 64 * 1024);
  for (const name of ['../x', 'a/b', 'no-such-skill-xyz']) {
    const r = await call('aw_skill_read', { name });
    assert.equal(r.isError, true, name);
    assert.ok(!r.content[0].text.includes(name) && !r.content[0].text.includes('.agents'), name);
  }
});

test('aw_rule_for_path selects domains by glob and rejects unsafe paths', async () => {
  const text = async (path) => (await call('aw_rule_for_path', { path })).content[0].text;
  assert.match(await text('src/App.tsx'), /### Frontend/);
  assert.match(await text('db/migrations/001.sql'), /### Data/);
  const readme = await text('README.md');
  assert.match(readme, /### Always/);
  assert.match(readme, /### Never/);
  assert.doesNotMatch(readme, /### (Frontend|Data|Backend|Mobile|Infrastructure|QA)/);
  for (const path of ['../etc', '/etc/passwd', 'a/../b', 'a\0b']) {
    assert.equal((await call('aw_rule_for_path', { path })).isError, true, path);
  }
});

test('aw_advisor_consult returns role and template and starts no process', async () => {
  const names = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'];
  const saved = Object.fromEntries(names.map((n) => [n, childProcess[n]]));
  let started = 0;
  for (const n of names) childProcess[n] = () => { started += 1; throw new Error('process started'); };
  let r;
  try {
    r = await call('aw_advisor_consult', { question: 'Which option?', context: 'ctx' });
  } finally {
    Object.assign(childProcess, saved);
  }
  assert.equal(started, 0);
  const text = r.content[0].text;
  assert.match(text, /Which option\?/);
  assert.match(text, /Recommendation/);
  assert.match(text, /advise a main session/);
  assert.doesNotMatch(text, /^name: advisor/m);
});

test('aw_health_status summarises a HOME with no configs', async () => {
  const home = await mkdtemp(join(tmpdir(), 'aw-overlay-home-'));
  try {
    const o = createAwOverlay({ env: { HOME: home, PATH: process.env.PATH } });
    const r = await o.tools.find((t) => t.name === 'aw_health_status').handler('/x', {}, {});
    assert.ok(!r.isError);
    assert.equal(typeof r.structuredContent.ok, 'boolean');
    assert.equal(typeof r.structuredContent.summary.issueCount, 'number');
    assert.match(r.content[0].text, /Hook health/);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test('aw_health_status returns codes and counts, never paths or hook commands', async () => {
  const home = await mkdtemp(join(tmpdir(), 'aw-overlay-home-'));
  try {
    // A hook whose command carries a secret-looking value and points at a missing script.
    const { mkdir, writeFile } = await import('node:fs/promises');
    await mkdir(join(home, '.claude'), { recursive: true });
    const secret = 'TOKEN=sk-test-do-not-leak';
    await writeFile(join(home, '.claude', 'settings.json'), JSON.stringify({
      hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `${secret} node ${join(home, 'missing-hook.mjs')}` }] }] },
    }));
    const o = createAwOverlay({ env: { HOME: home, PATH: process.env.PATH } });
    const r = await o.tools.find((t) => t.name === 'aw_health_status').handler('/x', {}, {});
    const all = JSON.stringify(r);
    assert.equal(r.structuredContent.ok, false, all);
    assert.ok(r.structuredContent.summary.issueCount >= 1, all);
    assert.ok(!all.includes(home), 'no home path in the result');
    assert.ok(!all.includes('sk-test-do-not-leak'), 'no hook command in the result');
    assert.ok(!all.includes('missing-hook.mjs'), 'no script path in the result');
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test('aw-memory-mcp serves the memory tools plus the AW tools over stdio', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'aw-mcp-e2e-'));
  const server = fileURLToPath(new URL('./aw-memory-mcp.mjs', import.meta.url));
  const child = childProcess.spawn(process.execPath, [server, '--root', root], { stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(async () => {
    child.kill('SIGKILL');
    await rm(root, { recursive: true, force: true });
  });
  const lines = [];
  child.stdout.setEncoding('utf8');
  let buffered = '';
  child.stdout.on('data', (chunk) => {
    buffered += chunk;
    let index;
    while ((index = buffered.indexOf('\n')) >= 0) {
      lines.push(JSON.parse(buffered.slice(0, index)));
      buffered = buffered.slice(index + 1);
    }
  });
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'aw-test', version: '0' } } });
  send({ id: 2, method: 'tools/list' });
  send({ id: 3, method: 'tools/call', params: { name: 'aw_rule_for_path', arguments: { path: 'src/App.tsx' } } });
  child.stdin.end();
  await new Promise((done) => child.once('close', done));

  const byId = new Map(lines.map((message) => [message.id, message]));
  const tools = byId.get(2).result.tools;
  const names = tools.map((tool) => tool.name);
  for (const name of ['mnema_boot', 'aw_skill_find', 'aw_skill_read', 'aw_rule_for_path', 'aw_advisor_consult', 'aw_health_status']) {
    assert.ok(names.includes(name), `${name} missing from ${names.join(',')}`);
  }
  for (const tool of tools.filter((item) => item.name.startsWith('aw_'))) assert.equal(tool.annotations.readOnlyHint, true, tool.name);
  const rule = byId.get(3).result;
  assert.equal(rule.isError, undefined);
  assert.match(JSON.stringify(rule.structuredContent), /Frontend/);
});
