import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('..', import.meta.url));

const ignoredDirs = new Set([
  '.git',
  'node_modules',
  'public',
  'resources',
]);

const ignoredFiles = new Set([
  'scripts/generic-workspace.test.mjs',
]);

const textExtensions = new Set([
  '.css',
  '.html',
  '.js',
  '.json',
  '.md',
  '.mjs',
  '.scss',
  '.sh',
  '.svg',
  '.toml',
  '.txt',
  '.yaml',
  '.yml',
]);

const bannedPatterns = [
  /GoHighLevel/i,
  /\bGHL\b/i,
  /gohighlevel/i,
  /highlevel/i,
  /leadconnector/i,
  /lcmsgsndr/i,
  /highrise/i,
  /high_rise/i,
  /platform-docs/i,
  /AIza[0-9A-Za-z_-]+/,
];

const generatedSkillsDir = join(root, '.agents', 'skills');
const registryPath = join(root, '.aw_registry', 'registry.json');
const registryRoot = join(root, '.aw_registry');
const minimumSkillCount = 20;
const phase01SkillSlugs = [
  'architecture-design',
  'spec-writing',
  'incremental-delivery',
  'large-pr-splitter',
  'stacked-pr',
  'incident-report',
  'aw-rules',
  'skills-developer',
];
const phase01ReferencePaths = [
  '.aw_registry/platform/core/references/plan-templates.md',
  '.aw_registry/platform/core/references/task-sizing.md',
  '.aw_registry/platform/core/references/incident-template.md',
  '.aw_registry/platform/core/references/rule-writing-guidelines.md',
];
const phase02SkillSlugs = [
  'development',
  'multi-tenancy',
  'inter-service-communication',
  'structured-logging',
  'rate-limiting',
  'worker-patterns',
  'authentication-authorization',
  'circuit-breaker',
  'api-design',
];
const phase02ReferencePaths = [
  '.aw_registry/platform/services/references/service-module-structure.md',
  '.aw_registry/platform/services/references/tenant-context.md',
  '.aw_registry/platform/services/references/internal-client-pattern.md',
  '.aw_registry/platform/services/references/logging-and-observability.md',
  '.aw_registry/platform/services/references/reliability-basics.md',
];
const phase03SkillSlugs = [
  'system',
  'review',
  'branding',
  'figma-implement',
  'pixel-fidelity-review',
];
const phase03ReferencePaths = [
  '.aw_registry/platform/design/references/design-tokens.md',
  '.aw_registry/platform/design/references/component-inventory.md',
  '.aw_registry/platform/design/references/accessibility-baseline.md',
  '.aw_registry/platform/design/references/responsive-patterns.md',
  '.aw_registry/platform/design/references/design-review-rubric.md',
];
const phase04SkillSlugs = [
  'architecture-review',
  'maintainability-review',
  'reliability-review',
  'security-review',
  'performance-review',
  'pr-merge-readiness',
  'security-finding-format',
];
const phase04ReferencePaths = [
  '.aw_registry/platform/review/references/findings-severity.md',
  '.aw_registry/platform/review/references/review-evidence.md',
  '.aw_registry/platform/review/references/reliability-checklist.md',
  '.aw_registry/platform/review/references/merge-readiness-checklist.md',
];
const phase05SkillSlugs = [
  'test-scenarios',
  'quality-gates',
  'performance-testing',
  'testing-e2e',
  'sdet-verification',
  'test-management',
  'test-data-annotations',
];
const phase05ReferencePaths = [
  '.aw_registry/platform/sdet/references/test-scenario-template.md',
  '.aw_registry/platform/sdet/references/quality-gate-baseline.md',
  '.aw_registry/platform/sdet/references/e2e-scope.md',
  '.aw_registry/platform/sdet/references/test-data-guidelines.md',
];
const phase06SkillSlugs = [
  'accessibility',
  'design-review',
  'code-reviewer',
  'core-review',
  'bdd-unit-testing',
  'frontend-security-audit',
  'i18n-review',
];
const phase06ReferencePaths = [
  '.aw_registry/platform/frontend/references/accessibility-checklist.md',
  '.aw_registry/platform/frontend/references/i18n-baseline.md',
  '.aw_registry/platform/frontend/references/frontend-review-checklist.md',
  '.aw_registry/platform/frontend/references/testing-hooks.md',
];
const phase07SkillSlugs = [
  'modeling',
  'query-hygiene',
  'indexing-basics',
  'data-migration-planning',
  'data-performance-review',
];
const phase07ReferencePaths = [
  '.aw_registry/platform/data/references/modeling-checklist.md',
  '.aw_registry/platform/data/references/query-review-checklist.md',
  '.aw_registry/platform/data/references/migration-safety.md',
  '.aw_registry/platform/data/references/data-performance-baseline.md',
];
const phase08Skills = [
  { slug: 'large-pr-splitter', mirrorSlug: 'mobile-core-large-pr-splitter' },
  { slug: 'stacked-pr', mirrorSlug: 'mobile-core-stacked-pr' },
  { slug: 'release-notes', mirrorSlug: 'release-notes' },
  { slug: 'retro', mirrorSlug: 'retro' },
  { slug: 'sprint-plan', mirrorSlug: 'sprint-plan' },
  { slug: 'summarize-meeting', mirrorSlug: 'summarize-meeting' },
];
const phase08ReferencePaths = [
  '.aw_registry/mobile/core/core/references/release-notes-template.md',
  '.aw_registry/mobile/core/core/references/retro-template.md',
  '.aw_registry/mobile/core/core/references/sprint-planning-template.md',
];
const phase09SkillSlugs = [
  'state-management-patterns',
  'model-pattern',
  'network-service-pattern',
  'navigation-args-pattern',
  'store-integration',
  'mobx-patterns',
  'flutter-unit-tests',
  'flutter-integration-tests',
  'semantics-audit',
  'design-system-ui',
];
const phase09ReferencePaths = [
  '.aw_registry/mobile/core/flutter/references/state-management-basics.md',
  '.aw_registry/mobile/core/flutter/references/model-serialization-basics.md',
  '.aw_registry/mobile/core/flutter/references/network-client-pattern.md',
  '.aw_registry/mobile/core/flutter/references/mobile-design-system.md',
  '.aw_registry/mobile/core/flutter/references/mobile-testing-baseline.md',
];
const phase10Skills = [
  { slug: 'test-scenarios', mirrorSlug: 'mobile-quality-test-scenarios' },
  { slug: 'dummy-dataset', mirrorSlug: 'mobile-quality-dummy-dataset' },
  { slug: 'mobile-validation-checklist', mirrorSlug: 'mobile-validation-checklist' },
];
const phase10ReferencePaths = [
  '.aw_registry/mobile/core/quality/references/mobile-test-scenario-template.md',
  '.aw_registry/mobile/core/quality/references/test-data-guidelines.md',
  '.aw_registry/mobile/core/quality/references/mobile-quality-checklist.md',
];
const phase11SkillSlugs = [
  'create-prd',
  'user-stories',
  'identify-assumptions',
  'prioritize-features',
  'pre-mortem',
];
const phase11ReferencePaths = [
  '.aw_registry/mobile/core/product/references/prd-template.md',
  '.aw_registry/mobile/core/product/references/user-story-template.md',
  '.aw_registry/mobile/core/product/references/assumption-mapping.md',
  '.aw_registry/mobile/core/product/references/pre-mortem-template.md',
];

