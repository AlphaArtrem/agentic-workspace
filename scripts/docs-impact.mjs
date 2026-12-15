// Keeps the human docs in step with the code: a change that touches a mapped
// area (scripts, hooks, CI, canonical sources) must also touch one of that
// area's doc pages and the changelog, and hand-written docs must not name
// scripts, options, commands, or paths that no longer exist.
//
//   node scripts/docs-impact.mjs                            uncommitted changes (tracked and untracked) vs HEAD
//   node scripts/docs-impact.mjs --staged [--message-file <file>]
//                                                           the staged change; the commit-msg hook passes the message
//   node scripts/docs-impact.mjs --range <from>..<to>       commits in a push (from may be the zero SHA)
//   node scripts/docs-impact.mjs --range <base>...<head>    a pull request (from the merge base)
//   node scripts/docs-impact.mjs --references               stale-reference and scripts-page checks only
//   node scripts/docs-impact.mjs --hook stop [--antigravity]
//                                                           Claude Code, Codex, or Antigravity Stop hook: JSON on stdin, fails open
//
// Options: --root <dir> (default: this checkout), --map <file> (default:
// .aw_registry/quality/docs-impact-map.json under the root).
// Exit codes: 0 ok, 1 docs missing or stale references, 2 usage or git error.
// The map, the exemptions, and the trailer are described in
// website/docs/contributing/writing-docs.md.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { repoRoot } from './lib/paths.mjs';
import {
  checkPageReferences,
  checkScriptsPage,
  DEFAULT_MAP_PATH,
  evaluateDocsImpact,
  extractCode,
  findPathReferences,
  globToRegExp,
  loadDocsImpactMap,
  matchesAny,
  parseDocsImpactTrailer,
  parseMemoryUsage,
  rankPages,
} from './lib/docs-impact.mjs';

const ZERO_SHA = /^0+$/;
const STOP_STATE_FILE = 'docs-impact-stop.json';
const STOP_STATE_LIMIT = 50;
const MAX_LISTED_PAGES = 6;

class UsageError extends Error {}

// ---------------------------------------------------------------------------
// Arguments

function parseArgs(argv) {
  const options = { mode: 'worktree', root: repoRoot, map: null, messageFile: null, range: null, hook: null, antigravity: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith('--')) throw new UsageError(`${arg} needs a value`);
      index += 1;
      return next;
    };
    if (arg === '--staged') options.mode = 'staged';
    else if (arg === '--references') options.mode = 'references';
    else if (arg === '--range') { options.mode = 'range'; options.range = value(); }
    else if (arg === '--hook') { options.mode = 'hook'; options.hook = value(); }
    else if (arg === '--antigravity') options.antigravity = true;
    else if (arg === '--message-file') options.messageFile = value();
    else if (arg === '--root') options.root = resolve(value());
    else if (arg === '--map') options.map = value();
    else if (arg === '--help' || arg === '-h') options.mode = 'help';
    else throw new UsageError(`unknown option ${arg}`);
  }
  if (options.hook !== null && options.hook !== 'stop') throw new UsageError('--hook supports only: stop');
  if (options.messageFile && options.mode !== 'staged') throw new UsageError('--message-file needs --staged');
  return options;
}

// ---------------------------------------------------------------------------
// Git

