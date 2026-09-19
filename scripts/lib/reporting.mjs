import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fromRepoRoot } from './paths.mjs';

// Optional reports are written into the docs site beside a tracked index page.
// They are gitignored; the site builds with or without them.
export const docsReportsDir = fromRepoRoot('website', 'docs', 'reference', 'reports');

export function docsReportPath(fileName) {
  return join(docsReportsDir, fileName);
}

// Docs site pages need front matter; JSON quoting keeps any title YAML-safe.
export function withTitleFrontMatter(title, markdown) {
  return `---\ntitle: ${JSON.stringify(title)}\n---\n\n${markdown}`;
}

export function toMarkdownTable(headers, rows) {
  const headerRow = `| ${headers.join(' | ')} |`;
  const separatorRow = `| ${headers.map(() => '---').join(' | ')} |`;
  const bodyRows = rows.map((row) => `| ${row.join(' | ')} |`);
  return [headerRow, separatorRow, ...bodyRows].join('\n');
}

export async function writeGeneratedReport(file, contents) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, contents, 'utf8');
}