async function collectTextFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    if (entry.name === '.DS_Store') continue;

    const fullPath = join(dir, entry.name);
    const relPath = relative(root, fullPath);

    if (entry.isDirectory()) {
      if (!ignoredDirs.has(entry.name)) {
        files.push(...await collectTextFiles(fullPath));
      }
      continue;
    }

    if (!entry.isFile() || ignoredFiles.has(relPath)) continue;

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

async function loadRegistry() {
  return JSON.parse(await readFile(registryPath, 'utf8'));
}

function deriveMirrorSlug(entry) {
  return entry.mirrorSlug ?? entry.path.split('/').at(-2);
}

async function loadRegisteredSkills() {
  const registry = await loadRegistry();
  const seenSlugs = new Set();
  const skills = [];

  for (const entry of registry.entries) {
    if (entry.type !== 'skill') continue;

    const slug = deriveMirrorSlug(entry);

    assert.ok(slug, `unable to derive skill slug from ${entry.path}`);
    assert.equal(
      seenSlugs.has(slug),
      false,
      `duplicate mirrored skill slug detected for ${slug}`,
    );

    seenSlugs.add(slug);
    skills.push({
      slug,
      path: entry.path,
      canonicalPath: join(root, '.aw_registry', entry.path),
      generatedPath: join(root, '.agents', 'skills', slug, 'SKILL.md'),
    });
  }

  return skills.sort((left, right) => left.slug.localeCompare(right.slug));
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
    'AGENT.md',
    'content/_index.md',
    'content/workspace/_index.md',
    'content/engineering-principles/_index.md',
    'content/rules/_index.md',
    'content/project-onboarding/_index.md',
    'content/tooling/_index.md',
  ];

  for (const file of requiredFiles) {
    const fileStat = await stat(join(root, file));
    assert.equal(fileStat.isFile(), true, `${file} should exist`);
  }
});