function git(root, args, { allowFailure = false, input } = {}) {
  try {
    return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
      cwd: root,
      encoding: 'utf8',
      input,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (error) {
    if (allowFailure) return null;
    throw new Error(`git ${args.join(' ')} failed: ${String(error.stderr || error.message).trim()}`);
  }
}

const lines = (text) => (text ?? '').split('\n').map((line) => line.trim()).filter(Boolean);
const isCommit = (root, rev) => git(root, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`], { allowFailure: true }) !== null;
const emptyTree = (root) => git(root, ['hash-object', '-t', 'tree', '--stdin'], { input: '' }).trim();

// The paths (of those given) that .gitignore excludes. `git check-ignore`
// exits 1 when none is ignored, which is not an error.
function gitIgnored(root, paths) {
  if (paths.length === 0) return '';
  try {
    return execFileSync('git', ['check-ignore', '--no-index', '--stdin'], {
      cwd: root, encoding: 'utf8', input: paths.join('\n'), stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (error) {
    if (error.status === 1) return '';
    throw new Error(`git check-ignore failed: ${String(error.stderr || error.message).trim()}`);
  }
}

// Paths in a diff, and the subset whose change is more than whitespace.
function diffFiles(root, diffArgs) {
  const touched = lines(git(root, ['diff', '--no-renames', '--name-only', ...diffArgs]));
  const substantive = new Set(
    lines(git(root, ['diff', '--no-renames', '--numstat', '-w', '--ignore-blank-lines', ...diffArgs]))
      .map((line) => line.split('\t').slice(2).join('\t')),
  );
  return { touched, formattingOnly: new Set(touched.filter((path) => !substantive.has(path))) };
}

// Resolves `<from>..<to>` (a push) or `<base>...<head>` (a pull request) to
// the commits to diff. A zero, unknown, or unrelated `from` (a new branch or
// a force-push) falls back to the merge base, then to the last commit alone.
function resolveRange(root, spec) {
  const match = String(spec).match(/^([^.]*)(\.{2,3})([^.]*)$/);
  if (!match) throw new UsageError(`--range must look like <from>..<to> or <base>...<head>, got "${spec}"`);
  const [, rawFrom, dots, rawTo] = match;
  const to = rawTo || 'HEAD';
  if (!isCommit(root, to)) throw new Error(`--range: ${to} is not a commit in this clone`);
  const toSha = git(root, ['rev-parse', `${to}^{commit}`]).trim();

  const lastCommit = (note) => {
    const parent = isCommit(root, `${toSha}~1`) ? git(root, ['rev-parse', `${toSha}~1`]).trim() : null;
    return { from: parent ?? emptyTree(root), to: toSha, commits: parent ? `${parent}..${toSha}` : toSha, note };
  };

  if (!rawFrom || ZERO_SHA.test(rawFrom)) return lastCommit('no previous commit given (new branch); checking the last commit');
  if (!isCommit(root, rawFrom)) return lastCommit(`${rawFrom} is not in this clone (force-push or shallow fetch); checking the last commit`);
  const fromSha = git(root, ['rev-parse', `${rawFrom}^{commit}`]).trim();
  const base = git(root, ['merge-base', fromSha, toSha], { allowFailure: true })?.trim() || null;
  if (dots === '...' || base !== fromSha) {
    if (!base) return lastCommit(`${rawFrom} and ${to} share no history; checking the last commit`);
    const note = dots === '..' ? `${rawFrom} is not an ancestor of ${to} (force-push); checking from their merge base` : null;
    return { from: base, to: toSha, commits: `${base}..${toSha}`, note };
  }
  return { from: fromSha, to: toSha, commits: `${fromSha}..${toSha}`, note: null };
}

// Non-merge commits in a range with their messages and changed paths.
function commitsIn(root, commits) {
  const out = git(root, ['log', '--no-merges', '--no-renames', '--format=%x1e%H%x00%B%x00', '--name-only', ...commits.split(' ')]);
  return out.split('\x1e').filter(Boolean).map((chunk) => {
    const [sha, message, rest = ''] = chunk.split('\0');
    return { sha, message, files: lines(rest) };
  });
}

// ---------------------------------------------------------------------------
// Collecting a change

function collectWorktree(root) {
  const base = isCommit(root, 'HEAD') ? 'HEAD' : emptyTree(root);
  const { touched, formattingOnly } = diffFiles(root, [base]);
  const untracked = lines(git(root, ['ls-files', '--others', '--exclude-standard']));
  return { touched: [...new Set([...touched, ...untracked])], formattingOnly, trailerExempt: new Set(), notes: [] };
}

async function collectStaged(root, messageFile) {
  if (isCommit(root, 'MERGE_HEAD')) {
    return { skip: 'merge commit: the merged changes were checked where they were made' };
  }
  const { touched, formattingOnly } = diffFiles(root, ['--cached']);
  const notes = [];
  let trailerExempt = new Set();
  if (messageFile) {
    const trailer = parseDocsImpactTrailer(await readFile(resolve(root, messageFile), 'utf8'));
    if (trailer.malformed) notes.push('ignoring a Docs-Impact trailer without a reason; write `Docs-Impact: none — <reason>`');
    if (trailer.exempt) trailerExempt = new Set(touched);
  }
  return { touched, formattingOnly, trailerExempt, notes };
}

function collectRange(root, spec) {
  const range = resolveRange(root, spec);
  const { touched, formattingOnly } = diffFiles(root, [range.from, range.to]);
  const notes = range.note ? [range.note] : [];

  // A path is exempt when every commit in the range that changed it carries
  // the trailer, so one exempt commit cannot cover another's change.
  const byPath = new Map();
  for (const commit of commitsIn(root, range.commits)) {
    const trailer = parseDocsImpactTrailer(commit.message);
    if (trailer.malformed) notes.push(`${commit.sha.slice(0, 12)}: Docs-Impact trailer has no reason; write \`Docs-Impact: none — <reason>\``);
    for (const file of commit.files) {
      byPath.set(file, (byPath.get(file) ?? true) && trailer.exempt);
    }
  }
  const trailerExempt = new Set([...byPath].filter(([, exempt]) => exempt).map(([path]) => path));
  return { touched, formattingOnly, trailerExempt, notes, range };
}

