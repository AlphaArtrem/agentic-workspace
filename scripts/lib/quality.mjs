import { stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { extractHeadings, extractRelativeMarkdownLinks, parseFrontmatter } from './markdown.mjs';

async function pathExists(file) {
  try {
    await stat(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

export function loadSkillException(exceptions, skillName) {
  return exceptions.skills?.[skillName] ?? {};
}

export async function validateSkillFile({ entry, file, contents, rubric, exceptions }) {
  const issues = [];
  const frontmatter = parseFrontmatter(contents);
  const headings = new Set(extractHeadings(contents));
  const links = extractRelativeMarkdownLinks(contents);
  const skillException = loadSkillException(exceptions, entry.name);
  const allowedMissingSections = new Set(skillException.allowMissingSections ?? []);

  if (!frontmatter) {
    issues.push('missing frontmatter');
  } else {
    if (!frontmatter.description) {
      issues.push('missing frontmatter description');
    } else {
      if (!rubric.descriptionPrefixes.some((prefix) => frontmatter.description.startsWith(prefix))) {
        issues.push(`description must start with one of: ${rubric.descriptionPrefixes.join(', ')}`);
      }
      if (frontmatter.description.length > (rubric.maxDescriptionLength ?? 200)) {
        issues.push(`description exceeds ${rubric.maxDescriptionLength ?? 200} characters`);
      }
    }
  }

  for (const section of rubric.requiredSections) {
    if (!headings.has(section) && !allowedMissingSections.has(section)) {
      issues.push(`missing required section: ${section}`);
    }
  }

  for (const link of links) {
    const resolved = resolve(dirname(file), link);
    if (!(await pathExists(resolved))) {
      issues.push(`broken relative reference: ${link}`);
    }
  }

  const lowered = contents.toLowerCase();
  for (const term of rubric.bannedTerms) {
    if (lowered.includes(term.toLowerCase())) {
      issues.push(`contains banned term: ${term}`);
    }
  }

  for (const phrase of rubric.bannedPhrases ?? []) {
    if (new RegExp(phrase, 'i').test(contents)) {
      issues.push(`contains banned phrase pattern: ${phrase}`);
    }
  }

  return issues;
}

function normalizeLine(line) {
  return line
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\]\([^)]*\)/g, ']()');
}

function contentLines(contents) {
  const body = contents.replace(/^---\n[\s\S]*?\n---\n/, '');
  return body
    .split('\n')
    .filter((line) => !line.startsWith('#'))
    .map(normalizeLine)
    .filter((line) => line.length > 0);
}

export function detectSharedLineClusters(skillContents, {
  minLineLength = 60,
  minSkillCount = 5,
  pairOverlapThreshold = 0.4,
  allowSharedLines = [],
} = {}) {
  const issues = [];
  const allowed = new Set(allowSharedLines.map(normalizeLine));
  const lineSets = skillContents.map(({ name, contents }) => ({
    name,
    lines: new Set(contentLines(contents)),
  }));

  const lineOwners = new Map();
  for (const { name, lines } of lineSets) {
    for (const line of lines) {
      if (line.length < minLineLength || allowed.has(line)) continue;
      if (!lineOwners.has(line)) lineOwners.set(line, []);
      lineOwners.get(line).push(name);
    }
  }

  for (const [line, owners] of lineOwners) {
    if (owners.length >= minSkillCount) {
      issues.push(
        `line duplicated across ${owners.length} skills (${owners.slice(0, 3).join(', ')}, ...): "${line.slice(0, 80)}"`,
      );
    }
  }

  for (let i = 0; i < lineSets.length; i += 1) {
    for (let j = i + 1; j < lineSets.length; j += 1) {
      const left = lineSets[i];
      const right = lineSets[j];
      const smaller = Math.min(left.lines.size, right.lines.size);
      if (smaller === 0) continue;

      let shared = 0;
      for (const line of left.lines) {
        if (line.length >= minLineLength && !allowed.has(line) && right.lines.has(line)) shared += 1;
      }

      if (shared / smaller > pairOverlapThreshold) {
        issues.push(
          `${left.name} and ${right.name} share ${Math.round((shared / smaller) * 100)}% of their content lines; merge or differentiate them`,
        );
      }
    }
  }

  return issues;
}

export function detectDuplicateDescriptions(skillContents) {
  const issues = [];
  const byDescription = new Map();

  for (const { name, contents } of skillContents) {
    const description = parseFrontmatter(contents)?.description;
    if (!description) continue;
    if (!byDescription.has(description)) byDescription.set(description, []);
    byDescription.get(description).push(name);
  }

  for (const [description, owners] of byDescription) {
    if (owners.length > 1) {
      issues.push(`identical description on ${owners.join(', ')}: "${description.slice(0, 80)}"`);
    }
  }

  return issues;
}
