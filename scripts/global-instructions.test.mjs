import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile as execFileCallback } from 'node:child_process';
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fromRepoRoot } from './lib/paths.mjs';
import { CLAUDE_MODEL_BY_TIER, CODEX_MODEL_BY_TIER, ANTIGRAVITY_MODEL_BY_TIER } from './lib/model-tiers.mjs';
import {
  CLAUDE_TO_ANTIGRAVITY_TOOLS,
  CLAUDE_TO_COPILOT_TOOLS,
  MAX_COMPACT_RULE_CHARS,
  MAX_GLOBAL_GEMINI_BYTES,
  agentSandbox,
  buildCopilotAgents,
  buildCursorAgents,
  buildOpenCodeAgents,
  buildAgentMirrors,
  buildAntigravityAgents,
  buildClaudeAgents,
  buildCodexAgents,
  buildGeneratedInstructions,
  buildGlobalInstructions,
  expandAntigravityGlobs,
  parseAgentDefinition,
} from './sync-instructions.mjs';

const execFile = promisify(execFileCallback);
// Canonical (tier-declaring) agent source; the Claude mirror carries a native `model:` instead.
const readSourceAgent = async (name) => parseAgentDefinition(`${name}.md`, await readFile(fromRepoRoot('.aw_registry', 'workspace', 'agents', `${name}.md`), 'utf8'));
const EXPECTED_TIERS = { advisor: 'deep', implementer: 'standard', runner: 'fast', scout: 'fast' };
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

