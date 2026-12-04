import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile as execFileCallback } from 'node:child_process';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { fromRepoRoot } from './lib/paths.mjs';
import { CODEX_MODEL_BY_CLAUDE_MODEL, buildAgentMirrors, buildCodexAgents, parseAgentDefinition, buildGeneratedInstructions, buildGlobalInstructions } from './sync-instructions.mjs';

const execFile = promisify(execFileCallback);
const sync = (...args) => execFile('node', [fromRepoRoot('scripts', 'sync-instructions.mjs'), ...args]);

test('global CLAUDE.md is small and carries only cross-project guidance', async () => {
  const claude = (await buildGlobalInstructions())['.agents/global/CLAUDE.md'];

  assert.ok(Buffer.byteLength(claude) <= 4300, 'global CLAUDE.md must stay within 4,300 bytes');
  for (const heading of ['## Project Context', '## Answer Shape', '### Always', '### Never', '### Security']) {
    assert.ok(claude.includes(heading), `${heading} belongs in the global file`);
  }
  assert.doesNotMatch(claude, /## Validation|Workspace Contract|### Frontend|### Data/);
  assert.doesNotMatch(claude, /details:/);
});

test('global CLAUDE.md names the delegation agents under Skills And Agents', async () => {
  const claude = (await buildGlobalInstructions())['.agents/global/CLAUDE.md'];

  assert.ok(claude.includes('## Skills And Agents'));
  assert.doesNotMatch(claude, /## Skill Usage/);
  for (const agent of ['scout', 'runner', 'implementer']) assert.ok(claude.includes(`\`${agent}\``), agent);
});

test('canonical agents are mirrored verbatim, with required frontmatter, and drift is detected', async () => {
  const mirrors = await buildAgentMirrors();
  assert.deepEqual(Object.keys(mirrors).sort(), ['.agents/agents/advisor.md', '.agents/agents/implementer.md', '.agents/agents/runner.md', '.agents/agents/scout.md']);
  for (const [path, text] of Object.entries(mirrors)) {
    const frontmatter = text.split('---')[1];
    assert.match(frontmatter, /^model: \w+$/m, path);
    assert.match(frontmatter, /^tools: .+$/m, path);
    // implementer and advisor keep CLAUDE.md: they need the project's rules and memory to work or judge.
    if (!path.endsWith('implementer.md') && !path.endsWith('advisor.md')) assert.match(frontmatter, /^omitClaudeMd: true$/m, path);
  }

  await sync();
  const scout = fromRepoRoot('.agents', 'agents', 'scout.md');
  const original = await readFile(scout, 'utf8');
  await writeFile(scout, `${original}drift\n`);
  try {
    await assert.rejects(sync('--check'), /scout\.md/);
  } finally {
    await writeFile(scout, original);
  }
  await sync('--check');
});

test('global AGENTS.md carries every rule domain without detail pointers', async () => {
  const agents = (await buildGlobalInstructions())['.agents/global/AGENTS.md'];

  assert.ok(Buffer.byteLength(agents) <= 7000);
  for (const title of ['Always', 'Never', 'Security', 'Backend', 'API Design', 'Frontend', 'Mobile', 'Data', 'Infrastructure', 'QA']) {
    assert.ok(agents.includes(`### ${title}`), `${title} section`);
  }
  assert.doesNotMatch(agents, /details:/);
});

test('each rules file has paths frontmatter and only its own domain rules', async () => {
  const outputs = await buildGlobalInstructions();
  const ruleFiles = Object.entries(outputs).filter(([path]) => path.startsWith('.agents/rules/'));
  assert.ok(ruleFiles.length >= 6);

  for (const [path, contents] of ruleFiles) {
    assert.match(contents, /^---\npaths:\n(  - ".+"\n)+---\n/, `${path} frontmatter`);
    assert.match(contents, /- (MUST|SHOULD): /, path);
  }
  assert.match(outputs['.agents/rules/aw-mobile.md'], /secure storage/);
  assert.doesNotMatch(outputs['.agents/rules/aw-mobile.md'], /Handle errors explicitly|sanitize/i);
  assert.match(outputs['.agents/rules/aw-frontend.md'], /\*\*\/\*\.\{tsx,jsx/);
});

test('repo instruction files keep the workspace sections and the full digest', async () => {
  const outputs = await buildGeneratedInstructions();
  for (const path of ['CLAUDE.md', 'AGENTS.md']) {
    for (const marker of ['## Validation', '## Workspace Contract', '## Project Context', '## Answer Shape', '### Frontend', '### Mobile', 'details:']) {
      assert.ok(outputs[path].includes(marker), `${path} keeps ${marker}`);
    }
  }
});

test('Codex instructions keep project facts out of Codex memory', async () => {
  const project = await buildGeneratedInstructions();
  const global = await buildGlobalInstructions();
  for (const contents of [project['AGENTS.md'], global['.agents/global/AGENTS.md']]) {
    assert.match(contents, /Save project facts there, not in Codex memory/);
    assert.doesNotMatch(contents, /Claude's auto memory/);
  }
});

test('global CLAUDE.md keeps project facts out of Claude auto memory and checks memory against code', async () => {
  const claude = (await buildGlobalInstructions())['.agents/global/CLAUDE.md'];
  assert.match(claude, /not in Claude's auto memory/);
  // Memory points at the file; the code is the proof, and docs never fill a gap.
  assert.match(claude, /check the file it names: code beats memory and docs/);
  assert.match(claude, /Memory silent: search code/);
});

test('repo instructions carry the release procedure and point at its docs page', async () => {
  const outputs = await buildGeneratedInstructions();
  for (const path of ['CLAUDE.md', 'AGENTS.md']) {
    assert.ok(outputs[path].includes('## Releasing A Change'), `${path} keeps the release procedure`);
    assert.match(outputs[path], /git pull --ff-only/);
    assert.ok(outputs[path].includes('## No Manual Steps For Users'), `${path} keeps the no-manual-steps rule`);
  }
  const page = await readFile(fromRepoRoot('website', 'docs', 'contributing', 'release-procedure.md'), 'utf8');
  assert.match(page, /## Changelog entry format/);
  const global = (await buildGlobalInstructions())['.agents/global/CLAUDE.md'];
  assert.doesNotMatch(global, /Releasing A Change/, 'the release procedure is for this workspace only');
});

test('each canonical agent becomes a Codex role with the mapped model, its effort and its instructions', async () => {
  const mirrors = await buildAgentMirrors();
  const roles = await buildCodexAgents();
  assert.deepEqual(Object.keys(roles).sort(), ['.agents/codex-agents/advisor.toml', '.agents/codex-agents/implementer.toml', '.agents/codex-agents/runner.toml', '.agents/codex-agents/scout.toml']);
  for (const [path, toml] of Object.entries(roles)) {
    const name = path.split('/').pop().replace('.toml', '');
    const claude = mirrors[`.agents/agents/${name}.md`];
    const claudeModel = /^model: (\w+)$/m.exec(claude)[1];
    const effort = /^effort: (\w+)$/m.exec(claude)?.[1];
    assert.match(toml, new RegExp(`^name = "${name}"$`, 'm'));
    assert.match(toml, new RegExp(`^model = "${CODEX_MODEL_BY_CLAUDE_MODEL[claudeModel]}"$`, 'm'), path);
    if (effort) assert.match(toml, new RegExp(`^model_reasoning_effort = "${effort}"$`, 'm'), path);
    assert.match(toml, /^sandbox_mode = "(read-only|workspace-write)"$/m);
    const body = claude.split(/^---$/m)[2].trim();
    assert.ok(toml.includes(`developer_instructions = '''\n${body}\n'''`), `${path} carries the agent's instructions verbatim`);
  }
  assert.equal(CODEX_MODEL_BY_CLAUDE_MODEL.haiku, 'gpt-6-luna');
});

test('agent frontmatter parses with CRLF endings and quotes, and refuses what would make broken TOML', () => {
  const crlf = '---\r\nname: scout\r\ndescription: "Finds things."\r\nmodel: haiku\r\n---\r\n\r\nBody line.\r\n';
  const { fields, body } = parseAgentDefinition('scout.md', crlf);
  assert.deepEqual([fields.name, fields.description, fields.model, body], ['scout', 'Finds things.', 'haiku', 'Body line.']);
  assert.throws(() => parseAgentDefinition('x.md', '---\nname: x\nmodel: haiku\n---\nb'), /needs a description/);
  assert.throws(() => parseAgentDefinition('x.md', '---\nname: x\ndescription: >\nmodel: haiku\n---\nb'), /multi-line YAML/);
});

test('scout is read-only in Codex while runner and implementer may write', async () => {
  const roles = await buildCodexAgents();
  assert.match(roles['.agents/codex-agents/scout.toml'], /^sandbox_mode = "read-only"$/m);
  assert.match(roles['.agents/codex-agents/runner.toml'], /^sandbox_mode = "workspace-write"$/m);
  assert.match(roles['.agents/codex-agents/implementer.toml'], /^sandbox_mode = "workspace-write"$/m);
  for (const toml of Object.values(roles)) assert.doesNotMatch(toml, /undefined/);
});

test('--check flags a stale Codex role file and a sync removes it', async () => {
  await sync();
  const stale = fromRepoRoot('.agents', 'codex-agents', 'aw-stale-role.toml');
  await writeFile(stale, 'name = "stale"\n');
  try {
    await assert.rejects(sync('--check'), /codex-agents\/aw-stale-role\.toml \(stale\)/);
    await sync();
    assert.ok(!(await readdir(fromRepoRoot('.agents', 'codex-agents'))).includes('aw-stale-role.toml'));
  } finally {
    await rm(stale, { force: true });
  }
});

test('regenerating removes stale rule files and --check flags drift', async () => {
  const stale = fromRepoRoot('.agents', 'rules', 'aw-stale-test.md');
  await sync();
  await writeFile(stale, 'stale\n');
  try {
    await assert.rejects(sync('--check'), /stale/);
    await sync();
    assert.ok(!(await readdir(fromRepoRoot('.agents', 'rules'))).includes('aw-stale-test.md'));
    await sync('--check');
  } finally {
    await rm(stale, { force: true });
  }
  assert.ok((await readFile(fromRepoRoot('.agents', 'global', 'CLAUDE.md'), 'utf8')).length > 0);
});

test('windows installer and uninstaller handle the global files and rules link', async () => {
  for (const script of ['install-aw-windows.ps1', 'uninstall-aw-windows.ps1']) {
    const contents = await readFile(fromRepoRoot('scripts', script), 'utf8');
    assert.match(contents, /\.agents\/global\/CLAUDE\.md/, script);
    assert.match(contents, /\.agents\/global\/AGENTS\.md/, script);
    assert.match(contents, /\.claude\/rules/, script);
  }
});
