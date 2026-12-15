// Search documents (skills and references) for `aw-skills find` and the MCP overlay.
import { readFile } from 'node:fs/promises';
import { relative } from 'node:path';
import { buildReferenceMirrorMap } from './mirror.mjs';
import { repoRoot } from './paths.mjs';
import { loadRegisteredReferences, loadRegisteredSkills } from './registry.mjs';

function stripFrontmatter(text) {
  return text.replace(/^---\n[\s\S]*?\n---\n?/, '');
}

export async function loadSearchDocs() {
  const skills = await loadRegisteredSkills();
  const references = buildReferenceMirrorMap(await loadRegisteredReferences());
  const docs = [];
  for (const skill of skills) {
    docs.push({
      name: skill.slug,
      type: 'skill',
      description: skill.description,
      path: relative(repoRoot, skill.generatedPath),
      body: stripFrontmatter(await readFile(skill.canonicalPath, 'utf8')),
    });
  }
  for (const ref of references.values()) {
    docs.push({
      name: ref.generatedName,
      type: 'reference',
      description: ref.description,
      path: relative(repoRoot, ref.generatedPath),
      body: stripFrontmatter(await readFile(ref.canonicalPath, 'utf8')),
    });
  }
  return docs;
}