test('registry entries point to existing files and all canonical registry files are registered', async () => {
  const registry = await loadRegistry();
  const registeredPaths = new Set(registry.entries.map((entry) => entry.path));
  const canonicalFiles = (await collectFiles(registryRoot))
    .map((file) => relative(registryRoot, file))
    .filter((file) => !['registry.json', 'AW-PROTOCOL.md'].includes(file));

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
    .filter(({ slug }) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))
    .map(({ entry, slug }) => `${entry.name}: ${slug}`);

  assert.deepEqual(invalidTypes, []);
  assert.deepEqual(uniqueValues(registry.entries, (entry) => entry.name), []);
  assert.deepEqual(uniqueValues(registry.entries, (entry) => entry.path), []);
  assert.deepEqual(uniqueValues(skills, deriveMirrorSlug), []);
  assert.deepEqual(invalidMirrorSlugs, []);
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
  const generated = await collectSkillFiles(generatedSkillsDir);

  const canonicalRelative = skills.map(({ slug }) => `${slug}/SKILL.md`);
  const generatedRelative = generated.map((file) => relative(generatedSkillsDir, file));

  assert.deepEqual(
    generatedRelative,
    canonicalRelative,
    'generated skill mirror must contain the same skill files as the canonical registry',
  );

  for (let index = 0; index < skills.length; index += 1) {
    const canonicalContents = await readFile(skills[index].canonicalPath, 'utf8');
    const generatedContents = await readFile(generated[index], 'utf8');

    assert.equal(
      generatedContents,
      canonicalContents,
      `${generatedRelative[index]} must exactly match the canonical skill source`,
    );
  }
});

test('markdown links resolve for registry and workspace docs', async () => {
  const markdownFiles = [
    ...(await collectFiles(registryRoot)),
    ...(await collectFiles(join(root, 'content'))),
    join(root, 'README.md'),
    join(root, 'AGENT.md'),
    join(root, 'CLAUDE.md'),
  ].filter((file) => file.endsWith('.md'));
  const contentRoutes = new Set(
    (await collectFiles(join(root, 'content')))
      .filter((file) => file.endsWith('_index.md'))
      .map((file) => {
        const route = relative(join(root, 'content'), dirname(file));
        return `/${route === '' ? '' : `${route}/`}`;
      }),
  );
  const brokenLinks = [];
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

      if (href.startsWith('/')) {
        if (!contentRoutes.has(href)) {
          brokenLinks.push(`${relative(root, file)} -> ${target}`);
        }
        continue;
      }

      const resolvedTarget = resolve(dirname(file), href);
      if (!(await pathExists(resolvedTarget))) {
        brokenLinks.push(`${relative(root, file)} -> ${target}`);
      }
    }
  }

  assert.deepEqual(brokenLinks, []);
});

