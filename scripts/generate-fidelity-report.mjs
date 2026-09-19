import { readFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { fromRepoRoot, repoRoot } from './lib/paths.mjs';
import {
  docsReportPath,
  toMarkdownTable,
  withTitleFrontMatter,
  writeGeneratedReport,
} from './lib/reporting.mjs';

function parseBackupArg(argv) {
  const index = argv.indexOf('--backup');
  if (index === -1) return null;
  return argv[index + 1] ?? null;
}

function countWords(contents) {
  return contents.trim().split(/\s+/).filter(Boolean).length;
}

async function main() {
  const backupArg = parseBackupArg(process.argv);

  if (!backupArg) {
    process.stdout.write('Skipping fidelity report: no --backup path provided.\n');
    return;
  }

  const backupRoot = resolve(backupArg);
  const fidelityMap = JSON.parse(
    await readFile(fromRepoRoot('.aw_registry', 'fidelity-map.json'), 'utf8'),
  );
  const rows = [];

  for (const mapping of fidelityMap.mappings ?? []) {
    const currentPath = fromRepoRoot('.aw_registry', mapping.currentPath);
    const backupPath = join(backupRoot, mapping.backupPath);
    const currentContents = await readFile(currentPath, 'utf8');
    const backupContents = await readFile(backupPath, 'utf8');

    rows.push([
      mapping.currentPath,
      mapping.backupPath,
      String(countWords(currentContents)),
      String(countWords(backupContents)),
      currentContents === backupContents ? 'exact' : 'changed',
    ]);
  }

  const markdown = [
    '# Fidelity Report',
    '',
    `Backup root: \`${relative(repoRoot, backupRoot) || backupRoot}\``,
    '',
    rows.length === 0
      ? 'No fidelity mappings are currently defined.'
      : toMarkdownTable(
        ['Current Path', 'Backup Path', 'Current Words', 'Backup Words', 'Status'],
        rows,
      ),
    '',
  ].join('\n');

  await writeGeneratedReport(
    docsReportPath('fidelity-report.md'),
    withTitleFrontMatter('Fidelity Report', markdown),
  );

  process.stdout.write(`Generated fidelity report for ${rows.length} mapped entries.\n`);
}

await main();
