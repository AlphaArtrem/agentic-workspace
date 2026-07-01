import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

const root = new URL('..', import.meta.url).pathname;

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

const canonicalSkillsDir = join(root, '.aw_registry', 'workspace', 'skills');
const generatedSkillsDir = join(root, '.agents', 'skills');
const minimumSkillCount = 12;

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
    'docs/project-onboarding.md',
  ];

  for (const file of requiredFiles) {
    const fileStat = await stat(join(root, file));
    assert.equal(fileStat.isFile(), true, `${file} should exist`);
  }
});

test('canonical workspace skills exist with required metadata', async () => {
  const skillFiles = await collectSkillFiles(canonicalSkillsDir);

  assert.ok(
    skillFiles.length >= minimumSkillCount,
    `expected at least ${minimumSkillCount} canonical skills, found ${skillFiles.length}`,
  );

  for (const file of skillFiles) {
    const contents = await readFile(file, 'utf8');
    const frontmatter = parseFrontmatter(contents);
    const relPath = relative(root, file);

    assert.ok(frontmatter, `${relPath} must have frontmatter`);
    assert.ok(frontmatter.name, `${relPath} must define frontmatter name`);
    assert.ok(frontmatter.description, `${relPath} must define frontmatter description`);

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
  const canonical = await collectSkillFiles(canonicalSkillsDir);
  const generated = await collectSkillFiles(generatedSkillsDir);

  const canonicalRelative = canonical.map((file) => relative(canonicalSkillsDir, file));
  const generatedRelative = generated.map((file) => relative(generatedSkillsDir, file));

  assert.deepEqual(
    generatedRelative,
    canonicalRelative,
    'generated skill mirror must contain the same skill files as the canonical registry',
  );

  for (let index = 0; index < canonical.length; index += 1) {
    const canonicalContents = await readFile(canonical[index], 'utf8');
    const generatedContents = await readFile(generated[index], 'utf8');

    assert.equal(
      generatedContents,
      canonicalContents,
      `${generatedRelative[index]} must exactly match the canonical skill source`,
    );
  }
});
