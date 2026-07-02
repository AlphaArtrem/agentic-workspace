import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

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
