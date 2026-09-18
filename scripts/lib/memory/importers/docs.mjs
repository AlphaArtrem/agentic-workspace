import {
  candidateRecord,
  collectFiles,
  firstUsefulLine,
  readProjectFile,
  shortQuote,
  stableMemoryId,
  subjectFromPath,
} from './common.mjs';

const DOC_EXTENSIONS = new Set(['.md', '.mdx', '.txt']);

export async function importDocCandidates(root, paths = [], { now = new Date() } = {}) {
  const files = await collectFiles(root, paths, DOC_EXTENSIONS);
  const records = [];

  for (const file of files) {
    const contents = await readProjectFile(root, file);
    const quote = firstUsefulLine(contents);
    records.push(candidateRecord({
      id: stableMemoryId('import_doc', [file, quote]),
      type: 'artifact',
      scope: 'file',
      subject: subjectFromPath(file),
      statement: `Review imported documentation from ${file}: ${shortQuote(quote)}.`,
      evidence: [{
        kind: 'file',
        ref: file,
        quote: shortQuote(quote),
        observed_at: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
      }],
      tags: ['imported', 'docs'],
      now,
    }));
  }

  return records;
}