test('global GEMINI.md is small, plain Markdown without frontmatter, and uses harness memory', async () => {
  const outputs = await buildGlobalInstructions();
  const claude = outputs['.agents/global/CLAUDE.md'];
  const gemini = outputs['.agents/global/GEMINI.md'];

  assert.equal(MAX_GLOBAL_GEMINI_BYTES, 4300);
  assert.ok(Buffer.byteLength(gemini, 'utf8') <= MAX_GLOBAL_GEMINI_BYTES, 'global GEMINI.md must stay within 4,300 bytes');
  assert.doesNotMatch(gemini, /^---\n/, 'Antigravity treats GEMINI.md as plain Markdown without YAML frontmatter');
  assert.match(gemini, /^<!-- Generated from `global\.md` and `rule-manifest\.json`; do not edit\. -->\n/);
  assert.match(gemini, /not in harness memory/);
  assert.doesNotMatch(gemini, /Claude's auto memory|Codex memory/);
  for (const heading of ['## Project Context', '## Answer Shape', '## Skills And Agents', '### Always', '### Never', '### Security']) {
    assert.ok(gemini.includes(heading), `${heading} belongs in GEMINI.md`);
  }
  assert.ok(gemini.includes('Domain rules (backend, frontend, data, ...) load by file path.'));
  assert.doesNotMatch(gemini, /## Validation|## Releasing A Change|Workspace Contract|### Frontend|### Data/);
  assert.doesNotMatch(gemini, /details:/);
  assert.equal(gemini, claude.replace("Claude's auto memory", 'harness memory'));
});

test('canonical agents are mirrored into .agents/claude-agents with tier turned into a model alias, with required frontmatter, and drift is detected', async () => {
  assert.equal(buildAgentMirrors, buildClaudeAgents);
  const mirrors = await buildClaudeAgents();
  assert.deepEqual(Object.keys(mirrors).sort(), [
    '.agents/claude-agents/advisor.md',
    '.agents/claude-agents/implementer.md',
    '.agents/claude-agents/runner.md',
    '.agents/claude-agents/scout.md',
  ]);
  const expectedMaxTurns = {
    '.agents/claude-agents/scout.md': 30,
    '.agents/claude-agents/runner.md': 20,
    '.agents/claude-agents/implementer.md': 150,
    '.agents/claude-agents/advisor.md': 50,
  };
  for (const [path, text] of Object.entries(mirrors)) {
    const frontmatter = text.split('---')[1];
    const role = path.split('/').pop().replace('.md', '');
    assert.match(frontmatter, new RegExp(`^model: ${CLAUDE_MODEL_BY_TIER[EXPECTED_TIERS[role]]}$`, 'm'), path);
    assert.doesNotMatch(frontmatter, /^tier:/m, path);
    assert.match(frontmatter, /^tools: .+$/m, path);
    assert.match(frontmatter, new RegExp(`^maxTurns: ${expectedMaxTurns[path]}$`, 'm'), path);
    // implementer and advisor keep CLAUDE.md: they need the project's rules and memory to work or judge.
    if (!path.endsWith('implementer.md') && !path.endsWith('advisor.md')) {
      assert.match(frontmatter, /^omitClaudeMd: true$/m, path);
    } else {
      assert.doesNotMatch(frontmatter, /^omitClaudeMd:/m, path);
    }
  }
  assert.doesNotMatch(
    mirrors['.agents/claude-agents/implementer.md'].split('---')[1],
    /^omitClaudeMd:/m,
    'implementer.md must not set omitClaudeMd',
  );

  await sync();
  const scout = fromRepoRoot('.agents', 'claude-agents', 'scout.md');
  const original = await readFile(scout, 'utf8');
  await writeFile(scout, `${original}drift\n`);
  try {
    await assert.rejects(sync('--check'), /claude-agents\/scout\.md/);
  } finally {
    await writeFile(scout, original);
  }
  await sync('--check');
});

test('global AGENTS.md keeps only global rules and points to per-file domain rules', async () => {
  const outputs = await buildGlobalInstructions();
  const agents = outputs['.agents/global/AGENTS.md'];

  // Same cap as CLAUDE.md: domain rules come from the memory PreToolUse hook.
  assert.ok(Buffer.byteLength(agents) <= 4300, `${Buffer.byteLength(agents)} bytes`);
  for (const title of ['Always', 'Never', 'Security']) {
    assert.ok(agents.includes(`### ${title}`), `${title} section`);
  }
  for (const title of ['Backend', 'API Design', 'Frontend', 'Mobile', 'Data', 'Infrastructure', 'QA']) {
    assert.ok(!agents.includes(`### ${title}`), `${title} section moved out`);
  }
  assert.match(agents, /~\/\.claude\/rules\/aw-<domain>\.md/);
  assert.doesNotMatch(agents, /details:/);
  // The fallback the pointer names exists for every domain the hook can add.
  const compact = JSON.parse(outputs['.agents/rules-compact.json']);
  for (const domain of Object.keys(compact.domains)) {
    assert.ok(outputs[`.agents/rules/aw-${domain}.md`], `aw-${domain}.md fallback`);
  }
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

test('expandAntigravityGlobs expands nested and multiple braces, prefixes relative globs with **/, and deduplicates', () => {
  assert.equal(
    expandAntigravityGlobs(['**/{k8s,helm,deploy}/**/*.{yaml,yml}']),
    '**/k8s/**/*.yaml, **/k8s/**/*.yml, **/helm/**/*.yaml, **/helm/**/*.yml, **/deploy/**/*.yaml, **/deploy/**/*.yml',
  );
  assert.equal(
    expandAntigravityGlobs(['src/{a,{b,c},a}/index.{ts,tsx}']),
    '**/src/a/index.ts, **/src/a/index.tsx, **/src/b/index.ts, **/src/b/index.tsx, **/src/c/index.ts, **/src/c/index.tsx',
  );
  assert.equal(
    expandAntigravityGlobs(['ios/**', '.github/workflows/**', '**/*.dart', '/etc/hosts', 'ios/**']),
    '**/ios/**, **/.github/workflows/**, **/*.dart, /etc/hosts',
  );
});

test('each Antigravity rule file has trigger: glob frontmatter, expanded globs, and only its own domain rules', async () => {
  const outputs = await buildGlobalInstructions();
  const claudeRuleFiles = Object.keys(outputs).filter((path) => path.startsWith('.agents/rules/')).sort();
  const agRuleFiles = Object.entries(outputs).filter(([path]) => path.startsWith('.agents/antigravity-rules/')).sort(([a], [b]) => a.localeCompare(b));
  assert.equal(agRuleFiles.length, claudeRuleFiles.length);
  assert.ok(agRuleFiles.length >= 6);

  for (const [path, contents] of agRuleFiles) {
    const match = /^---\ntrigger: glob\ndescription: ("Apply .+ engineering rules when working on matching files\.")\nglobs: ("[^"]+")\n---\n\n# .+ rules\n\nGenerated from `global\.md` and `rule-manifest\.json`; do not edit\.\n\n/.exec(contents);
    assert.ok(match, `${path} Antigravity glob frontmatter and header`);
    const globsValue = JSON.parse(match[2]);
    assert.doesNotMatch(globsValue, /[{}]/, `${path} globs must have all braces expanded`);
    for (const pattern of globsValue.split(', ')) {
      assert.ok(pattern.startsWith('**/') || pattern.startsWith('/'), `${path} glob "${pattern}" must start with **/ or /`);
    }
    assert.match(contents, /- (MUST|SHOULD): /, path);
  }
  assert.match(outputs['.agents/antigravity-rules/aw-mobile.md'], /\*\*\/ios\/\*\*/);
  assert.match(outputs['.agents/antigravity-rules/aw-mobile.md'], /secure storage/);
  assert.doesNotMatch(outputs['.agents/antigravity-rules/aw-mobile.md'], /Handle errors explicitly|sanitize/i);
  assert.match(outputs['.agents/antigravity-rules/aw-infra.md'], /\*\*\/k8s\/\*\*\/\*\.yaml, \*\*\/k8s\/\*\*\/\*\.yml/);
  assert.match(outputs['.agents/antigravity-rules/aw-infra.md'], /\*\*\/\.github\/workflows\/\*\*/);
});

test('repo instruction files keep the workspace sections and the full digest', async () => {
  const outputs = await buildGeneratedInstructions();
  for (const path of ['CLAUDE.md', 'AGENTS.md']) {
    for (const marker of ['## Validation', '## Workspace Contract', '## Project Context', '## Answer Shape', '### Frontend', '### Mobile', 'details:']) {
      assert.ok(outputs[path].includes(marker), `${path} keeps ${marker}`);
    }
  }
});

test('AGENTS.md, read by Codex, Copilot and OpenCode, names no single app\'s memory', async () => {
  const project = await buildGeneratedInstructions();
  const global = await buildGlobalInstructions();
  for (const contents of [project['AGENTS.md'], global['.agents/global/AGENTS.md']]) {
    assert.match(contents, /Save project facts there, not in harness memory/);
    assert.doesNotMatch(contents, /Codex memory/);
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
    const claude = mirrors[`.agents/claude-agents/${name}.md`];
    const { fields: source } = await readSourceAgent(name);
    assert.equal(source.tier, EXPECTED_TIERS[name]);
    const effort = /^effort: (\w+)$/m.exec(claude)?.[1];
    assert.match(toml, new RegExp(`^name = "${name}"$`, 'm'));
    assert.match(toml, new RegExp(`^model = "${CODEX_MODEL_BY_TIER[source.tier]}"$`, 'm'), path);
    if (effort) assert.match(toml, new RegExp(`^model_reasoning_effort = "${effort}"$`, 'm'), path);
    assert.match(toml, /^sandbox_mode = "(read-only|workspace-write)"$/m);
    const body = claude.split(/^---$/m)[2].trim();
    assert.ok(toml.includes(`developer_instructions = '''\n${body}\n'''`), `${path} carries the agent's instructions verbatim`);
  }
  // Verified against `codex debug models --bundled`; every tier has its own model.
  assert.deepEqual({ ...CODEX_MODEL_BY_TIER }, { deep: 'gpt-6.2-sol', standard: 'gpt-6.1-sol', fast: 'gpt-6-luna' });
  assert.equal(new Set(Object.values(CODEX_MODEL_BY_TIER)).size, 3);
  for (const toml of Object.values(roles)) assert.doesNotMatch(toml, /max_turns|maxTurns/, 'Codex role TOMLs have no turn limit key');
});

test('agent frontmatter parses with CRLF endings and quotes, and refuses what would make broken TOML', () => {
  const crlf = '---\r\nname: scout\r\ndescription: "Finds things."\r\ntier: fast\r\n---\r\n\r\nBody line.\r\n';
  const { fields, body } = parseAgentDefinition('scout.md', crlf);
  assert.deepEqual([fields.name, fields.description, fields.tier, body], ['scout', 'Finds things.', 'fast', 'Body line.']);
  assert.throws(() => parseAgentDefinition('x.md', '---\nname: x\ntier: fast\n---\nb'), /needs a description/);
  assert.throws(() => parseAgentDefinition('x.md', '---\nname: x\ndescription: >\ntier: fast\n---\nb'), /multi-line YAML/);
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

test('each canonical agent becomes an Antigravity custom subagent with mapped model, tools, and sandbox policy', async () => {
  assert.deepEqual({ ...ANTIGRAVITY_MODEL_BY_TIER }, { deep: 'pro', standard: 'inherit', fast: 'flash' });
  assert.deepEqual(CLAUDE_TO_ANTIGRAVITY_TOOLS.Bash, ['run_command', 'manage_task']);

  const agents = await buildAntigravityAgents();
  assert.deepEqual(Object.keys(agents).sort(), [
    '.agents/agents/advisor.md',
    '.agents/agents/implementer.md',
    '.agents/agents/runner.md',
    '.agents/agents/scout.md',
  ]);

  const expectedByRole = {
    advisor: { model: 'pro', tools: ['read_file', 'send_message'] },
    implementer: { model: 'inherit', tools: ['read_file', 'edit_file', 'write_file', 'run_command', 'manage_task', 'send_message'] },
    runner: { model: 'flash', tools: ['run_command', 'manage_task', 'read_file', 'send_message'] },
    scout: { model: 'flash', tools: ['read_file', 'send_message'] },
  };

  for (const [role, expected] of Object.entries(expectedByRole)) {
    const path = `.agents/agents/${role}.md`;
    const contents = agents[path];
    const canonical = await readSourceAgent(role);
    const expectedFrontmatter = [
      '---',
      `name: ${role}`,
      `description: ${JSON.stringify(canonical.fields.description)}`,
      'tools:',
      ...expected.tools.map((tool) => `  - ${tool}`),
      'subagent: true',
      'mainAgent: false',
      `model: ${expected.model}`,
      'commandExecutionPolicy: sandbox',
      '---',
      '',
      `<!-- Generated from .aw_registry/workspace/agents/${role}.md by scripts/sync-instructions.mjs; do not edit. -->`,
      '',
      canonical.body,
      '',
    ].join('\n');
    assert.equal(contents, expectedFrontmatter, path);
  }
});

test('buildAntigravityAgents maps web/multi-edit tools and throws on unknown tier or unmapped tool', async (t) => {
  const scratch = await realpath(await mkdtemp(join(tmpdir(), 'aw-ag-agents-')));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  await writeFile(
    join(scratch, 'researcher.md'),
    '---\nname: researcher\ndescription: Web + multi-edit agent.\ntier: deep\ntools: MultiEdit, WebSearch, WebFetch\n---\n\nResearch body.\n',
  );
  const valid = await buildAntigravityAgents(scratch);
  assert.match(valid['.agents/agents/researcher.md'], /tools:\n  - edit_file\n  - search_web\n  - send_message\n/);
  assert.match(valid['.agents/agents/researcher.md'], /^model: pro$/m);

  await writeFile(
    join(scratch, 'bad-model.md'),
    '---\nname: bad-model\ndescription: Unknown tier.\ntier: unknown-tier\ntools: Read\n---\n\nBody.\n',
  );
  await assert.rejects(buildAntigravityAgents(scratch), /bad-model\.md:.*unknown model tier "unknown-tier"/);
  await rm(join(scratch, 'bad-model.md'));

  await writeFile(
    join(scratch, 'bad-tool.md'),
    '---\nname: bad-tool\ndescription: Unmapped tool.\ntier: fast\ntools: Read, NotebookEdit\n---\n\nBody.\n',
  );
  await assert.rejects(buildAntigravityAgents(scratch), /bad-tool\.md:.*NotebookEdit/);
});

test('stale file pruning and --check drift detection cover all 5 generated .agents directories', async () => {
  await sync();
  const staleTargets = [
    { file: fromRepoRoot('.agents', 'rules', 'aw-stale-all5.md'), pattern: /rules\/aw-stale-all5\.md \(stale\)/ },
    { file: fromRepoRoot('.agents', 'antigravity-rules', 'aw-stale-all5.md'), pattern: /antigravity-rules\/aw-stale-all5\.md \(stale\)/ },
    { file: fromRepoRoot('.agents', 'claude-agents', 'aw-stale-all5.md'), pattern: /claude-agents\/aw-stale-all5\.md \(stale\)/ },
    { file: fromRepoRoot('.agents', 'agents', 'aw-stale-all5.md'), pattern: /agents\/aw-stale-all5\.md \(stale\)/ },
    { file: fromRepoRoot('.agents', 'codex-agents', 'aw-stale-all5.toml'), pattern: /codex-agents\/aw-stale-all5\.toml \(stale\)/ },
  ];
  try {
    for (const { file } of staleTargets) await writeFile(file, 'stale\n');
    await assert.rejects(sync('--check'), (error) => {
      for (const { pattern } of staleTargets) assert.match(error.stderr, pattern);
      return true;
    });
    await sync();
    for (const { file } of staleTargets) {
      await assert.rejects(readFile(file, 'utf8'), { code: 'ENOENT' });
    }
    await sync('--check');
  } finally {
    for (const { file } of staleTargets) await rm(file, { force: true });
  }

  for (const rel of [
    ['.agents', 'global', 'GEMINI.md'],
    ['.agents', 'antigravity-rules', 'aw-mobile.md'],
    ['.agents', 'agents', 'scout.md'],
  ]) {
    const target = fromRepoRoot(...rel);
    const original = await readFile(target, 'utf8');
    await writeFile(target, `${original}drift\n`);
    try {
      await assert.rejects(sync('--check'), new RegExp(rel.at(-1).replace('.', '\\.')));
    } finally {
      await writeFile(target, original);
    }
  }
  await sync('--check');
});

test('windows installer and uninstaller handle the global files and rules link', async () => {
  for (const script of ['install-aw-windows.ps1', 'uninstall-aw-windows.ps1']) {
    const contents = await readFile(fromRepoRoot('scripts', script), 'utf8');
    assert.match(contents, /\.agents\/global\/CLAUDE\.md/, script);
    assert.match(contents, /\.agents\/global\/AGENTS\.md/, script);
    assert.match(contents, /\.claude\/rules/, script);
  }
});

test('a read-only agent gets no shell or write tool in any app', async () => {
  const antigravity = await buildAntigravityAgents();
  const copilot = await buildCopilotAgents();
  const cursor = await buildCursorAgents();
  const opencode = await buildOpenCodeAgents();
  for (const role of ['scout', 'advisor']) {
    assert.doesNotMatch(antigravity[`.agents/agents/${role}.md`], /run_command|manage_task|edit_file|write_file/, role);
    const copilotTools = JSON.parse(/^tools: (.*)$/m.exec(copilot[`.agents/copilot-agents/${role}.agent.md`])[1]);
    assert.ok(!copilotTools.includes('execute') && !copilotTools.includes('edit'), `${role}: ${copilotTools}`);
    assert.match(cursor[`.agents/cursor-agents/${role}.md`], /^readonly: true$/m, role);
    assert.match(opencode[`.agents/opencode-agents/${role}.md`], /^permission:\n {2}edit: deny\n {2}bash: deny$/m, role);
  }
  for (const role of ['implementer', 'runner']) {
    assert.match(cursor[`.agents/cursor-agents/${role}.md`], /^readonly: false$/m, role);
    assert.doesNotMatch(opencode[`.agents/opencode-agents/${role}.md`], /permission:/, role);
    assert.ok(JSON.parse(/^tools: (.*)$/m.exec(copilot[`.agents/copilot-agents/${role}.agent.md`])[1]).includes('execute'), role);
  }
  assert.equal(agentSandbox('x.md', { tools: 'Read, Grep' }), 'read-only');
  assert.equal(agentSandbox('x.md', { tools: 'Read, MultiEdit' }), 'workspace-write');
  assert.throws(() => agentSandbox('x.md', { codexSandbox: 'danger-full-access' }), /read-only or workspace-write/);
});

test('Copilot, Cursor and OpenCode get one native agent file per canonical agent, with its instructions', async () => {
  const builds = {
    copilot: [await buildCopilotAgents(), (role) => `.agents/copilot-agents/${role}.agent.md`],
    cursor: [await buildCursorAgents(), (role) => `.agents/cursor-agents/${role}.md`],
    opencode: [await buildOpenCodeAgents(), (role) => `.agents/opencode-agents/${role}.md`],
  };
  for (const [app, [outputs, pathFor]] of Object.entries(builds)) {
    assert.equal(Object.keys(outputs).length, 4, app);
    for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
      const contents = outputs[pathFor(role)];
      const { fields, body } = await readSourceAgent(role);
      assert.ok(contents.startsWith('---\n'), `${app}/${role} has frontmatter`);
      assert.ok(contents.includes(`description: ${JSON.stringify(fields.description)}`), `${app}/${role}`);
      assert.ok(contents.includes(body), `${app}/${role} carries the instructions verbatim`);
      // Copilot and OpenCode model ids are not verified, so their agents inherit the session model.
      if (app !== 'cursor') assert.doesNotMatch(contents.split('---')[1], /^model:/m, `${app}/${role}`);
    }
  }
  assert.match(builds.cursor[0]['.agents/cursor-agents/scout.md'], /^model: fast$/m);
  assert.match(builds.cursor[0]['.agents/cursor-agents/advisor.md'], /^model: inherit$/m);
  assert.match(builds.opencode[0]['.agents/opencode-agents/runner.md'], /^mode: subagent$/m);
  assert.deepEqual(new Set(Object.values(CLAUDE_TO_COPILOT_TOOLS)), new Set(['read', 'search', 'edit', 'execute', 'web']));
});

test('each path-scoped domain becomes a Copilot instructions file with brace-free applyTo globs', async () => {
  const global = await buildGlobalInstructions();
  const files = Object.keys(global).filter((path) => path.startsWith('.agents/copilot-instructions/')).sort();
  const rulesFiles = Object.keys(global).filter((path) => path.startsWith('.agents/rules/aw-'));
  assert.equal(files.length, rulesFiles.length);
  for (const path of files) {
    assert.match(path, /\/aw-[a-z-]+\.instructions\.md$/);
    const applyTo = JSON.parse(/^applyTo: (.*)$/m.exec(global[path])[1]);
    assert.ok(applyTo.length > 0 && !/[{}]/.test(applyTo), `${path}: ${applyTo}`);
  }
  const frontend = global['.agents/copilot-instructions/aw-frontend.instructions.md'];
  assert.ok(JSON.parse(/^applyTo: (.*)$/m.exec(frontend)[1]).split(',').includes('**/*.tsx'));
  assert.match(frontend, /design tokens/);
});

test('rules-compact.json holds every path-scoped domain within the size cap, with expanded globs', async () => {
  const global = await buildGlobalInstructions();
  const compact = JSON.parse(global['.agents/rules-compact.json']);
  assert.equal(compact.version, 1);
  const domains = Object.keys(global).filter((p) => p.startsWith('.agents/rules/aw-')).map((p) => p.slice('.agents/rules/aw-'.length, -3)).sort();
  assert.deepEqual(Object.keys(compact.domains).sort(), domains);
  for (const [domain, { title, globs, text }] of Object.entries(compact.domains)) {
    assert.ok(title && text.length > 0 && text.length <= MAX_COMPACT_RULE_CHARS, `${domain}: ${text.length}`);
    assert.doesNotMatch(text, /\(details:/, domain);
    assert.ok(globs.length > 0 && globs.every((glob) => !/[{}]/.test(glob)), domain);
  }
  assert.ok(compact.domains.frontend.globs.includes('**/*.tsx'));
  assert.match(compact.domains.qa.text, /MUST: Stop every process/);
});

test('an agent with an unknown tier fails every per-app build, and a missing tier is refused', async (t) => {
  const scratch = await realpath(await mkdtemp(join(tmpdir(), 'aw-bad-tier-')));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  await writeFile(join(scratch, 'odd.md'), '---\nname: odd\ndescription: Bad tier.\ntier: ultra\ntools: Read\n---\n\nBody.\n');
  await assert.rejects(buildClaudeAgents(scratch), /odd\.md:.*unknown model tier "ultra"/);
  await assert.rejects(buildCursorAgents(scratch), /odd\.md:.*unknown model tier/);
  await assert.rejects(buildAntigravityAgents(scratch), /odd\.md:.*unknown model tier/);
  assert.throws(() => parseAgentDefinition('x.md', '---\nname: x\ndescription: d\n---\nb'), /needs a tier/);
});

test('global instructions route swarms to aw-memory swarm run and fit the cap', async () => {
  const outputs = await buildGlobalInstructions();
  for (const path of ['.agents/global/CLAUDE.md', '.agents/global/AGENTS.md']) {
    assert.match(outputs[path], /2\+ parallel workers are a swarm: `aw-memory swarm run --plan <file>`, no native tools/, path);
    assert.ok(Buffer.byteLength(outputs[path]) <= 4300, path);
  }
});
