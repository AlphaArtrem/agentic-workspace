import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
export const registryRoot = join(repoRoot, '.aw_registry');
export const registryPath = join(registryRoot, 'registry.json');
export const registrySchemaPath = join(registryRoot, 'registry.schema.json');
export const generatedSkillsDir = join(repoRoot, '.agents', 'skills');
export const generatedReferencesDir = join(repoRoot, '.agents', 'references');

export function fromRepoRoot(...segments) {
  return join(repoRoot, ...segments);
}
