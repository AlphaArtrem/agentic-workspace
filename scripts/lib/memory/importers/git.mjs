import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';
import { candidateRecord, shortQuote, stableMemoryId } from './common.mjs';

const execFile = promisify(execFileCallback);

async function gitLog(root, limit) {
  const { stdout } = await execFile('git', [
    'log',
    `--max-count=${limit}`,
    '--date=iso-strict',
    '--pretty=format:%H%x1f%ad%x1f%s',
  ], { cwd: root });
  return stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [sha, date, subject] = line.split('\x1f');
      return { sha, date, subject };
    });
}

export async function importGitCandidates(root, { limit = 10, now = new Date() } = {}) {
  const commits = await gitLog(root, limit);
  const timestamp = now.toISOString().replace(/\.\d{3}Z$/, 'Z');

  return commits.map((commit) => candidateRecord({
    id: stableMemoryId('import_git', [commit.sha, commit.subject]),
    type: 'artifact',
    scope: 'repo',
    subject: `commit ${commit.sha.slice(0, 12)}`,
    statement: `Review git commit ${commit.sha.slice(0, 12)} for durable project memory: ${shortQuote(commit.subject)}.`,
    evidence: [{
      kind: 'commit',
      ref: commit.sha,
      quote: shortQuote(commit.subject),
      observed_at: timestamp,
    }],
    tags: ['imported', 'git'],
    now,
  }));
}
