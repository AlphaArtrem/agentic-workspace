import { readFile } from 'node:fs/promises';

export async function readMarkdownFile(file) {
  return readFile(file, 'utf8');
}

export function parseFrontmatter(contents) {
  const match = contents.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) return null;

  const lines = match[1].split('\n');
  const data = {};

  for (const line of lines) {
    const fieldMatch = line.match(/^([A-Za-z0-9_-]+):\s*(.+)\s*$/);
    if (fieldMatch) {
      data[fieldMatch[1]] = fieldMatch[2].replace(/^["']|["']$/g, '');
    }
  }

  return data;
}

export function extractHeadings(contents) {
  return [...contents.matchAll(/^##\s+(.+)$/gm)].map((match) => match[1].trim());
}

export function extractRelativeMarkdownLinks(contents) {
  const markdownLinkPattern = /!?\[[^\]]+\]\(([^)]+)\)/g;
  const links = [];

  for (const match of contents.matchAll(markdownLinkPattern)) {
    const target = match[1].trim();
    const [href] = target.split('#');

    if (
      href === ''
      || href.startsWith('/')
      || href.startsWith('mailto:')
      || /^[a-z][a-z0-9+.-]*:/i.test(href)
    ) {
      continue;
    }

    links.push(href);
  }

  return links;
}
