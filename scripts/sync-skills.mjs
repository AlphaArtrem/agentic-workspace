import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const canonicalRoot = join(root, '.aw_registry', 'workspace', 'skills');
const generatedRoot = join(root, '.agents', 'skills');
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
  const canonicalFiles = await collectSkillFiles(canonicalRoot);
  const generatedFiles = await collectSkillFiles(generatedRoot);
  const canonicalRelative = canonicalFiles.map((file) => relative(canonicalRoot, file));
  const generatedRelative = generatedFiles.map((file) => relative(generatedRoot, file));

  if (JSON.stringify(canonicalRelative) !== JSON.stringify(generatedRelative)) {
    throw new Error('generated skill paths do not match canonical registry skills');
  }

  for (let index = 0; index < canonicalFiles.length; index += 1) {
    const canonicalContents = await readFile(canonicalFiles[index], 'utf8');
    const generatedContents = await readFile(generatedFiles[index], 'utf8');

    if (canonicalContents !== generatedContents) {
      throw new Error(`generated skill content mismatch for ${generatedRelative[index]}`);
    }
  }
}

async function syncSkills() {
  await mkdir(dirname(generatedRoot), { recursive: true });
  await rm(generatedRoot, { recursive: true, force: true });
  await cp(canonicalRoot, generatedRoot, { recursive: true });

  const readmePath = join(generatedRoot, 'README.md');
  const readme = [
    '# Generated Skills Mirror',
    '',
    'This directory is generated from `.aw_registry/workspace/skills/`.',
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