test('registry docs list canonical skill subtrees and platform frontend skill catalog entries', async () => {
  const registry = await loadRegistry();
  const docs = {
    agentRegistry: await readFile(join(root, 'content', 'agent-registry', '_index.md'), 'utf8'),
    tooling: await readFile(join(root, 'content', 'tooling', '_index.md'), 'utf8'),
    readme: await readFile(join(root, 'README.md'), 'utf8'),
  };
  const allDocs = Object.values(docs).join('\n');
  const skillSubtrees = [...new Set(
    registry.entries
      .filter((entry) => entry.type === 'skill')
      .map((entry) => entry.path.replace(/\/[^/]+\/SKILL\.md$/, '/')),
  )].sort();
  const missingSubtrees = skillSubtrees.filter((subtree) => !allDocs.includes(`.aw_registry/${subtree}`));
  const frontendSkillLabels = registry.entries
    .filter((entry) => entry.type === 'skill' && entry.name.startsWith('platform-frontend:'))
    .map((entry) => {
      const localName = entry.name.split(':').at(-1);
      const label = humanizeSkillName(entry.name);
      return localName.startsWith('frontend-') ? label : `Frontend ${label}`;
    });
  const normalizedTooling = docs.tooling.toLowerCase();
  const missingToolingFrontendSkills = frontendSkillLabels
    .filter((label) => !normalizedTooling.includes(label.toLowerCase()));

  assert.deepEqual(missingSubtrees, []);
  assert.deepEqual(missingToolingFrontendSkills, []);
});

test('platform/core phase 01 canonical files are present and registered', async () => {
  const registry = JSON.parse(await readFile(registryPath, 'utf8'));

  for (const slug of phase01SkillSlugs) {
    const canonicalPath = join(
      root,
      '.aw_registry',
      'platform',
      'core',
      'skills',
      slug,
      'SKILL.md',
    );
    const mirroredPath = join(root, '.agents', 'skills', slug, 'SKILL.md');

    assert.equal((await stat(canonicalPath)).isFile(), true, `${slug} canonical skill should exist`);
    assert.equal((await stat(mirroredPath)).isFile(), true, `${slug} generated mirror skill should exist`);

    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'skill'
          && entry.path === `platform/core/skills/${slug}/SKILL.md`,
      ),
      `${slug} should be registered in .aw_registry/registry.json`,
    );
  }

  for (const relPath of phase01ReferencePaths) {
    assert.equal((await stat(join(root, relPath))).isFile(), true, `${relPath} should exist`);

    const registryPath = relPath.replace('.aw_registry/', '');
    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'reference' && entry.path === registryPath,
      ),
      `${registryPath} should be registered in .aw_registry/registry.json`,
    );
  }
});

test('platform/services phase 02 canonical files are present and registered', async () => {
  const registry = JSON.parse(await readFile(registryPath, 'utf8'));

  for (const slug of phase02SkillSlugs) {
    const canonicalPath = join(
      root,
      '.aw_registry',
      'platform',
      'services',
      'skills',
      slug,
      'SKILL.md',
    );
    const mirroredPath = join(root, '.agents', 'skills', slug, 'SKILL.md');

    assert.equal((await stat(canonicalPath)).isFile(), true, `${slug} canonical skill should exist`);
    assert.equal((await stat(mirroredPath)).isFile(), true, `${slug} generated mirror skill should exist`);

    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'skill'
          && entry.path === `platform/services/skills/${slug}/SKILL.md`,
      ),
      `${slug} should be registered in .aw_registry/registry.json`,
    );
  }

  for (const relPath of phase02ReferencePaths) {
    assert.equal((await stat(join(root, relPath))).isFile(), true, `${relPath} should exist`);

    const registryPath = relPath.replace('.aw_registry/', '');
    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'reference' && entry.path === registryPath,
      ),
      `${registryPath} should be registered in .aw_registry/registry.json`,
    );
  }
});

