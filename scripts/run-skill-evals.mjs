import { readdir, readFile } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { loadRegistry } from './lib/registry.mjs';
import { fromRepoRoot, repoRoot } from './lib/paths.mjs';

const fixturesDir = fromRepoRoot('.aw_registry', 'evals', 'fixtures');
const expectedDir = fromRepoRoot('.aw_registry', 'evals', 'expected');

async function loadJson(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}

async function listJsonFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();
}

async function main() {
  const registry = await loadRegistry();
  const registryByName = new Map(registry.entries.map((entry) => [entry.name, entry]));
  const fixtureFiles = await listJsonFiles(fixturesDir);
  const expectedFiles = await listJsonFiles(expectedDir);
  const missingExpected = fixtureFiles.filter((file) => !expectedFiles.includes(file));
  const orphanExpected = expectedFiles.filter((file) => !fixtureFiles.includes(file));
  const failures = [];

  if (missingExpected.length > 0) {
    failures.push(`missing expected files: ${missingExpected.join(', ')}`);
  }

  if (orphanExpected.length > 0) {
    failures.push(`orphan expected files: ${orphanExpected.join(', ')}`);
  }

  for (const file of fixtureFiles) {
    const fixture = await loadJson(join(fixturesDir, file));
    const expected = await loadJson(join(expectedDir, file));
    const entry = registryByName.get(fixture.skill);

    if (!entry || entry.type !== 'skill') {
      failures.push(`${file}: skill not found in registry: ${fixture.skill}`);
      continue;
    }

    const canonicalPath = fromRepoRoot('.aw_registry', entry.path);
    const contents = (await readFile(canonicalPath, 'utf8')).toLowerCase();
    const missingConcepts = (expected.requiredConcepts ?? []).filter(
      (concept) => !contents.includes(concept.toLowerCase()),
    );
    const presentForbidden = (expected.forbiddenConcepts ?? []).filter(
      (concept) => contents.includes(concept.toLowerCase()),
    );

    if (missingConcepts.length > 0 || presentForbidden.length > 0) {
      const details = [];
      if (missingConcepts.length > 0) {
        details.push(`missing concepts: ${missingConcepts.join(', ')}`);
      }
      if (presentForbidden.length > 0) {
        details.push(`forbidden concepts present: ${presentForbidden.join(', ')}`);
      }
      failures.push(`${file} (${relative(repoRoot, canonicalPath)}): ${details.join('; ')}`);
    }
  }

  if (failures.length > 0) {
    for (const failure of failures) {
      process.stderr.write(`${failure}\n`);
    }
    process.exitCode = 1;
    return;
  }

  process.stdout.write(`Validated ${fixtureFiles.length} skill eval fixtures.\n`);
}

await main();
