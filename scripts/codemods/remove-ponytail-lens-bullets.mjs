// One-off codemod: the Ponytail lens is now an always-loaded rule compiled
// from .aw_rules/rule-manifest.json, so the per-skill restatement is removed.
import { readFile, writeFile } from 'node:fs/promises';
import { loadRegisteredSkills } from '../lib/registry.mjs';

const BULLET_PREFIX = '- Apply a Ponytail lens by preferring reuse';

let changed = 0;

for (const skill of await loadRegisteredSkills()) {
  const contents = await readFile(skill.canonicalPath, 'utf8');
  const lines = contents.split('\n');
  const kept = lines.filter((line) => !line.startsWith(BULLET_PREFIX));

  if (kept.length !== lines.length) {
    await writeFile(skill.canonicalPath, kept.join('\n'), 'utf8');
    changed += 1;
  }
}

process.stdout.write(`Removed Ponytail lens bullets from ${changed} canonical skills.\n`);
