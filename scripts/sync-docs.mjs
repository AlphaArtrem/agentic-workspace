// Generates the docs site catalog and reference pages from the canonical
// sources (registry, rule manifest, memory tooling) into website/.
//
//   node scripts/sync-docs.mjs          write the pages, removing stale ones
//   node scripts/sync-docs.mjs --check  compare without writing; exit 1 on drift
//
// The generated pages are gitignored; `npm --prefix website run start|build`
// runs this script first, and CI runs --check.
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { buildDocsCatalog, EDIT_SOURCES_FILE, OWNED_DIRS, websiteDir } from './lib/docs-catalog.mjs';

// Reads a file, returning undefined only when it does not exist.
async function readIfExists(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

async function listFiles(dir) {
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(fullPath));
    else if (entry.isFile()) files.push(fullPath);
  }
  return files;
}

// Files currently on disk that this generator owns, relative to website/.
async function listOwnedFiles(root) {
  const files = [];
  for (const dir of OWNED_DIRS) {
    for (const file of await listFiles(join(root, dir))) {
      files.push(relative(root, file).split(sep).join('/'));
    }
  }
  if (existsSync(join(root, EDIT_SOURCES_FILE))) files.push(EDIT_SOURCES_FILE);
  return files.sort();
}

/**
 * Compares the expected files with what is on disk.
 * @returns {Promise<string[]>} one line per missing, stale, or changed file
 */
async function findDrift(expected, root = websiteDir) {
  const problems = [];
  const onDisk = await listOwnedFiles(root);

  for (const file of onDisk) {
    if (!expected.has(file)) problems.push(`stale: website/${file}`);
  }
  for (const [file, contents] of expected) {
    const existing = await readIfExists(join(root, file));
    if (existing === undefined) problems.push(`missing: website/${file}`);
    else if (existing !== contents) problems.push(`changed: website/${file}`);
  }
  return problems;
}

// Writes only files whose contents changed and removes stale owned files, so a
// running dev server reloads only what actually changed.
async function writeDocs(expected, root = websiteDir) {
  for (const file of await listOwnedFiles(root)) {
    if (!expected.has(file)) await rm(join(root, file));
  }
  for (const [file, contents] of expected) {
    const target = join(root, file);
    const existing = await readIfExists(target);
    if (existing === contents) continue;
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, contents, 'utf8');
  }
}

async function main() {
  const checkOnly = process.argv.includes('--check');
  const expected = await buildDocsCatalog();

  if (!checkOnly) await writeDocs(expected);

  const problems = await findDrift(expected);
  if (problems.length > 0) {
    const shown = problems.slice(0, 20);
    const more = problems.length > shown.length ? [`... and ${problems.length - shown.length} more`] : [];
    process.stderr.write(
      [
        'Generated docs pages are out of sync with the registry, rule manifest, or memory tooling.',
        ...shown.map((line) => `  ${line}`),
        ...more,
        'Run `node scripts/sync-docs.mjs`.',
        '',
      ].join('\n'),
    );
    process.exit(1);
  }

  process.stdout.write(
    checkOnly
      ? `Generated docs pages match the canonical sources (${expected.size} files).\n`
      : `Synced ${expected.size} generated docs files into website/.\n`,
  );
}

try {
  await main();
} catch (error) {
  process.stderr.write(`sync-docs: ${error.message}\n`);
  process.exit(1);
}
