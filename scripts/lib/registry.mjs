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

// Every mirrored skill folder is named `aw-<category>-<base>` so a single prefix
// selects the whole workspace in a tool's skill picker and a category prefix
// narrows it. Keyed on the entry's declared domain rather than its path, because
// domain is the semantic field and subtree depth varies between domains.
export const MIRROR_CATEGORIES = Object.freeze({
  'workspace': 'workspace',
  'platform-core': 'core',
  'platform-frontend': 'frontend',
  'platform-services': 'services',
  'platform-review': 'review',
  'platform-design': 'design',
  'platform-sdet': 'sdet',
  'platform-data': 'data',
  'mobile-core-flutter': 'flutter',
  'mobile-core-quality': 'mobile-quality',
  'mobile-core-product': 'product',
});

export const MIRROR_SLUG_PREFIX = 'aw';

// Distinct categories are what make cross-domain slug collisions impossible, so
// a duplicate here would silently reintroduce them.
if (new Set(Object.values(MIRROR_CATEGORIES)).size !== Object.keys(MIRROR_CATEGORIES).length) {
  throw new Error('MIRROR_CATEGORIES must map every domain to a distinct category');
}

// `mirrorSlug` overrides only the segment after the category prefix; it exists to
// de-stutter names like `aw-flutter-flutter-unit-tests` and to break same-domain
// collisions.
export function deriveMirrorSlug(entry) {
  const category = MIRROR_CATEGORIES[entry.domain];

  if (!category) {
    throw new Error(`no mirror category registered for domain: ${entry.domain}`);
  }

  const base = entry.mirrorSlug ?? entry.path.split('/').at(-2);

  if (!base) {
    return undefined;
  }

  return `${MIRROR_SLUG_PREFIX}-${category}-${base}`;
}

// Default stack for each stack-tier domain. Domains absent here (workspace,
// platform-core) are "rare": listed name-only and loaded on demand.
const DOMAIN_STACKS = Object.freeze({
  'mobile-core-flutter': 'flutter',
  'platform-frontend': 'frontend',
  'platform-services': 'services',
  'platform-data': 'data',
  'platform-design': 'design',
  'platform-sdet': 'qa',
  'mobile-core-quality': 'qa',
  'mobile-core-product': 'product',
  'platform-review': 'review',
});

export const KNOWN_STACKS = Object.freeze([...new Set(Object.values(DOMAIN_STACKS))].sort());

// Explicit registry `tier`/`stacks` win; otherwise the domain decides.
export function resolveSkillTier(entry) {
  const domainStack = DOMAIN_STACKS[entry.domain];
  const tier = entry.tier ?? (domainStack ? 'stack' : 'rare');
  const stacks = entry.stacks ?? (entry.tier === undefined && domainStack ? [domainStack] : []);

  return { tier, stacks: [...stacks] };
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
      description: entry.description,
      domain: entry.domain,
      category: MIRROR_CATEGORIES[entry.domain],
      phases: entry.phases ?? [],
      status: entry.status,
      ...resolveSkillTier(entry),
      reviewedAt: entry.reviewedAt,
      replacement: entry.replacement,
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
