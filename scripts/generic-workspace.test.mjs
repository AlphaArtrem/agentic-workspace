import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { execFile as execFileCallback } from 'node:child_process';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  externalSkillDirs,
  generatedSkillsDir,
  registryPath,
  registryRoot,
  repoRoot as root,
} from './lib/paths.mjs';
import {
  MIRROR_CATEGORIES,
  MIRROR_SLUG_PREFIX,
  deriveMirrorSlug,
  loadRegisteredReferences,
  loadRegisteredSkills,
  loadRegistry,
  loadRegistrySchema,
} from './lib/registry.mjs';
import { buildMirrorContents, buildReferenceMirrorMap, buildSkillMirrorMap, rewriteSkillName } from './lib/mirror.mjs';
import { compileRulesDigest, loadRuleManifest } from './lib/rules.mjs';
import { loadNeutralityPatterns } from './lib/neutrality.mjs';
import { buildDocsCatalog, websiteDir } from './lib/docs-catalog.mjs';
import { findInstallabilityFailures } from './installability-smoke-test.mjs';

const execFile = promisify(execFileCallback);

const ignoredDirs = new Set([
  '.docusaurus',
  '.git',
  '.worktrees',
  'node_modules',
  'worktrees',
]);

const ignoredFiles = new Set([
  'scripts/generic-workspace.test.mjs',
  // npm lockfile integrity hashes can resemble secret-like tokens.
  'website/package-lock.json',
]);
const ignoredPathPrefixes = [
  '.aw_registry/quality/',
  // Docusaurus production build output (gitignored).
  'website/build/',
];

const textExtensions = new Set([
  '.css',
  '.html',
  '.js',
  '.json',
  '.jsx',
  '.md',
  '.mdx',
  '.mjs',
  '.scss',
  '.sh',
  '.svg',
  '.toml',
  '.txt',
  '.yaml',
  '.yml',
]);

// Shared with project-memory sharing (scripts/lib/memory/federation.mjs) so
// both apply the same neutrality rules; the patterns live in
// .aw_registry/quality/neutrality-patterns.json.
const bannedPatterns = await loadNeutralityPatterns();

const minimumSkillCount = 20;

async function collectTextFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    if (entry.name === '.DS_Store') continue;

    const fullPath = join(dir, entry.name);
    const relPath = relative(root, fullPath);

    if (entry.isDirectory()) {
      const dirPath = `${relPath}/`;
      if (
        !ignoredDirs.has(entry.name)
        && !ignoredPathPrefixes.some((prefix) => dirPath.startsWith(prefix))
      ) {
        files.push(...await collectTextFiles(fullPath));
      }
      continue;
    }

    if (
      !entry.isFile()
      || ignoredFiles.has(relPath)
      || ignoredPathPrefixes.some((prefix) => relPath.startsWith(prefix))
    ) continue;

    const extension = entry.name.includes('.')
      ? entry.name.slice(entry.name.lastIndexOf('.'))
      : '';

    if (textExtensions.has(extension)) {
      files.push(fullPath);
    }
  }

  return files;
}

async function collectSkillFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = join(dir, entry.name);

    if (entry.isDirectory() && dir === generatedSkillsDir && externalSkillDirs.includes(entry.name)) {
      continue;
    }

    if (entry.isDirectory()) {
      files.push(...await collectSkillFiles(fullPath));
      continue;
    }

    if (entry.isFile() && entry.name === 'SKILL.md') {
      files.push(fullPath);
    }
  }

  return files.sort();
}

async function collectFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    if (entry.name === '.DS_Store') continue;

    const fullPath = join(dir, entry.name);

    if (entry.isDirectory()) {
      files.push(...await collectFiles(fullPath));
      continue;
    }

    if (entry.isFile()) {
      files.push(fullPath);
    }
  }

  return files.sort();
}

