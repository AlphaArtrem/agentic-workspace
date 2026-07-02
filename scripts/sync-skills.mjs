import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import {
  generatedReferencesDir,
  generatedSkillsDir as generatedRoot,
} from './lib/paths.mjs';
import { buildReferenceMirrorMap, rewriteReferenceLinks } from './lib/mirror.mjs';
import { loadRegisteredReferences, loadRegisteredSkills } from './lib/registry.mjs';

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

async function collectReferenceFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = join(dir, entry.name);

    if (entry.isDirectory()) {
      files.push(...await collectReferenceFiles(fullPath));
      continue;
    }

    if (entry.isFile() && entry.name.endsWith('.md')) {
      files.push(fullPath);
    }
  }

  return files.sort();
}

async function ensureMirrorMatches() {
  const registeredSkills = await loadRegisteredSkills();
  const registeredReferences = await loadRegisteredReferences();
  const referenceMirrorMap = buildReferenceMirrorMap(registeredReferences);
  const generatedFiles = await collectSkillFiles(generatedRoot);
  const generatedReferenceFiles = await collectReferenceFiles(generatedReferencesDir);
  const canonicalRelative = registeredSkills.map(({ slug }) => `${slug}/SKILL.md`).sort();
  const generatedRelative = generatedFiles.map((file) => relative(generatedRoot, file)).sort();
  const expectedReferenceRelative = [...referenceMirrorMap.values()]
    .map(({ generatedName }) => generatedName)
    .sort();
  const generatedReferenceRelative = generatedReferenceFiles.map((file) => relative(generatedReferencesDir, file));

  if (JSON.stringify(canonicalRelative) !== JSON.stringify(generatedRelative)) {
    throw new Error('generated skill paths do not match canonical registry skills');
  }

  if (JSON.stringify(expectedReferenceRelative) !== JSON.stringify(generatedReferenceRelative)) {
    throw new Error('generated reference paths do not match canonical registry references');
  }

  for (let index = 0; index < registeredSkills.length; index += 1) {
    const relativeSkillPath = canonicalRelative[index];
    const matchingSkill = registeredSkills.find(({ slug }) => `${slug}/SKILL.md` === relativeSkillPath);
    const generatedFile = join(generatedRoot, relativeSkillPath);
    const canonicalContents = await readFile(matchingSkill.canonicalPath, 'utf8');
    const expectedContents = rewriteReferenceLinks(
      canonicalContents,
      matchingSkill.canonicalPath,
      referenceMirrorMap,
    );
    const generatedContents = await readFile(generatedFile, 'utf8');

    if (expectedContents !== generatedContents) {
      throw new Error(`generated skill content mismatch for ${relativeSkillPath}`);
    }
  }

  for (const mirroredReference of referenceMirrorMap.values()) {
    const canonicalContents = await readFile(mirroredReference.canonicalPath, 'utf8');
    const generatedContents = await readFile(mirroredReference.generatedPath, 'utf8');

    if (canonicalContents !== generatedContents) {
      throw new Error(`generated reference content mismatch for ${mirroredReference.generatedName}`);
    }
  }
}

async function syncSkills() {
  await mkdir(dirname(generatedRoot), { recursive: true });
  await rm(generatedRoot, { recursive: true, force: true });
  await rm(generatedReferencesDir, { recursive: true, force: true });
  const registeredSkills = await loadRegisteredSkills();
  const registeredReferences = await loadRegisteredReferences();
  const referenceMirrorMap = buildReferenceMirrorMap(registeredReferences);

  for (const { canonicalPath, generatedPath } of registeredSkills) {
    await mkdir(dirname(generatedPath), { recursive: true });
    const contents = rewriteReferenceLinks(
      await readFile(canonicalPath, 'utf8'),
      canonicalPath,
      referenceMirrorMap,
    );
    await writeFile(generatedPath, contents, 'utf8');
  }

  for (const mirroredReference of referenceMirrorMap.values()) {
    await mkdir(dirname(mirroredReference.generatedPath), { recursive: true });
    const contents = await readFile(mirroredReference.canonicalPath, 'utf8');
    await writeFile(mirroredReference.generatedPath, contents, 'utf8');
  }

  const readmePath = join(generatedRoot, 'README.md');
  const readme = [
    '# Generated Skills Mirror',
    '',
    'This directory is generated from registered canonical skills under `.aw_registry/`.',
    'Supporting references are generated alongside it under `.agents/references/`.',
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
