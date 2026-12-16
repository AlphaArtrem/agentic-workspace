import { dirname, join } from 'node:path';
import { generatedReferencesDir } from './paths.mjs';
import { MIRROR_CATEGORIES, MIRROR_SLUG_PREFIX } from './registry.mjs';
import { toMarkdownTable } from './reporting.mjs';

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

export function buildSkillMirrorMap(registeredSkills) {
  return new Map(registeredSkills.map((skill) => [skill.canonicalPath, skill]));
}

// Walks the relative markdown links in a registry file and lets the caller remap
// the ones that resolve to a file the output renames. The resolver receives the
// absolute canonical path of the target and returns the new href, or a falsy
// value to keep the link unchanged. Shared by the skill mirror and the docs
// catalog (scripts/lib/docs-catalog.mjs).
export function rewriteRelativeLinks(contents, canonicalSkillPath, resolveMirrorHref) {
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

    const rewritten = resolveMirrorHref(join(dirname(canonicalSkillPath), href));

    if (!rewritten) {
      return fullMatch;
    }

    return `${prefix}${rewritten}${hash ? `#${hash}` : ''}${suffix}`;
  });
}

// References are flattened into .agents/references/, losing their subtree.
export function rewriteReferenceLinks(contents, canonicalSkillPath, referenceMirrorMap) {
  return rewriteRelativeLinks(contents, canonicalSkillPath, (resolved) => {
    const mirroredReference = referenceMirrorMap.get(resolved);
    return mirroredReference && `../../references/${mirroredReference.generatedName}`;
  });
}

// Skills cite each other by canonical directory name, and those directories are
// renamed in the mirror, so the links have to follow.
export function rewriteSkillLinks(contents, canonicalSkillPath, skillMirrorMap) {
  return rewriteRelativeLinks(contents, canonicalSkillPath, (resolved) => {
    const mirroredSkill = skillMirrorMap.get(resolved);
    return mirroredSkill && `../${mirroredSkill.slug}/SKILL.md`;
  });
}

// The mirror folder name is what a tool's skill picker shows, so the frontmatter
// name is rewritten to match it. Canonical files keep their `<domain>:<slug>`
// name. Scoped to the leading frontmatter block: a global match would corrupt a
// `name:` line inside a fenced example.
export function rewriteSkillName(contents, slug) {
  return contents.replace(/^(---\r?\n)([\s\S]*?)(\r?\n---)/, (fullMatch, open, body, close) => {
    const rewritten = body
      .replace(/^name:.*$/m, `name: ${slug}`)
      .replace(/^description:[ \t]*(.*)$/m, (line, value) => `description: ${yamlSafeScalar(value)}`);
    return `${open}${rewritten}${close}`;
  });
}

// Strict YAML readers (Copilot CLI) reject a plain scalar that holds `: ` or ` #`, and skip the whole
// skill, so the mirror quotes such descriptions. Canonical files stay plain; quoted values are kept.
function yamlSafeScalar(value) {
  const trimmed = value.trim();
  const alreadyQuoted = /^"(?:[^"\\]|\\.)*"$|^'(?:[^']|'')*'$/.test(trimmed);
  if (alreadyQuoted || !/(:\s| #|:$)|^[\[\]{}&*!|>'"%@`#?,-]/.test(trimmed)) return value;
  return JSON.stringify(trimmed);
}

// Single source of truth for mirrored skill contents. Both the writer and the
// --check comparison call this, so they cannot drift apart.
export function buildMirrorContents({
  contents,
  canonicalPath,
  slug,
  referenceMirrorMap,
  skillMirrorMap,
}) {
  const withReferenceLinks = rewriteReferenceLinks(contents, canonicalPath, referenceMirrorMap);
  const withSkillLinks = rewriteSkillLinks(withReferenceLinks, canonicalPath, skillMirrorMap);
  return rewriteSkillName(withSkillLinks, slug);
}

export const SKILL_PHASES = Object.freeze([
  ['plan', 'Deciding what and how, before the code exists'],
  ['build', 'Writing or changing code'],
  ['review', 'Evaluating existing work against a standard'],
  ['ship', 'Merging, releasing, communicating'],
  ['operate', 'Running the system after release'],
]);

// The catalog ships inside the mirror, so it reaches every tool that symlinks
// .agents/skills without any separate distribution step. Phase is the axis a
// picker cannot filter on, which is why it is spelled out here.
export function buildMirrorReadme(skills) {
  const categoryCounts = new Map();

  for (const skill of skills) {
    categoryCounts.set(skill.category, (categoryCounts.get(skill.category) ?? 0) + 1);
  }

  const categoryRows = [...categoryCounts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .map(([category, count]) => [
      category,
      `\`${MIRROR_SLUG_PREFIX}-${category}-\``,
      String(count),
      Object.keys(MIRROR_CATEGORIES).find((domain) => MIRROR_CATEGORIES[domain] === category),
    ]);

  const phaseSections = SKILL_PHASES.flatMap(([phase, blurb]) => {
    const matching = skills.filter((skill) => skill.phases.includes(phase));

    if (matching.length === 0) return [];

    return [
      `### ${phase}`,
      '',
      `${blurb}.`,
      '',
      ...matching.map((skill) => `- \`${skill.slug}\``),
      '',
    ];
  });

  return [
    '# Generated Skills Mirror',
    '',
    'This directory is generated from registered canonical skills under `.aw_registry/`.',
    'Supporting references are generated alongside it under `.agents/references/`.',
    'Edit canonical skills there, then run `node scripts/sync-skills.mjs`.',
    '',
    '## Filtering',
    '',
    `Every folder here is named \`${MIRROR_SLUG_PREFIX}-<category>-<slug>\`. Type \`${MIRROR_SLUG_PREFIX}-\` to see all ${skills.length} workspace`,
    'skills, or a category prefix to narrow to one area.',
    '',
    toMarkdownTable(['Category', 'Prefix', 'Skills', 'Canonical domain'], categoryRows),
    '',
    '## By phase',
    '',
    'A skill can belong to more than one phase, so it may appear more than once.',
    '',
    ...phaseSections,
    '## All skills',
    '',
    toMarkdownTable(
      ['Skill', 'Category', 'Phases', 'Description'],
      skills.map((skill) => [
        `\`${skill.slug}\``,
        skill.category,
        skill.phases.join(', '),
        skill.description,
      ]),
    ),
    '',
  ].join('\n');
}
