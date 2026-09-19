import { readFile } from 'node:fs/promises';
import { loadRegisteredSkills, loadRegistry } from './lib/registry.mjs';
import { fromRepoRoot } from './lib/paths.mjs';
import { validateSkillFile } from './lib/quality.mjs';
import {
  docsReportPath,
  toMarkdownTable,
  withTitleFrontMatter,
  writeGeneratedReport,
} from './lib/reporting.mjs';

function inferDomain(name) {
  return name.split(':')[0];
}

async function loadJson(relativePath) {
  return JSON.parse(await readFile(fromRepoRoot(relativePath), 'utf8'));
}

async function main() {
  const registry = await loadRegistry();
  const skills = await loadRegisteredSkills();
  const rubric = await loadJson('.aw_registry/quality/skill-rubric.json');
  const exceptions = await loadJson('.aw_registry/quality/skill-exceptions.json');
  const fixtureFiles = await loadJsonFileNames('.aw_registry/evals/fixtures');
  const fixtureMap = new Map();
  const qualityPasses = new Map();
  const rows = [];

  for (const file of fixtureFiles) {
    const fixture = await loadJson(`.aw_registry/evals/fixtures/${file}`);
    const domain = inferDomain(fixture.skill);
    fixtureMap.set(domain, (fixtureMap.get(domain) ?? 0) + 1);
  }

  for (const skill of skills) {
    const contents = await readFile(skill.canonicalPath, 'utf8');
    const issues = await validateSkillFile({
      entry: skill,
      file: skill.canonicalPath,
      contents,
      rubric,
      exceptions,
    });
    const domain = inferDomain(skill.name);
    qualityPasses.set(domain, (qualityPasses.get(domain) ?? 0) + (issues.length === 0 ? 1 : 0));
  }

  const domains = [...new Set(registry.entries.map((entry) => inferDomain(entry.name)))].sort();

  for (const domain of domains) {
    const domainEntries = registry.entries.filter((entry) => inferDomain(entry.name) === domain);
    const skillCount = domainEntries.filter((entry) => entry.type === 'skill').length;
    const referenceCount = domainEntries.filter((entry) => entry.type === 'reference').length;
    const evalCount = fixtureMap.get(domain) ?? 0;
    const qualityCount = qualityPasses.get(domain) ?? 0;
    const notes = [];

    if (evalCount === 0) notes.push('no eval fixtures');
    if (qualityCount < skillCount) notes.push('quality gaps');

    rows.push([
      domain,
      String(skillCount),
      String(referenceCount),
      String(evalCount),
      `${qualityCount}/${skillCount}`,
      notes.join(', ') || 'covered',
    ]);
  }

  const markdown = [
    '# Coverage Matrix',
    '',
    'Generated from `registry.json`, quality validation, and deterministic eval fixtures.',
    '',
    toMarkdownTable(
      ['Domain', 'Skills', 'References', 'Eval Fixtures', 'Quality Pass', 'Notes'],
      rows,
    ),
    '',
  ].join('\n');

  await writeGeneratedReport(
    docsReportPath('coverage-matrix.md'),
    withTitleFrontMatter('Coverage Matrix', markdown),
  );

  process.stdout.write(`Generated coverage matrix for ${domains.length} domains.\n`);
}

async function loadJsonFileNames(relativeDir) {
  const { readdir } = await import('node:fs/promises');
  const entries = await readdir(fromRepoRoot(relativeDir), { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();
}

await main();