async function pathExists(file) {
  try {
    await stat(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function parseFrontmatter(contents) {
  const match = contents.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) return null;

  const lines = match[1].split('\n');
  const data = {};

  for (const line of lines) {
    const fieldMatch = line.match(/^([A-Za-z0-9_-]+):\s*(.+)\s*$/);
    if (fieldMatch) {
      data[fieldMatch[1]] = fieldMatch[2].replace(/^["']|["']$/g, '');
    }
  }

  return data;
}

function humanizeSkillName(name) {
  const [, localName = name] = name.split(':');

  return localName
    .split('-')
    .map((part) => {
      if (part === 'api') return 'API';
      if (part === 'aw') return 'AW';
      if (part === 'bdd') return 'BDD';
      if (part === 'e2e') return 'E2E';
      if (part === 'i18n') return 'i18n';
      if (part === 'prd') return 'PRD';
      if (part === 'sdet') return 'SDET';
      return part[0].toUpperCase() + part.slice(1);
    })
    .join(' ');
}

function uniqueValues(entries, field) {
  const seen = new Map();

  for (const entry of entries) {
    const value = field(entry);
    if (!value) continue;
    const matches = seen.get(value) ?? [];
    matches.push(entry);
    seen.set(value, matches);
  }

  return [...seen.entries()]
    .filter(([, matches]) => matches.length > 1)
    .map(([value, matches]) => `${value}: ${matches.map((entry) => entry.path).join(', ')}`);
}

test('workspace text files do not contain company-specific or secret-like placeholders', async () => {
  const files = await collectTextFiles(root);
  const matches = [];

  for (const file of files) {
    const contents = await readFile(file, 'utf8');
    const relPath = relative(root, file);

    for (const pattern of bannedPatterns) {
      if (pattern.test(contents) || pattern.test(relPath)) {
        matches.push(`${relPath}: ${pattern}`);
      }
    }
  }

  assert.deepEqual(matches, []);
});

test('generic workspace documentation entry points exist', async () => {
  const requiredFiles = [
    'README.md',
    '.aw_registry/workspace/instructions/agent-workspace.md',
    'website/docs/index.mdx',
    'website/docs/concepts/workspace-structure.md',
    'website/docs/concepts/engineering-principles.md',
    'website/docs/concepts/rules-system.md',
    'website/docs/guides/onboard-a-project.md',
    'website/docs/guides/tool-integration.md',
  ];

  for (const file of requiredFiles) {
    const fileStat = await stat(join(root, file));
    assert.equal(fileStat.isFile(), true, `${file} should exist`);
  }
});

test('registry schema exists and declares the required registry contract', async () => {
  const schema = await loadRegistrySchema();

  assert.equal(schema.type, 'object');
  assert.deepEqual(schema.required, ['version', 'generatedAt', 'entries']);
  assert.equal(schema.properties.entries.type, 'array');
  assert.deepEqual(
    schema.properties.entries.items.required,
    ['name', 'type', 'path', 'description'],
  );
});

test('registry entries point to existing files and all canonical registry files are registered', async () => {
  const registry = await loadRegistry();
  const registeredPaths = new Set(registry.entries.map((entry) => entry.path));
  const registeredSkillDirs = registry.entries
    .filter((entry) => entry.path.endsWith('/SKILL.md'))
    .map((entry) => `${dirname(entry.path)}/`);
  const canonicalFiles = (await collectFiles(registryRoot))
    .map((file) => relative(registryRoot, file))
    .filter((file) => !['registry.json', 'registry.schema.json', 'fidelity-map.json', 'AW-PROTOCOL.md'].includes(file))
    .filter((file) => !file.startsWith('quality/'))
    .filter((file) => !file.startsWith('evals/'))
    // Subagent definitions are mirrored by sync-instructions into .agents/agents, not the registry.
    .filter((file) => !file.startsWith('workspace/agents/'))
    // Sibling files (launchers, templates, nested references) travel with a registered skill.
    .filter((file) => file.endsWith('/SKILL.md') || !registeredSkillDirs.some((dir) => file.startsWith(dir)));

  const missingRegisteredFiles = [];
  for (const entry of registry.entries) {
    const entryPath = join(registryRoot, entry.path);

    if (!(await pathExists(entryPath))) {
      missingRegisteredFiles.push(`${entry.name}: ${entry.path}`);
    }
  }

  const unregisteredCanonicalFiles = canonicalFiles.filter((file) => !registeredPaths.has(file));

  assert.deepEqual(missingRegisteredFiles, []);
  assert.deepEqual(unregisteredCanonicalFiles, []);
});

test('registry names, paths, and mirror slugs stay unique and well formed', async () => {
  const registry = await loadRegistry();
  const skills = registry.entries.filter((entry) => entry.type === 'skill');
  const invalidTypes = registry.entries
    .filter((entry) => !['reference', 'skill'].includes(entry.type))
    .map((entry) => `${entry.name}: ${entry.type}`);
  const invalidMirrorSlugs = skills
    .map((entry) => ({ entry, slug: deriveMirrorSlug(entry) }))
    .filter(({ slug }) => !new RegExp(`^${MIRROR_SLUG_PREFIX}-[a-z0-9]+(?:-[a-z0-9]+)*$`).test(slug))
    .map(({ entry, slug }) => `${entry.name}: ${slug}`);

  assert.deepEqual(invalidTypes, []);
  assert.deepEqual(uniqueValues(registry.entries, (entry) => entry.name), []);
  assert.deepEqual(uniqueValues(registry.entries, (entry) => entry.path), []);
  assert.deepEqual(uniqueValues(skills, deriveMirrorSlug), []);
  assert.deepEqual(invalidMirrorSlugs, []);
});

test('every registry domain maps to a distinct mirror category', async () => {
  const registry = await loadRegistry();
  const domains = [...new Set(registry.entries.map((entry) => entry.domain))].sort();
  const unmappedDomains = domains.filter((domain) => !MIRROR_CATEGORIES[domain]);
  const categories = Object.values(MIRROR_CATEGORIES);

  assert.deepEqual(unmappedDomains, []);
  assert.equal(new Set(categories).size, categories.length);
});

// A slug like `aw-flutter-flutter-unit-tests` reads badly in a skill picker, and
// picker readability is the reason the prefix exists. Any new stutter has to be
// resolved with an explicit mirrorSlug rather than shipped.
test('mirror slugs do not repeat their own category', async () => {
  const registry = await loadRegistry();
  const stutters = registry.entries
    .filter((entry) => entry.type === 'skill')
    .map((entry) => ({
      entry,
      category: MIRROR_CATEGORIES[entry.domain],
      base: entry.mirrorSlug ?? entry.path.split('/').at(-2),
    }))
    .filter(({ category, base }) => category
      .split('-')
      .some((segment) => base.startsWith(`${segment}-`)))
    .map(({ entry, base }) => `${entry.name}: ${deriveMirrorSlug(entry)} (base ${base})`);

  assert.deepEqual(stutters, []);
});

test('registry entries include the required fields declared by the schema', async () => {
  const registry = await loadRegistry();
  const invalidEntries = registry.entries
    .filter((entry) => !entry.name || !entry.type || !entry.path || !entry.description)
    .map((entry, index) => `entry-${index}: ${JSON.stringify(entry)}`);

  assert.deepEqual(invalidEntries, []);
});

test('registry lifecycle metadata stays complete and internally consistent', async () => {
  const registry = await loadRegistry();
  const registryNames = new Set(registry.entries.map((entry) => entry.name));
  const skillPhases = new Set(['plan', 'build', 'review', 'ship', 'operate']);
  const invalidEntries = registry.entries
    .filter((entry) => !entry.status || !entry.domain)
    .map((entry) => entry.name);
  const invalidPhases = registry.entries
    .filter((entry) => entry.type === 'skill')
    .filter((entry) => !Array.isArray(entry.phases)
      || entry.phases.length === 0
      || entry.phases.some((phase) => !skillPhases.has(phase)))
    .map((entry) => entry.name);
  const invalidDeprecatedEntries = registry.entries
    .filter((entry) => entry.status === 'deprecated')
    .filter((entry) => !entry.replacement || !registryNames.has(entry.replacement))
    .map((entry) => entry.name);

  assert.deepEqual(invalidEntries, []);
  assert.deepEqual(invalidPhases, []);
  assert.deepEqual(invalidDeprecatedEntries, []);
});

test('skills with deterministic eval fixtures are marked stable', async () => {
  const registry = await loadRegistry();
  const entriesByName = new Map(registry.entries.map((entry) => [entry.name, entry]));
  const fixtureFiles = (await collectFiles(join(root, '.aw_registry', 'evals', 'fixtures')))
    .filter((file) => file.endsWith('.json'));
  const unstableFixtureTargets = [];

  for (const file of fixtureFiles) {
    const fixture = JSON.parse(await readFile(file, 'utf8'));
    const target = entriesByName.get(fixture.skill);
    if (!target || target.status !== 'stable') {
      unstableFixtureTargets.push(fixture.skill);
    }
  }

  assert.deepEqual(unstableFixtureTargets, []);
});

test('skill frontmatter names match registry names', async () => {
  const registry = await loadRegistry();
  const mismatches = [];

  for (const entry of registry.entries) {
    if (entry.type !== 'skill') continue;

    const contents = await readFile(join(registryRoot, entry.path), 'utf8');
    const frontmatter = parseFrontmatter(contents);

    if (frontmatter?.name !== entry.name) {
      mismatches.push(`${entry.path}: registry=${entry.name} frontmatter=${frontmatter?.name}`);
    }
  }

  assert.deepEqual(mismatches, []);
});

test('registered canonical skills exist with required metadata', async () => {
  const skills = await loadRegisteredSkills();

  assert.ok(
    skills.length >= minimumSkillCount,
    `expected at least ${minimumSkillCount} canonical skills, found ${skills.length}`,
  );

  for (const { canonicalPath: file, path: registrySkillPath } of skills) {
    const contents = await readFile(file, 'utf8');
    const frontmatter = parseFrontmatter(contents);
    const relPath = relative(root, file);

    assert.ok(frontmatter, `${relPath} must have frontmatter`);
    assert.ok(frontmatter.name, `${relPath} must define frontmatter name`);
    assert.ok(frontmatter.description, `${relPath} must define frontmatter description`);
    assert.ok(
      registrySkillPath.endsWith('/SKILL.md'),
      `${registrySkillPath} must point to a canonical SKILL.md file`,
    );

    for (const pattern of bannedPatterns) {
      assert.equal(
        pattern.test(relPath) || pattern.test(contents),
        false,
        `${relPath} contains banned token matching ${pattern}`,
      );
    }
  }
});

test('generated .agents skill mirror matches canonical registry skills', async () => {
  const skills = await loadRegisteredSkills();
  const references = await loadRegisteredReferences();
  const referenceMirrorMap = buildReferenceMirrorMap(references);
  const skillMirrorMap = buildSkillMirrorMap(skills);
  const generated = await collectSkillFiles(generatedSkillsDir);

  const canonicalRelative = skills.map(({ slug }) => `${slug}/SKILL.md`).sort();
  const generatedRelative = generated.map((file) => relative(generatedSkillsDir, file)).sort();

  assert.deepEqual(
    generatedRelative,
    canonicalRelative,
    'generated skill mirror must contain the same skill files as the canonical registry',
  );

  for (let index = 0; index < skills.length; index += 1) {
    const relativeSkillPath = canonicalRelative[index];
    const matchingSkill = skills.find(({ slug }) => `${slug}/SKILL.md` === relativeSkillPath);
    const expectedGeneratedContents = buildMirrorContents({
      contents: await readFile(matchingSkill.canonicalPath, 'utf8'),
      canonicalPath: matchingSkill.canonicalPath,
      slug: matchingSkill.slug,
      referenceMirrorMap,
      skillMirrorMap,
    });
    const generatedContents = await readFile(join(generatedSkillsDir, relativeSkillPath), 'utf8');

    assert.equal(
      generatedContents,
      expectedGeneratedContents,
      `${relativeSkillPath} must exactly match the canonical skill source`,
    );
  }
});

// Docs site paths produced by generators (gitignored). Their links are checked
// by the generators and the Docusaurus build, not by this hand-written-page scan.
const generatedDocsPrefixes = [
  'website/docs/catalog/',
  'website/docs/reference/generated/',
];
const generatedDocsFiles = new Set([
  'website/docs/reference/reports/coverage-matrix.md',
  'website/docs/reference/reports/fidelity-report.md',
]);

function isHandWrittenDocsPage(file) {
  const relPath = relative(root, file).split(sep).join('/');
  if (!relPath.endsWith('.md') && !relPath.endsWith('.mdx')) return false;
  if (generatedDocsFiles.has(relPath)) return false;
  return !generatedDocsPrefixes.some((prefix) => relPath.startsWith(prefix));
}

test('markdown links resolve for registry and workspace docs', async () => {
  const docsFiles = (await collectFiles(join(root, 'website', 'docs'))).filter(isHandWrittenDocsPage);
  const markdownFiles = [
    ...(await collectFiles(registryRoot)).filter((file) => file.endsWith('.md')),
    ...docsFiles,
    join(root, 'README.md'),
    join(root, '.aw_registry', 'workspace', 'instructions', 'agent-workspace.md'),
  ];
  const brokenLinks = [];
  const syncDocsOutput = await buildDocsCatalog();
  const markdownLinkPattern = /!?\[[^\]]+\]\(([^)]+)\)/g;

  for (const file of markdownFiles) {
    const contents = await readFile(file, 'utf8');
    let match;

    while ((match = markdownLinkPattern.exec(contents)) !== null) {
      const target = match[1].trim();
      const [href] = target.split('#');

      if (
        href === ''
        || /^[a-z][a-z0-9+.-]*:/i.test(href)
        || href.startsWith('mailto:')
      ) {
        continue;
      }

      // Site-absolute routes break when the docs site is served under a base
      // path; link to files with relative paths instead.
      if (href.startsWith('/')) {
        brokenLinks.push(`${relative(root, file)} -> ${target} (use a relative file link)`);
        continue;
      }

      const resolvedTarget = resolve(dirname(file), href);
      // Generated docs pages are gitignored, so compare against what
      // scripts/sync-docs.mjs would write rather than the working tree.
      const websiteRelative = relative(websiteDir, resolvedTarget).split(sep).join('/');
      if (generatedDocsPrefixes.some((prefix) => `website/${websiteRelative}`.startsWith(prefix))) {
        if (!syncDocsOutput.has(websiteRelative)) {
          brokenLinks.push(`${relative(root, file)} -> ${target} (not produced by scripts/sync-docs.mjs)`);
        }
        continue;
      }
      if (!(await pathExists(resolvedTarget))) {
        brokenLinks.push(`${relative(root, file)} -> ${target}`);
      }
    }
  }

  assert.deepEqual(brokenLinks, []);
});

test('registry docs describe the source-of-truth contract instead of a hardcoded catalog snapshot', async () => {
  const registry = await loadRegistry();
  const docs = {
    agentRegistry: await readFile(join(root, 'website', 'docs', 'concepts', 'registry.md'), 'utf8'),
    readme: await readFile(join(root, 'README.md'), 'utf8'),
  };
  const allDocs = Object.values(docs).join('\n');
  const skillSubtrees = [...new Set(
    registry.entries
      .filter((entry) => entry.type === 'skill')
      .map((entry) => entry.path.replace(/\/[^/]+\/SKILL\.md$/, '/')),
  )].sort();
  const missingSubtrees = skillSubtrees.filter((subtree) => !allDocs.includes(`.aw_registry/${subtree}`));

  assert.deepEqual(missingSubtrees, []);
  assert.match(docs.agentRegistry, /registry\.json.*source of truth/i);
  assert.match(docs.agentRegistry, /mirrorSlug/);
  assert.match(docs.agentRegistry, /coverage-matrix\.md/i);
  assert.match(docs.agentRegistry, /fidelity-report\.md/i);
  assert.match(docs.readme, /registry\.json.*source of truth/i);
  assert.match(docs.readme, /mirrorSlug/);
  assert.doesNotMatch(docs.agentRegistry, /## Included Skills/);
  assert.doesNotMatch(docs.readme, /The current skill set covers:/);
});

test('universal authoring rules encode clarity, single responsibility, and DRY guidance', async () => {
  const manifest = await loadRuleManifest();
  const engineeringPrinciples = await readFile(
    join(registryRoot, 'workspace', 'references', 'software-engineering-principles.md'),
    'utf8',
  );
  const ruleIds = new Set(manifest.rules.map((rule) => rule.id));

  assert.match(engineeringPrinciples, /clarity over cleverness/i);
  assert.match(engineeringPrinciples, /single responsibility/i);
  assert.match(engineeringPrinciples, /\bDRY\b/i);

  assert.equal(ruleIds.has('universal/clarity-over-cleverness'), true);
  assert.equal(ruleIds.has('universal/single-responsibility'), true);
  assert.equal(ruleIds.has('universal/dry-abstractions'), true);
  assert.equal(ruleIds.has('universal/ponytail-simplification'), true);
});

test('compiled rules digest reaches every generated instruction surface', async () => {
  const manifest = await loadRuleManifest();
  const registry = await loadRegistry();
  const digest = compileRulesDigest(manifest, registry);

  assert.match(digest, /## Engineering Rules/);
  assert.match(digest, /### Always/);
  assert.match(digest, /### Never/);
  assert.match(digest, /- MUST: /);
  assert.doesNotMatch(digest, /\.aw_rules\//, 'digest must not point at repo-relative rule paths');

  const generatedRules = await readFile(join(root, '.aw_rules', 'AGENTS.md'), 'utf8');
  assert.equal(generatedRules.includes(digest.trim()), true, '.aw_rules/AGENTS.md must embed the compiled digest');

  for (const rule of manifest.rules) {
    if (!rule.reference) continue;
    const entry = registry.entries.find(
      (candidate) => candidate.type === 'reference' && candidate.name === rule.reference,
    );
    assert.ok(entry, `${rule.id} must point at a registered reference`);
  }
});

test('portable restoration backlog is documented and restored wave skills are registered', async () => {
  const backlogPath = join(root, 'website', 'docs', 'contributing', 'portable-restoration-backlog.md');
  const registry = await loadRegistry();
  const registeredSkillNames = new Set(
    registry.entries.filter((entry) => entry.type === 'skill').map((entry) => entry.name),
  );
  const requiredSkills = [
    'platform-frontend:authentication',
    'platform-frontend:nextjs-development',
    'platform-frontend:react-component-patterns',
    'platform-frontend:shared-packages',
    'platform-frontend:vue-development',
    'platform-frontend:vitest-setup',
    'platform-frontend:build-tooling',
    'platform-design:design-typography',
    'platform-design:component-implementation-patterns',
    'platform-design:layout-spacing-guidance',
    'platform-services:async-endpoint-worker-pattern',
    'platform-services:fastapi-development',
    'platform-services:events-architecture',
    'platform-services:tenant-isolation-audit',
    'platform-frontend:accessibility-semantic-implementation',
    'platform-review:pr-diff-intake',
    'platform-review:pr-scope-analysis',
    'platform-review:multi-reviewer-code-review',
  ];

  assert.equal((await stat(backlogPath)).isFile(), true, 'portable restoration backlog doc should exist');

  for (const skillName of requiredSkills) {
    assert.equal(registeredSkillNames.has(skillName), true, `${skillName} should be registered`);
  }
});

test('canonical skill quality validation passes for the registered skill set', async () => {
  await assert.doesNotReject(
    execFile('node', ['scripts/validate-skill-quality.mjs'], { cwd: root }),
  );
});

// Runs the real eval runner against a scratch copy so the working tree's
// fixtures are never touched.
test('skill evals report a fixture without an expected file instead of crashing', async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'aw-skill-evals-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  for (const dir of ['scripts', '.aw_registry']) {
    await cp(join(root, dir), join(scratch, dir), { recursive: true });
  }

  const fixtureName = 'unpaired-fixture.json';
  await writeFile(
    join(scratch, '.aw_registry', 'evals', 'fixtures', fixtureName),
    `${JSON.stringify({ skill: 'workspace:code-review', prompt: 'Review this change.' })}\n`,
  );

  await assert.rejects(
    execFile(process.execPath, [join(scratch, 'scripts', 'run-skill-evals.mjs')], { cwd: scratch }),
    (error) => {
      assert.equal(error.code, 1);
      assert.match(
        error.stderr,
        /\.aw_registry\/evals\/fixtures\/unpaired-fixture\.json: missing expected file \.aw_registry\/evals\/expected\/unpaired-fixture\.json/,
      );
      assert.doesNotMatch(error.stderr, /ENOENT/);
      return true;
    },
  );
});

// The Claude desktop app syncs its own skills into .agents/skills/synced/ when a
// home skills folder links to this mirror. Those files are not ours: a new
// install must not receive them, and their links are not ours to check.
test('installability smoke test leaves out folders another tool keeps in the mirror', async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'aw-installability-fixture-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const agentsRoot = join(scratch, '.agents');
  const ownSkill = join(agentsRoot, 'skills', 'aw-core-example', 'SKILL.md');
  const syncedSkill = join(agentsRoot, 'skills', externalSkillDirs[0], 'org-skill', 'SKILL.md');

  await mkdir(dirname(ownSkill), { recursive: true });
  await mkdir(dirname(syncedSkill), { recursive: true });
  await mkdir(join(agentsRoot, 'references'), { recursive: true });
  await writeFile(ownSkill, '# Example\n\nA portable skill.\n');
  await writeFile(syncedSkill, '# Org skill\n\nSee [the guide](missing-guide.md).\n');

  assert.deepEqual(await findInstallabilityFailures({ sourceAgentsRoot: agentsRoot }), []);

  // Control: the same broken link in a mirror-owned skill still fails.
  await writeFile(ownSkill, '# Example\n\nSee [the guide](missing-guide.md).\n');
  const failures = await findInstallabilityFailures({ sourceAgentsRoot: agentsRoot });
  assert.equal(failures.length, 1);
  assert.match(failures[0], /^broken relative link: .*aw-core-example\/SKILL\.md -> missing-guide\.md$/);
});

// Runs the real sync against a scratch copy so the working tree's mirror (and
// any desktop-synced skills in it) is never touched.
test('sync-skills keeps folders another tool keeps in the mirror', async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'aw-sync-external-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  for (const dir of ['scripts', '.aw_registry']) {
    await cp(join(root, dir), join(scratch, dir), { recursive: true });
  }

  const syncedSkill = join(scratch, '.agents', 'skills', externalSkillDirs[0], 'org-skill', 'SKILL.md');
  await mkdir(dirname(syncedSkill), { recursive: true });
  await writeFile(syncedSkill, '# Org skill\n');

  await execFile(process.execPath, [join(scratch, 'scripts', 'sync-skills.mjs')], { cwd: scratch });
  assert.equal(await readFile(syncedSkill, 'utf8'), '# Org skill\n');

  await assert.doesNotReject(
    execFile(process.execPath, [join(scratch, 'scripts', 'sync-skills.mjs'), '--check'], { cwd: scratch }),
  );
});

test('restored fidelity concepts remain present in canonical skills', async () => {
  const conceptChecks = [
    {
      file: '.aw_registry/mobile/core/flutter/skills/mobx-patterns/SKILL.md',
      terms: ['Observable<T>', 'Computed<T>', 'runInAction', '.g.dart', '.freezed.dart'],
    },
    {
      file: '.aw_registry/mobile/core/flutter/skills/model-pattern/SKILL.md',
      terms: ['Freezed', 'copyWith', 'unknown enum', 'custom converters', 'json_serializable'],
    },
    {
      file: '.aw_registry/mobile/core/flutter/skills/network-service-pattern/SKILL.md',
      terms: ['typed results', 'cancellation', 'stale-response', 'raw transport responses'],
    },
    {
      file: '.aw_registry/platform/services/skills/multi-tenancy/SKILL.md',
      terms: ['Cache keys', 'Background jobs', 'tenant A'],
    },
    {
      file: '.aw_registry/platform/services/skills/rate-limiting/SKILL.md',
      terms: ['burst allowance', 'concurrency cap', 'tenant fairness'],
    },
    {
      file: '.aw_registry/platform/frontend/skills/core-review/SKILL.md',
      terms: ['SSR and hydration', 'Cross-app communication', 'bundle impact'],
    },
    {
      file: '.aw_registry/platform/sdet/skills/sdet-verification/SKILL.md',
      terms: ['Evidence Contract', 'Coverage Gap Analysis', 'trace', 'screenshot'],
    },
    {
      file: '.aw_registry/platform/sdet/skills/testing-e2e/SKILL.md',
      terms: ['Page Object', 'Playwright', 'durable locators', 'trace'],
    },
    {
      file: '.aw_registry/platform/review/skills/pr-merge-readiness/SKILL.md',
      terms: ['Decision: ready to merge', 'Decision: blocked', 'rollback plan'],
    },
  ];

  for (const { file, terms } of conceptChecks) {
    const contents = await readFile(join(root, file), 'utf8');

    for (const term of terms) {
      assert.match(contents, new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), `${file} should mention ${term}`);
    }
  }
});

test('subagent-orchestration skill stays within character budget and mirrors brief-template.md', async () => {
  const skillText = await readFile(
    join(root, '.aw_registry', 'workspace', 'skills', 'subagent-orchestration', 'SKILL.md'),
    'utf8',
  );
  assert.ok(
    skillText.length <= 8001,
    `subagent-orchestration SKILL.md should be <= 8001 chars, got ${skillText.length}`,
  );

  const canonicalTemplate = await readFile(
    join(root, '.aw_registry', 'workspace', 'skills', 'subagent-orchestration', 'references', 'brief-template.md'),
  );
  const mirroredTemplate = await readFile(
    join(root, '.agents', 'skills', 'aw-workspace-subagent-orchestration', 'references', 'brief-template.md'),
  );
  assert.equal(Buffer.compare(canonicalTemplate, mirroredTemplate), 0);
});

// Copilot CLI parses skill frontmatter as strict YAML and skips a skill whose plain description holds ": ".
test('mirrored skill descriptions are YAML-safe scalars', async () => {
  const rewritten = rewriteSkillName('---\nname: workspace:x\ndescription: Use when asked: do "it" # now\n---\nbody', 'aw-x');
  assert.match(rewritten, /^description: "Use when asked: do \\"it\\" # now"$/m);
  assert.ok(rewriteSkillName('---\nname: a:b\ndescription: plain words, no colon\n---\n', 'aw-b').includes('description: plain words, no colon\n'));
  assert.match(rewriteSkillName('---\nname: a:b\ndescription: "already: quoted"\n---\n', 'aw-b'), /description: "already: quoted"\n/);

  for (const risky of ['ends with:', '? q', '"a" and "b"', '# hash first']) {
    const quoted = rewriteSkillName(`---\nname: a:b\ndescription: ${risky}\n---\n`, 'aw-b');
    assert.match(quoted, /^description: "/m, risky);
  }

  const unsafe = [];
  for (const file of await collectSkillFiles(generatedSkillsDir)) {
    if (!file.endsWith('SKILL.md')) continue;
    const frontmatter = (await readFile(file, 'utf8')).match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
    const value = frontmatter.match(/^description:[ \t]*(.*)$/m)?.[1] ?? '';
    if (!/^(['"]).*\1$/.test(value) && /(:\s| #)/.test(value)) unsafe.push(relative(generatedSkillsDir, file));
  }
  assert.deepEqual(unsafe, []);
});