test('platform/design phase 03 canonical files are present and registered', async () => {
  const registry = JSON.parse(await readFile(registryPath, 'utf8'));

  for (const slug of phase03SkillSlugs) {
    const canonicalPath = join(
      root,
      '.aw_registry',
      'platform',
      'design',
      'skills',
      slug,
      'SKILL.md',
    );
    const mirroredPath = join(root, '.agents', 'skills', slug, 'SKILL.md');

    assert.equal((await stat(canonicalPath)).isFile(), true, `${slug} canonical skill should exist`);
    assert.equal((await stat(mirroredPath)).isFile(), true, `${slug} generated mirror skill should exist`);

    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'skill'
          && entry.path === `platform/design/skills/${slug}/SKILL.md`,
      ),
      `${slug} should be registered in .aw_registry/registry.json`,
    );
  }

  for (const relPath of phase03ReferencePaths) {
    assert.equal((await stat(join(root, relPath))).isFile(), true, `${relPath} should exist`);

    const registryPath = relPath.replace('.aw_registry/', '');
    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'reference' && entry.path === registryPath,
      ),
      `${registryPath} should be registered in .aw_registry/registry.json`,
    );
  }
});

test('platform/review phase 04 canonical files are present and registered', async () => {
  const registry = JSON.parse(await readFile(registryPath, 'utf8'));

  for (const slug of phase04SkillSlugs) {
    const canonicalPath = join(
      root,
      '.aw_registry',
      'platform',
      'review',
      'skills',
      slug,
      'SKILL.md',
    );
    const mirroredPath = join(root, '.agents', 'skills', slug, 'SKILL.md');

    assert.equal((await stat(canonicalPath)).isFile(), true, `${slug} canonical skill should exist`);
    assert.equal((await stat(mirroredPath)).isFile(), true, `${slug} generated mirror skill should exist`);

    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'skill'
          && entry.path === `platform/review/skills/${slug}/SKILL.md`,
      ),
      `${slug} should be registered in .aw_registry/registry.json`,
    );
  }

  for (const relPath of phase04ReferencePaths) {
    assert.equal((await stat(join(root, relPath))).isFile(), true, `${relPath} should exist`);

    const registryPath = relPath.replace('.aw_registry/', '');
    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'reference' && entry.path === registryPath,
      ),
      `${registryPath} should be registered in .aw_registry/registry.json`,
    );
  }
});

test('platform/sdet phase 05 canonical files are present and registered', async () => {
  const registry = JSON.parse(await readFile(registryPath, 'utf8'));

  for (const slug of phase05SkillSlugs) {
    const canonicalPath = join(
      root,
      '.aw_registry',
      'platform',
      'sdet',
      'skills',
      slug,
      'SKILL.md',
    );
    const mirroredPath = join(root, '.agents', 'skills', slug, 'SKILL.md');

    assert.equal((await stat(canonicalPath)).isFile(), true, `${slug} canonical skill should exist`);
    assert.equal((await stat(mirroredPath)).isFile(), true, `${slug} generated mirror skill should exist`);

    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'skill'
          && entry.path === `platform/sdet/skills/${slug}/SKILL.md`,
      ),
      `${slug} should be registered in .aw_registry/registry.json`,
    );
  }

  for (const relPath of phase05ReferencePaths) {
    assert.equal((await stat(join(root, relPath))).isFile(), true, `${relPath} should exist`);

    const registryPath = relPath.replace('.aw_registry/', '');
    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'reference' && entry.path === registryPath,
      ),
      `${registryPath} should be registered in .aw_registry/registry.json`,
    );
  }
});

