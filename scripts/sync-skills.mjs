import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { generatedSkillsDir as generatedRoot } from './lib/paths.mjs';
import { loadRegisteredSkills } from './lib/registry.mjs';

const checkMode = process.argv.includes('--check');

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

async function ensureMirrorMatches() {
  const registeredSkills = await loadRegisteredSkills();
  const generatedFiles = await collectSkillFiles(generatedRoot);
  const canonicalRelative = registeredSkills.map(({ slug }) => `${slug}/SKILL.md`);
  const generatedRelative = generatedFiles.map((file) => relative(generatedRoot, file));

  if (JSON.stringify(canonicalRelative) !== JSON.stringify(generatedRelative)) {
    throw new Error('generated skill paths do not match canonical registry skills');
  }

  for (let index = 0; index < registeredSkills.length; index += 1) {
    const canonicalContents = await readFile(registeredSkills[index].canonicalPath, 'utf8');
    const generatedContents = await readFile(generatedFiles[index], 'utf8');

    if (canonicalContents !== generatedContents) {
      throw new Error(`generated skill content mismatch for ${generatedRelative[index]}`);
    }
  }
}

async function syncSkills() {
  await mkdir(dirname(generatedRoot), { recursive: true });
  await rm(generatedRoot, { recursive: true, force: true });
  const registeredSkills = await loadRegisteredSkills();

  for (const { canonicalPath, generatedPath } of registeredSkills) {
    await mkdir(dirname(generatedPath), { recursive: true });
    const contents = await readFile(canonicalPath, 'utf8');
    await writeFile(generatedPath, contents, 'utf8');
  }

  const readmePath = join(generatedRoot, 'README.md');
  const readme = [
    '# Generated Skills Mirror',
    '',
    'This directory is generated from registered canonical skills under `.aw_registry/`.',
    'Edit canonical skills there, then run `node scripts/sync-skills.mjs`.',
    '',
  ].join('\n');

  await writeFile(readmePath, readme, 'utf8');
}

if (checkMode) {
  await ensureMirrorMatches();
  process.stdout.write('Skill mirror is in sync.\n');
} else {
  await syncSkills();
  await ensureMirrorMatches();
  process.stdout.write('Synced canonical skills into .agents/skills.\n');
}