// ---------------------------------------------------------------------------
// Reporting

// Tracked and untracked files that exist on disk (a tracked file deleted in
// the working tree is left out).
function listFiles(root) {
  return lines(git(root, ['ls-files', '--cached', '--others', '--exclude-standard']))
    .filter((file) => existsSync(join(root, file)));
}

// Expands an area's doc globs to existing pages, the ones that mention a
// changed file first.
function candidatePages(root, allFiles, area) {
  const pages = allFiles
    .filter((file) => matchesAny(file, area.docs))
    .map((path) => ({ path, text: readFileSync(join(root, path), 'utf8') }));
  return rankPages(pages, area.files);
}

function formatImpact(root, result, notes) {
  const out = [...notes.map((note) => `docs-impact: note: ${note}`)];
  if (result.ok) {
    const covered = result.areas.length;
    out.push(covered === 0
      ? 'docs-impact: ok (no mapped area changed)'
      : `docs-impact: ok (${covered} changed area(s) have their docs and a changelog entry)`);
    return out.join('\n');
  }

  const allFiles = listFiles(root);
  out.push('docs-impact: this change needs its human docs updated in the same change.', '');
  for (const area of result.areas.filter((item) => !item.satisfied)) {
    const shown = area.files.slice(0, 3).join(', ') + (area.files.length > 3 ? `, and ${area.files.length - 3} more` : '');
    out.push(`  ${area.title}: ${shown}`, '    update at least one of:');
    const pages = candidatePages(root, allFiles, area);
    for (const page of pages.slice(0, MAX_LISTED_PAGES)) {
      out.push(`      ${page.path}${page.mentions.length > 0 ? `  (mentions ${page.mentions.slice(0, 2).join(', ')})` : ''}`);
    }
    if (pages.length > MAX_LISTED_PAGES) out.push(`      ... or another page matching ${area.docs.join(', ')}`);
  }
  if (result.changelog.required && !result.changelog.touched) {
    out.push(`  Changelog: add an entry to ${result.changelog.path}`);
  }
  out.push(
    '',
    'If nothing a reader of the docs would notice changed, add this trailer to the commit message:',
    '  Docs-Impact: none — <reason>',
    'See website/docs/contributing/writing-docs.md.',
  );
  return out.join('\n');
}

// ---------------------------------------------------------------------------
// Stale references

