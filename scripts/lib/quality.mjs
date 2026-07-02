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
    } else if (!rubric.descriptionPrefixes.some((prefix) => frontmatter.description.startsWith(prefix))) {
      issues.push(`description must start with one of: ${rubric.descriptionPrefixes.join(', ')}`);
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

  return issues;
}
