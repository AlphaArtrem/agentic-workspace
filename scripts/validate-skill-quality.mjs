import { readFile } from 'node:fs/promises';
import { relative } from 'node:path';
import { loadRegisteredSkills } from './lib/registry.mjs';
import { fromRepoRoot, repoRoot } from './lib/paths.mjs';
import {
  detectDuplicateDescriptions,
  detectSharedLineClusters,
  validateSkillFile,
} from './lib/quality.mjs';

async function loadJson(relativePath) {
  return JSON.parse(await readFile(fromRepoRoot(relativePath), 'utf8'));
}

async function main() {
  const rubric = await loadJson('.aw_registry/quality/skill-rubric.json');
  const exceptions = await loadJson('.aw_registry/quality/skill-exceptions.json');
  const skills = await loadRegisteredSkills();
  const failures = [];
  const skillContents = [];

  for (const skill of skills) {
    const contents = await readFile(skill.canonicalPath, 'utf8');
    skillContents.push({ name: skill.name, contents });
    const issues = await validateSkillFile({
      entry: skill,
      file: skill.canonicalPath,
      contents,
      rubric,
      exceptions,
    });

    if (issues.length > 0) {
      failures.push({
        file: relative(repoRoot, skill.canonicalPath),
        issues,
      });
    }
  }

  const corpusIssues = [
    ...detectSharedLineClusters(skillContents, {
      allowSharedLines: exceptions.allowSharedLines ?? [],
    }),
    ...detectDuplicateDescriptions(skillContents),
  ];
  if (corpusIssues.length > 0) {
    failures.push({ file: 'canonical skill corpus', issues: corpusIssues });
  }

  if (failures.length > 0) {
    for (const failure of failures) {
      process.stderr.write(`${failure.file}\n`);
      for (const issue of failure.issues) {
        process.stderr.write(`  - ${issue}\n`);
      }
    }
    process.exitCode = 1;
    return;
  }

  process.stdout.write(`Validated ${skills.length} canonical skills.\n`);
}

await main();
