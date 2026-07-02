import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  generatedReferencesDir,
  generatedSkillsDir,
  registryPath,
  registryRoot,
  registrySchemaPath,
  repoRoot,
} from './paths.mjs';

export function deriveMirrorSlug(entry) {
  return entry.mirrorSlug ?? entry.path.split('/').at(-2);
}

export async function loadRegistry() {
  return JSON.parse(await readFile(registryPath, 'utf8'));
}

export async function loadRegistrySchema() {
  return JSON.parse(await readFile(registrySchemaPath, 'utf8'));
}

export async function loadRegisteredSkills() {
  const registry = await loadRegistry();
  const seenSlugs = new Set();
  const skills = [];

  for (const entry of registry.entries) {
    if (entry.type !== 'skill') continue;

    const slug = deriveMirrorSlug(entry);

    if (!slug) {
      throw new Error(`unable to derive skill slug from ${entry.path}`);
    }

    if (seenSlugs.has(slug)) {
      throw new Error(`duplicate mirrored skill slug detected: ${slug}`);
    }

    seenSlugs.add(slug);
    skills.push({
      name: entry.name,
      slug,
      path: entry.path,
      canonicalPath: join(registryRoot, entry.path),
      generatedPath: join(generatedSkillsDir, slug, 'SKILL.md'),
      root: repoRoot,
    });
  }

  return skills.sort((left, right) => {
    if (left.slug === right.slug) return 0;
    return left.slug < right.slug ? -1 : 1;
  });
}

export async function loadRegisteredReferences() {
  const registry = await loadRegistry();
  return registry.entries
    .filter((entry) => entry.type === 'reference')
    .map((entry) => ({
      ...entry,
      canonicalPath: join(registryRoot, entry.path),
      generatedRoot: generatedReferencesDir,
    }))
    .sort((left, right) => left.path.localeCompare(right.path));
}
