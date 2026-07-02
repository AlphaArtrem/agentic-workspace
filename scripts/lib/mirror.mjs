import { dirname, join } from 'node:path';
import { generatedReferencesDir } from './paths.mjs';

export function buildReferenceMirrorMap(registeredReferences) {
  const basenameCounts = new Map();

  for (const reference of registeredReferences) {
    const basename = reference.path.split('/').at(-1);
    basenameCounts.set(basename, (basenameCounts.get(basename) ?? 0) + 1);
  }

  return new Map(registeredReferences.map((reference) => {
    const basename = reference.path.split('/').at(-1);
    const generatedName = basenameCounts.get(basename) === 1
      ? basename
      : `${reference.path.replace('/references/', '/').replace(/\//g, '-').replace(/\.md$/, '')}.md`;

    return [
      reference.canonicalPath,
      {
        ...reference,
        generatedName,
        generatedPath: join(generatedReferencesDir, generatedName),
      },
    ];
  }));
}

export function rewriteReferenceLinks(contents, canonicalSkillPath, referenceMirrorMap) {
  return contents.replace(/(!?\[[^\]]+\]\()([^)]+)(\))/g, (fullMatch, prefix, target, suffix) => {
    const [href, hash = ''] = target.trim().split('#');

    if (
      href === ''
      || href.startsWith('/')
      || href.startsWith('mailto:')
      || /^[a-z][a-z0-9+.-]*:/i.test(href)
    ) {
      return fullMatch;
    }

    const resolved = join(dirname(canonicalSkillPath), href);
    const mirroredReference = referenceMirrorMap.get(resolved);

    if (!mirroredReference) {
      return fullMatch;
    }

    const rewritten = `../../references/${mirroredReference.generatedName}${hash ? `#${hash}` : ''}`;
    return `${prefix}${rewritten}${suffix}`;
  });
}
