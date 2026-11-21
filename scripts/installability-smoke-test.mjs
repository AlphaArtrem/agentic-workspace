import { cp, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { externalSkillDirs, generatedSkillsDir, repoRoot } from './lib/paths.mjs';

async function pathExists(file) {
  try {
    await stat(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function collectFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...await collectFiles(fullPath));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }

  return files.sort();
}

async function validateMarkdownLinks(files) {
  const markdownLinkPattern = /!?\[[^\]]+\]\(([^)]+)\)/g;
  const brokenLinks = [];

  for (const file of files.filter((candidate) => candidate.endsWith('.md'))) {
    const contents = await readFile(file, 'utf8');
    let match;

    while ((match = markdownLinkPattern.exec(contents)) !== null) {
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

      const resolved = resolve(dirname(file), href);
      if (!(await pathExists(resolved))) {
        brokenLinks.push(`${relative(repoRoot, file)} -> ${href}`);
      }
    }
  }

  return brokenLinks;
}

// A new install gets only what the mirror owns. Folders another tool keeps
// inside .agents/skills/ (the desktop app's `synced/`) stay out of the copy,
// so their contents are neither shipped nor checked.
function isOwnedByMirror(sourceAgentsRoot) {
  const skipped = new Set(externalSkillDirs.map((name) => join(sourceAgentsRoot, 'skills', name)));
  return (source) => !skipped.has(source);
}

// Copies `sourceAgentsRoot` into a scratch target repository and returns the
// list of installability failures (empty when the mirror is portable).
export async function findInstallabilityFailures({ sourceAgentsRoot = dirname(generatedSkillsDir) } = {}) {
  const tempRoot = await mkdtemp(join(tmpdir(), 'aw-installability-'));
  const targetRoot = join(tempRoot, 'target-repo');
  const qualityRubric = JSON.parse(
    await readFile(join(repoRoot, '.aw_registry', 'quality', 'skill-rubric.json'), 'utf8'),
  );
  const bannedTerms = qualityRubric.bannedTerms ?? [];

  try {
    await cp(sourceAgentsRoot, join(targetRoot, '.agents'), {
      recursive: true,
      filter: isOwnedByMirror(sourceAgentsRoot),
    });
    const copiedFiles = await collectFiles(join(targetRoot, '.agents'));
    const duplicateSkillDirs = new Set();
    const skillDirNames = new Set();
    const bannedMatches = [];
    const absolutePathMatches = [];
    // Machine-specific absolute paths must never reach the portable mirror:
    // check for this machine's home directory and this clone's location
    // instead of hardcoding any one user's path.
    const leakedPathMarkers = [homedir(), repoRoot]
      .map((path) => path.replace(/[\\/]+$/, ''))
      .filter((path) => path.length > 1)
      .map((path) => `${path}${sep}`);

    for (const file of copiedFiles) {
      const contents = await readFile(file, 'utf8');
      const relPath = relative(targetRoot, file);

      if (leakedPathMarkers.some((marker) => contents.includes(marker))) {
        absolutePathMatches.push(relPath);
      }

      for (const term of bannedTerms) {
        if (contents.toLowerCase().includes(term.toLowerCase())) {
          bannedMatches.push(`${relPath}: ${term}`);
        }
      }
    }

    for (const skillFile of copiedFiles.filter((file) => file.endsWith('/SKILL.md'))) {
      const skillDirName = relative(join(targetRoot, '.agents', 'skills'), dirname(skillFile));
      if (skillDirNames.has(skillDirName)) {
        duplicateSkillDirs.add(skillDirName);
      }
      skillDirNames.add(skillDirName);
    }

    const brokenLinks = await validateMarkdownLinks(copiedFiles);

    return [
      ...absolutePathMatches.map((match) => `absolute workspace path leaked into ${match}`),
      ...bannedMatches.map((match) => `banned term leaked into ${match}`),
      ...brokenLinks.map((match) => `broken relative link: ${match}`),
      ...[...duplicateSkillDirs].map((match) => `duplicate skill folder: ${match}`),
    ];
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

async function main() {
  const failures = await findInstallabilityFailures();

  if (failures.length > 0) {
    for (const failure of failures) {
      process.stderr.write(`${failure}\n`);
    }
    process.exitCode = 1;
    return;
  }

  process.stdout.write('Installability smoke test passed for .agents/skills and .agents/references.\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await main();
}