function makeScriptSource(root) {
  const cache = new Map();
  const collect = (file, seen) => {
    if (seen.has(file) || !existsSync(file)) return '';
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    const imports = [...text.matchAll(/(?:from\s+|import\s*\(\s*)'(\.{1,2}\/[^']+)'/g)].map((match) => resolve(dirname(file), match[1]));
    return [text, ...imports.map((next) => collect(next, seen))].join('\n');
  };
  return (script) => {
    if (!cache.has(script)) {
      const file = join(root, script);
      cache.set(script, existsSync(file) ? collect(file, new Set()) : null);
    }
    return cache.get(script);
  };
}

function memoryCli(root, config, scriptSource) {
  const cli = config.memoryCli;
  if (!cli || !existsSync(join(root, cli))) return null;
  const engineUsage = execFileSync(process.execPath, [join(root, cli), '--help', '--all'], { cwd: root, encoding: 'utf8' });
  // AW's own commands (`aw-memory swarm`, `aw-memory board`) are routed before the engine, so its help does not list them.
  const usage = `${engineUsage}\n${awOnlyUsage(root, cli)}`;
  return { commands: parseMemoryUsage(usage), text: `${usage}\n${scriptSource(cli)}` };
}

// Usage lines of commands scripts/aw-memory.mjs handles itself. A checkout without them (or one whose
// command fails) contributes nothing, so older layouts keep working.
const AW_ONLY_COMMANDS = ['swarm', 'board'];

function awOnlyUsage(root, cli) {
  return AW_ONLY_COMMANDS.map((command) => {
    try {
      return execFileSync(process.execPath, [join(root, cli), command, '--help'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (error) {
      if (error.status === undefined && error.code !== 'ENOENT') throw error;
      return '';
    }
  }).join('\n');
}

// Every problem with the map itself: globs that match nothing.
function checkMap(map, allFiles, exists) {
  const problems = [];
  if (!exists(map.changelog)) problems.push(`docs-impact map: changelog ${map.changelog} does not exist`);
  for (const area of map.areas) {
    for (const glob of area.docs) {
      if (!allFiles.some((file) => globToRegExp(glob).test(file))) problems.push(`docs-impact map: ${area.id} docs "${glob}" matches no file`);
    }
    for (const glob of area.paths) {
      if (!allFiles.some((file) => globToRegExp(glob).test(file))) problems.push(`docs-impact map: ${area.id} path "${glob}" matches no file`);
    }
  }
  return problems;
}

function checkReferences(root, map) {
  const config = map.references ?? {};
  const allFiles = listFiles(root);
  const exists = (path) => existsSync(join(root, path));
  const pages = allFiles
    .filter((file) => matchesAny(file, config.pages ?? []) && !matchesAny(file, config.skipPages ?? []));
  const texts = new Map(pages.map((page) => [page, readFileSync(join(root, page), 'utf8')]));

  // Gitignored paths are generated outputs: one check-ignore call for all.
  const candidates = new Set();
  for (const text of texts.values()) {
    for (const { code } of extractCode(text)) {
      for (const path of findPathReferences(code, config.pathPrefixes ?? [])) candidates.add(path.replace(/\/$/, ''));
    }
  }
  // Ask for both forms: a `dir/` pattern matches a missing path only when it
  // ends with a slash.
  const ignored = new Set(lines(gitIgnored(root, [...candidates].flatMap((path) => [path, `${path}/`])))
    .map((path) => path.replace(/\/$/, '')));

  const scriptSource = makeScriptSource(root);
  const memory = memoryCli(root, config, scriptSource);
  const problems = checkMap(map, allFiles, exists);
  for (const [page, text] of texts) {
    problems.push(...checkPageReferences(page, text, {
      exists,
      ignored: (path) => ignored.has(path),
      scriptSource,
      memory,
      checkPaths: !matchesAny(page, config.skipPathChecks ?? []),
      prefixes: config.pathPrefixes ?? [],
      ignorePaths: config.ignorePaths ?? [],
    }));
  }

  if (config.scriptsPage && exists(config.scriptsPage)) {
    const scripts = allFiles.filter((file) => /^scripts\/[^/]+\.(mjs|sh|ps1)$/.test(file)).map((file) => file.slice('scripts/'.length));
    const allScriptNames = new Set(allFiles.filter((file) => file.startsWith('scripts/')).map((file) => file.split('/').at(-1)));
    problems.push(...checkScriptsPage(config.scriptsPage, readFileSync(join(root, config.scriptsPage), 'utf8'), { scripts, allScriptNames, exists }));
  }
  return problems;
}

// ---------------------------------------------------------------------------
// The Stop hook

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function stopHook(root, map, { antigravity = false } = {}) {
  const raw = await readStdin();
  const input = JSON.parse(raw || '{}');
  const isAntigravity = antigravity || (input && typeof input === 'object' && !Array.isArray(input) && !Object.hasOwn(input, 'session_id') && (Object.hasOwn(input, 'conversationId') || Object.hasOwn(input, 'continuationActive') || Object.hasOwn(input, 'terminationReason')));
  const quiet = () => {
    if (isAntigravity) process.stdout.write('{}\n');
  };

  if (input.stop_hook_active || input.continuationActive) {
    quiet();
    return;
  }
  if (isAntigravity && input.terminationReason && input.terminationReason !== 'NO_TOOL_CALL') {
    quiet();
    return;
  }

  const change = collectWorktree(root);
  const result = evaluateDocsImpact({ ...change, map });
  if (result.ok) {
    quiet();
    return;
  }

  // Ask once per session; the state lives in the git directory, untracked.
  const statePath = resolve(root, git(root, ['rev-parse', '--git-path', STOP_STATE_FILE]).trim());
  const session = String(input.session_id || input.conversationId || input.transcript_path || input.transcriptPath || 'unknown');
  let state = { sessions: {} };
  try {
    state = JSON.parse(await readFile(statePath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') process.stderr.write(`docs-impact: resetting unreadable ${statePath}: ${error.message}\n`);
  }
  if (state.sessions?.[session]) {
    quiet();
    return;
  }
  const sessions = Object.entries({ ...(state.sessions ?? {}), [session]: new Date().toISOString() }).slice(-STOP_STATE_LIMIT);
  await mkdir(dirname(statePath), { recursive: true });
  await writeFile(statePath, `${JSON.stringify({ sessions: Object.fromEntries(sessions) }, null, 2)}\n`, 'utf8');

  const reason = [
    'Before finishing: this session changed files that the human docs describe, and the docs were not updated.',
    'Update the pages below so they match the change, written for humans (clear, concise, task-oriented), and add an entry to the changelog. If nothing a reader would notice changed, say so and finish; the commit then needs a `Docs-Impact: none — <reason>` trailer.',
    '',
    formatImpact(root, result, []),
  ].join('\n');
  process.stdout.write(`${JSON.stringify({ decision: isAntigravity ? 'continue' : 'block', reason })}\n`);
}

// ---------------------------------------------------------------------------
// Main

// The help text is the comment block at the top of this file.
function helpText() {
  const header = [];
  for (const line of readFileSync(new URL(import.meta.url), 'utf8').split('\n')) {
    if (!line.startsWith('//')) break;
    header.push(line.replace(/^\/\/ ?/, ''));
  }
  return header.join('\n');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.mode === 'help') {
    process.stdout.write(`${helpText()}\n`);
    return 0;
  }
  const mapPath = options.map ? resolve(options.root, options.map) : join(options.root, DEFAULT_MAP_PATH);
  const map = await loadDocsImpactMap(isAbsolute(mapPath) ? mapPath : resolve(mapPath));

  if (options.mode === 'hook') {
    await stopHook(options.root, map, { antigravity: options.antigravity });
    return 0;
  }

  if (options.mode === 'references') {
    const problems = checkReferences(options.root, map);
    if (problems.length === 0) {
      process.stdout.write('docs-impact: references ok (no stale script, option, command, or path in the docs)\n');
      return 0;
    }
    process.stderr.write([
      'docs-impact: the docs name things that do not exist:',
      ...problems.map((problem) => `  ${problem}`),
      'Fix the page, or the docs impact map for a map problem.',
      '',
    ].join('\n'));
    return 1;
  }

  const change = options.mode === 'staged'
    ? await collectStaged(options.root, options.messageFile)
    : options.mode === 'range' ? collectRange(options.root, options.range) : collectWorktree(options.root);
  if (change.skip) {
    process.stdout.write(`docs-impact: skipped (${change.skip})\n`);
    return 0;
  }
  const result = evaluateDocsImpact({ ...change, map });
  const report = formatImpact(options.root, result, change.notes);
  (result.ok ? process.stdout : process.stderr).write(`${report}\n`);
  return result.ok ? 0 : 1;
}

const hookMode = process.argv.includes('--hook');
const antigravityHook = process.argv.includes('--antigravity');
try {
  process.exitCode = await main();
} catch (error) {
  if (hookMode) {
    // A harness hook must never break the session: fail open.
    if (antigravityHook) process.stdout.write('{}\n');
    process.stderr.write(`docs-impact: hook skipped: ${error.message}\n`);
    process.exitCode = 0;
  } else {
    process.stderr.write(`docs-impact: ${error.message}\n`);
    process.exitCode = 2;
  }
}