test('platform/frontend phase 06 canonical files are present and registered', async () => {
  const registry = JSON.parse(await readFile(registryPath, 'utf8'));

  for (const slug of phase06SkillSlugs) {
    const canonicalPath = join(
      root,
      '.aw_registry',
      'platform',
      'frontend',
      'skills',
      slug,
      'SKILL.md',
    );
    const mirroredPath = join(root, '.agents', 'skills', slug, 'SKILL.md');

    assert.equal((await stat(canonicalPath)).isFile(), true, `${slug} canonical skill should exist`);
    assert.equal((await stat(mirroredPath)).isFile(), true, `${slug} generated mirror skill should exist`);

    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'skill'
          && entry.path === `platform/frontend/skills/${slug}/SKILL.md`,
      ),
      `${slug} should be registered in .aw_registry/registry.json`,
    );
  }

  for (const relPath of phase06ReferencePaths) {
    assert.equal((await stat(join(root, relPath))).isFile(), true, `${relPath} should exist`);

    const registryPath = relPath.replace('.aw_registry/', '');
    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'reference' && entry.path === registryPath,
      ),
      `${registryPath} should be registered in .aw_registry/registry.json`,
    );
  }
});

test('platform/data common phase 07 canonical files are present and registered', async () => {
  const registry = JSON.parse(await readFile(registryPath, 'utf8'));

  for (const slug of phase07SkillSlugs) {
    const canonicalPath = join(
      root,
      '.aw_registry',
      'platform',
      'data',
      'skills',
      'common',
      slug,
      'SKILL.md',
    );
    const mirroredPath = join(root, '.agents', 'skills', slug, 'SKILL.md');

    assert.equal((await stat(canonicalPath)).isFile(), true, `${slug} canonical skill should exist`);
    assert.equal((await stat(mirroredPath)).isFile(), true, `${slug} generated mirror skill should exist`);

    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'skill'
          && entry.path === `platform/data/skills/common/${slug}/SKILL.md`,
      ),
      `${slug} should be registered in .aw_registry/registry.json`,
    );
  }

  for (const relPath of phase07ReferencePaths) {
    assert.equal((await stat(join(root, relPath))).isFile(), true, `${relPath} should exist`);

    const registryPath = relPath.replace('.aw_registry/', '');
    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'reference' && entry.path === registryPath,
      ),
      `${registryPath} should be registered in .aw_registry/registry.json`,
    );
  }
});

test('mobile/core/core phase 08 canonical files are present and registered', async () => {
  const registry = JSON.parse(await readFile(registryPath, 'utf8'));

  for (const { slug, mirrorSlug } of phase08Skills) {
    const canonicalPath = join(
      root,
      '.aw_registry',
      'mobile',
      'core',
      'core',
      'skills',
      slug,
      'SKILL.md',
    );
    const mirroredPath = join(root, '.agents', 'skills', mirrorSlug, 'SKILL.md');

    assert.equal((await stat(canonicalPath)).isFile(), true, `${slug} canonical skill should exist`);
    assert.equal((await stat(mirroredPath)).isFile(), true, `${mirrorSlug} generated mirror skill should exist`);

    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'skill'
          && entry.path === `mobile/core/core/skills/${slug}/SKILL.md`,
      ),
      `${slug} should be registered in .aw_registry/registry.json`,
    );
  }

  for (const relPath of phase08ReferencePaths) {
    assert.equal((await stat(join(root, relPath))).isFile(), true, `${relPath} should exist`);

    const registryPath = relPath.replace('.aw_registry/', '');
    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'reference' && entry.path === registryPath,
      ),
      `${registryPath} should be registered in .aw_registry/registry.json`,
    );
  }
});

