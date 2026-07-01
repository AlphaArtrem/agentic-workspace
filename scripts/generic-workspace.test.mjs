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
    'docs/project-onboarding.md',
  ];

  for (const file of requiredFiles) {
    const fileStat = await stat(join(root, file));
    assert.equal(fileStat.isFile(), true, `${file} should exist`);
  }
});
