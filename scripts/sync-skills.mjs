import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import {
  externalSkillDirs,
  generatedReferencesDir,
  generatedSkillsDir as generatedRoot,
} from './lib/paths.mjs';
import {
  buildMirrorContents,
  buildMirrorReadme,
  buildReferenceMirrorMap,
  buildSkillMirrorMap,
} from './lib/mirror.mjs';
import { buildSkillOverrides, serializeSkillOverrides, skillOverridesPath } from './lib/skill-overrides.mjs';
import { loadRegisteredReferences, loadRegisteredSkills } from './lib/registry.mjs';

const checkMode = process.argv.includes('--check');

async function collectSkillFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = join(dir, entry.name);

    if (entry.isDirectory() && dir === generatedRoot && externalSkillDirs.includes(entry.name)) {
      continue;
    }

    if (entry.isDirectory()) {
      files.push(...await collectSkillFiles(fullPath));
      continue;
    }

    // Top-level files (the README catalog) are checked separately.
    if (entry.isFile() && dir !== generatedRoot) {
      files.push(fullPath);
    }
  }

  return files.sort();
}

// Files that sit next to a canonical SKILL.md (scripts, templates) travel with
// the skill into its mirror dir, keeping relative paths.
async function collectSiblingFiles(skill) {
  const root = dirname(skill.canonicalPath);
  const found = [];
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && !(dir === root && entry.name === 'SKILL.md')) found.push(relative(root, full));
    }
  };
  await walk(root);
  return found.sort();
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
  const skillMirrorMap = buildSkillMirrorMap(registeredSkills);
  const generatedFiles = await collectSkillFiles(generatedRoot);
  const generatedReferenceFiles = await collectReferenceFiles(generatedReferencesDir);
  const siblingsBySlug = new Map();
  for (const skill of registeredSkills) siblingsBySlug.set(skill.slug, await collectSiblingFiles(skill));
  const canonicalRelative = registeredSkills
    .flatMap(({ slug }) => [`${slug}/SKILL.md`, ...siblingsBySlug.get(slug).map((file) => `${slug}/${file}`)])
    .sort();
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

  for (const skill of registeredSkills) {
    for (const file of siblingsBySlug.get(skill.slug)) {
      const canonical = await readFile(join(dirname(skill.canonicalPath), file));
      const generated = await readFile(join(generatedRoot, skill.slug, file));
      if (!canonical.equals(generated)) throw new Error(`generated skill file mismatch for ${skill.slug}/${file}`);
    }
  }

  for (const matchingSkill of registeredSkills) {
    const relativeSkillPath = `${matchingSkill.slug}/SKILL.md`;
    const generatedFile = join(generatedRoot, relativeSkillPath);
    const expectedContents = buildMirrorContents({
      contents: await readFile(matchingSkill.canonicalPath, 'utf8'),
      canonicalPath: matchingSkill.canonicalPath,
      slug: matchingSkill.slug,
      referenceMirrorMap,
      skillMirrorMap,
    });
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

  const generatedReadme = await readFile(join(generatedRoot, 'README.md'), 'utf8');

  if (buildMirrorReadme(registeredSkills) !== generatedReadme) {
    throw new Error('generated skill catalog is stale; run node scripts/sync-skills.mjs');
  }

  const expectedOverrides = serializeSkillOverrides(buildSkillOverrides(registeredSkills));

  if (expectedOverrides !== await readFile(skillOverridesPath, 'utf8').catch(() => '')) {
    throw new Error('generated skill-overrides.json is stale; run node scripts/sync-skills.mjs');
  }
}

async function syncSkills() {
  await mkdir(generatedRoot, { recursive: true });
  // Clear the mirror but keep directories another tool owns.
  for (const entry of await readdir(generatedRoot, { withFileTypes: true })) {
    if (entry.isDirectory() && externalSkillDirs.includes(entry.name)) continue;
    await rm(join(generatedRoot, entry.name), { recursive: true, force: true });
  }
  await rm(generatedReferencesDir, { recursive: true, force: true });
  const registeredSkills = await loadRegisteredSkills();
  const registeredReferences = await loadRegisteredReferences();
  const referenceMirrorMap = buildReferenceMirrorMap(registeredReferences);
  const skillMirrorMap = buildSkillMirrorMap(registeredSkills);

  for (const { canonicalPath, generatedPath, slug } of registeredSkills) {
    await mkdir(dirname(generatedPath), { recursive: true });
    const contents = buildMirrorContents({
      contents: await readFile(canonicalPath, 'utf8'),
      canonicalPath,
      slug,
      referenceMirrorMap,
      skillMirrorMap,
    });
    await writeFile(generatedPath, contents, 'utf8');
    const skill = registeredSkills.find((candidate) => candidate.slug === slug);
    for (const file of await collectSiblingFiles(skill)) {
      const target = join(dirname(generatedPath), file);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(join(dirname(canonicalPath), file), target);
    }
  }

  for (const mirroredReference of referenceMirrorMap.values()) {
    await mkdir(dirname(mirroredReference.generatedPath), { recursive: true });
    const contents = await readFile(mirroredReference.canonicalPath, 'utf8');
    await writeFile(mirroredReference.generatedPath, contents, 'utf8');
  }

  await writeFile(join(generatedRoot, 'README.md'), buildMirrorReadme(registeredSkills), 'utf8');
  await writeFile(
    skillOverridesPath,
    serializeSkillOverrides(buildSkillOverrides(registeredSkills)),
    'utf8',
  );
}

if (checkMode) {
  await ensureMirrorMatches();
  process.stdout.write('Skill mirror is in sync.\n');
} else {
  await syncSkills();
  await ensureMirrorMatches();
  process.stdout.write('Synced canonical skills into .agents/skills.\n');
}