test('mobile/core/flutter phase 09 canonical files are present and registered', async () => {
  const registry = JSON.parse(await readFile(registryPath, 'utf8'));

  for (const slug of phase09SkillSlugs) {
    const canonicalPath = join(
      root,
      '.aw_registry',
      'mobile',
      'core',
      'flutter',
      'skills',
      slug,
      'SKILL.md',
    );
    const mirroredPath = join(root, '.agents', 'skills', slug, 'SKILL.md');

    assert.equal((await stat(canonicalPath)).isFile(), true, `${slug} canonical skill should exist`);
    assert.equal((await stat(mirroredPath)).isFile(), true, `${slug} generated mirror skill should exist`);

    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'skill'
          && entry.path === `mobile/core/flutter/skills/${slug}/SKILL.md`,
      ),
      `${slug} should be registered in .aw_registry/registry.json`,
    );
  }

  for (const relPath of phase09ReferencePaths) {
    assert.equal((await stat(join(root, relPath))).isFile(), true, `${relPath} should exist`);

    const registryPath = relPath.replace('.aw_registry/', '');
    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'reference' && entry.path === registryPath,
      ),
      `${registryPath} should be registered in .aw_registry/registry.json`,
    );
  }
});

test('mobile/core/quality phase 10 canonical files are present and registered', async () => {
  const registry = JSON.parse(await readFile(registryPath, 'utf8'));

  for (const { slug, mirrorSlug } of phase10Skills) {
    const canonicalPath = join(
      root,
      '.aw_registry',
      'mobile',
      'core',
      'quality',
      'skills',
      slug,
      'SKILL.md',
    );
    const mirroredPath = join(root, '.agents', 'skills', mirrorSlug, 'SKILL.md');

    assert.equal((await stat(canonicalPath)).isFile(), true, `${slug} canonical skill should exist`);
    assert.equal((await stat(mirroredPath)).isFile(), true, `${mirrorSlug} generated mirror skill should exist`);

    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'skill'
          && entry.path === `mobile/core/quality/skills/${slug}/SKILL.md`,
      ),
      `${slug} should be registered in .aw_registry/registry.json`,
    );
  }

  for (const relPath of phase10ReferencePaths) {
    assert.equal((await stat(join(root, relPath))).isFile(), true, `${relPath} should exist`);

    const registryPath = relPath.replace('.aw_registry/', '');
    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'reference' && entry.path === registryPath,
      ),
      `${registryPath} should be registered in .aw_registry/registry.json`,
    );
  }
});

test('mobile/core/product selective phase 11 canonical files are present and registered', async () => {
  const registry = JSON.parse(await readFile(registryPath, 'utf8'));

  for (const slug of phase11SkillSlugs) {
    const canonicalPath = join(
      root,
      '.aw_registry',
      'mobile',
      'core',
      'product',
      'skills',
      slug,
      'SKILL.md',
    );
    const mirroredPath = join(root, '.agents', 'skills', slug, 'SKILL.md');

    assert.equal((await stat(canonicalPath)).isFile(), true, `${slug} canonical skill should exist`);
    assert.equal((await stat(mirroredPath)).isFile(), true, `${slug} generated mirror skill should exist`);

    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'skill'
          && entry.path === `mobile/core/product/skills/${slug}/SKILL.md`,
      ),
      `${slug} should be registered in .aw_registry/registry.json`,
    );
  }

  for (const relPath of phase11ReferencePaths) {
    assert.equal((await stat(join(root, relPath))).isFile(), true, `${relPath} should exist`);

    const registryPath = relPath.replace('.aw_registry/', '');
    assert.ok(
      registry.entries.some(
        (entry) => entry.type === 'reference' && entry.path === registryPath,
      ),
      `${registryPath} should be registered in .aw_registry/registry.json`,
    );
  }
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
