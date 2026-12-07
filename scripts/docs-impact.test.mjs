import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromRepoRoot } from './lib/paths.mjs';
import {
  evaluateDocsImpact,
  findMemoryCalls,
  globToRegExp,
  parseDocsImpactTrailer,
  validateDocsImpactMap,
} from './lib/docs-impact.mjs';

const cli = fromRepoRoot('scripts', 'docs-impact.mjs');
const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Docs Test',
  GIT_AUTHOR_EMAIL: 'docs-test@example.invalid',
  GIT_COMMITTER_NAME: 'Docs Test',
  GIT_COMMITTER_EMAIL: 'docs-test@example.invalid',
  GIT_CONFIG_NOSYSTEM: '1',
};

const MAP = {
  version: 1,
  changelog: 'docs/changelog.md',
  exempt: ['scripts/*.test.mjs', 'scripts/fixtures/**'],
  areas: [
    { id: 'tool', title: 'The tool', paths: ['scripts/tool.mjs'], docs: ['docs/tool.md', 'docs/scripts.md'] },
    { id: 'rules', title: 'Rules', paths: ['rules.json'], docs: [] },
    { id: 'scripts', title: 'Other scripts', paths: ['scripts/*.mjs'], docs: ['docs/scripts.md'] },
  ],
  references: {
    pages: ['docs/**/*.md'],
    skipPages: ['docs/changelog.md'],
    pathPrefixes: ['scripts/'],
    scriptsPage: 'docs/scripts.md',
    memoryCli: 'scripts/aw-memory.mjs',
  },
};

const FAKE_MEMORY_CLI = `process.stdout.write(['Usage:', '  aw-memory boot [--root <dir>] [--json]', '  aw-memory hooks install|uninstall [--dry-run]', ''].join('\\n'));\n`;

function write(root, path, contents) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), contents);
}

function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, env: gitEnv, encoding: 'utf8' }).trim();
}

function commitAll(root, message) {
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '--no-verify', '-m', message);
  return git(root, 'rev-parse', 'HEAD');
}

// A small repository with one mapped script, its docs, and a changelog.
function makeRepo(t) {
  const root = mkdtempSync(join(tmpdir(), 'docs-impact-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '-q', '-b', 'main');
  write(root, '.aw_registry/quality/docs-impact-map.json', `${JSON.stringify(MAP, null, 2)}\n`);
  write(root, 'scripts/tool.mjs', "if (process.argv.includes('--check')) process.exit(0);\n");
  write(root, 'scripts/aw-memory.mjs', FAKE_MEMORY_CLI);
  write(root, 'scripts/tool.test.mjs', '// test\n');
  write(root, 'rules.json', '{}\n');
  write(root, 'docs/tool.md', '# Tool\n\nRun `node scripts/tool.mjs --check`.\n');
  write(root, 'docs/scripts.md', '# Scripts\n\n`tool.mjs`, `aw-memory.mjs`, and `tool` tests.\n');
  write(root, 'docs/changelog.md', '# Changelog\n');
  commitAll(root, 'initial');
  return root;
}

function run(root, args, { input } = {}) {
  const result = spawnSync(process.execPath, [cli, '--root', root, ...args], { cwd: root, env: gitEnv, encoding: 'utf8', input });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, output: `${result.stdout}${result.stderr}` };
}

// ---------------------------------------------------------------------------
// Pure helpers

test('globs match whole paths with *, **, and ?', () => {
  assert.equal(globToRegExp('scripts/*.mjs').test('scripts/a.mjs'), true);
  assert.equal(globToRegExp('scripts/*.mjs').test('scripts/lib/a.mjs'), false);
  assert.equal(globToRegExp('scripts/lib/**').test('scripts/lib/memory/a.mjs'), true);
  assert.equal(globToRegExp('scripts/**/*.test.mjs').test('scripts/a.test.mjs'), true);
  assert.equal(globToRegExp('docs/?.md').test('docs/a.md'), true);
  assert.equal(globToRegExp('a.b').test('axb'), false);
});

test('the trailer needs "none" and a reason', () => {
  assert.deepEqual(parseDocsImpactTrailer('fix: x\n\nDocs-Impact: none — internal refactor\n'), { exempt: true, malformed: false, reason: 'internal refactor' });
  assert.equal(parseDocsImpactTrailer('x\n\nDocs-Impact: none - typo in a comment').exempt, true);
  assert.equal(parseDocsImpactTrailer('x\n\nDocs-Impact: none').malformed, true);
  assert.equal(parseDocsImpactTrailer('x\n\nDocs-Impact: skip it').malformed, true);
  assert.equal(parseDocsImpactTrailer('x\n# Docs-Impact: none — commented out').exempt, false);
  assert.equal(parseDocsImpactTrailer('plain message').exempt, false);
});

test('map validation names the broken key', () => {
  assert.throws(() => validateDocsImpactMap({ ...MAP, version: 2 }), /version must be 1/);
  assert.throws(() => validateDocsImpactMap({ ...MAP, areas: [{ id: 'x', title: 'X', paths: [], docs: [] }] }), /x\.paths/);
  assert.throws(() => validateDocsImpactMap({ ...MAP, areas: [...MAP.areas, MAP.areas[0]] }), /unique/);
});

test('first matching area wins, and an area with no docs needs only the changelog', () => {
  const map = validateDocsImpactMap(structuredClone(MAP));
  const tool = evaluateDocsImpact({ touched: ['scripts/tool.mjs', 'docs/scripts.md', 'docs/changelog.md'], map });
  assert.equal(tool.ok, true);
  assert.deepEqual(tool.areas.map((area) => area.id), ['tool']);
  const rules = evaluateDocsImpact({ touched: ['rules.json'], map });
  assert.equal(rules.ok, false);
  assert.equal(rules.areas[0].satisfied, true);
  assert.equal(evaluateDocsImpact({ touched: ['rules.json', 'docs/changelog.md'], map }).ok, true);
});

test('only commands at the start of code count as aw-memory calls', () => {
  assert.deepEqual(findMemoryCalls('aw-memory hooks install --dry-run').map((call) => [call.command, call.sub, call.flags]), [['hooks', 'install', ['--dry-run']]]);
  assert.equal(findMemoryCalls('$ node scripts/aw-memory.mjs boot --json')[0].command, 'boot');
  assert.equal(findMemoryCalls('cd x && .aw/bin/aw-memory boot')[0].command, 'boot');
  assert.deepEqual(findMemoryCalls('runs aw-memory for this project'), []);
});

// ---------------------------------------------------------------------------
// Staged and working-tree changes

test('a mapped change without docs fails and names the pages and the changelog', (t) => {
  const root = makeRepo(t);
  write(root, 'scripts/tool.mjs', "if (process.argv.includes('--check')) process.exit(1);\n");
  git(root, 'add', '-A');
  const result = run(root, ['--staged']);
  assert.equal(result.status, 1, result.output);
  assert.match(result.stderr, /The tool: scripts\/tool\.mjs/);
  assert.match(result.stderr, /docs\/tool\.md {2}\(mentions tool\.mjs/);
  assert.match(result.stderr, /docs\/scripts\.md/);
  assert.match(result.stderr, /Changelog: add an entry to docs\/changelog\.md/);
  assert.match(result.stderr, /Docs-Impact: none — <reason>/);
});

test('the same change with a doc page and a changelog entry passes', (t) => {
  const root = makeRepo(t);
  write(root, 'scripts/tool.mjs', "if (process.argv.includes('--check')) process.exit(1);\n");
  write(root, 'docs/tool.md', '# Tool\n\nRun `node scripts/tool.mjs --check`; it now fails on drift.\n');
  git(root, 'add', '-A');
  assert.equal(run(root, ['--staged']).status, 1, 'the changelog is still missing');
  write(root, 'docs/changelog.md', '# Changelog\n\n- The tool fails on drift.\n');
  git(root, 'add', '-A');
  const result = run(root, ['--staged']);
  assert.equal(result.status, 0, result.output);
  assert.match(result.stdout, /docs-impact: ok/);
});

test('a Docs-Impact: none trailer in the commit message exempts the staged change', (t) => {
  const root = makeRepo(t);
  write(root, 'scripts/tool.mjs', "// renamed a local variable\nif (process.argv.includes('--check')) process.exit(0);\n");
  git(root, 'add', '-A');
  write(root, '.git/COMMIT_EDITMSG', 'refactor: tidy the tool\n\nDocs-Impact: none — internal refactor, no behaviour change\n# Please enter the commit message\n');
  assert.equal(run(root, ['--staged', '--message-file', '.git/COMMIT_EDITMSG']).status, 0);

  write(root, '.git/COMMIT_EDITMSG', 'refactor: tidy the tool\n\nDocs-Impact: none\n');
  const malformed = run(root, ['--staged', '--message-file', '.git/COMMIT_EDITMSG']);
  assert.equal(malformed.status, 1);
  assert.match(malformed.output, /trailer without a reason/);
});

test('tests, fixtures, whitespace-only edits, and unmapped files need no docs', (t) => {
  const root = makeRepo(t);
  write(root, 'scripts/tool.test.mjs', '// test\nassert(true);\n');
  write(root, 'scripts/fixtures/sample.json', '{"a":1}\n');
  write(root, 'scripts/tool.mjs', "if (process.argv.includes('--check'))   process.exit(0);\n\n");
  write(root, 'notes.txt', 'unmapped\n');
  git(root, 'add', '-A');
  const result = run(root, ['--staged']);
  assert.equal(result.status, 0, result.output);
});

test('the working-tree mode sees untracked files', (t) => {
  const root = makeRepo(t);
  write(root, 'scripts/new-tool.mjs', 'export {};\n');
  const result = run(root, []);
  assert.equal(result.status, 1, result.output);
  assert.match(result.stderr, /Other scripts: scripts\/new-tool\.mjs/);
});

// ---------------------------------------------------------------------------
// Ranges (CI)

test('a pull request range passes when a later commit adds the docs', (t) => {
  const root = makeRepo(t);
  const base = git(root, 'rev-parse', 'HEAD');
  git(root, 'switch', '-q', '-c', 'feature');
  write(root, 'scripts/tool.mjs', "process.exit(2);\n");
  commitAll(root, 'feat: change the tool');
  assert.equal(run(root, ['--range', `${base}...HEAD`]).status, 1);
  write(root, 'docs/tool.md', '# Tool\n\nExits 2.\n');
  write(root, 'docs/changelog.md', '# Changelog\n\n- Tool exits 2.\n');
  commitAll(root, 'docs: describe the tool change');
  const result = run(root, ['--range', `${base}...HEAD`]);
  assert.equal(result.status, 0, result.output);
});

test('in a range, a trailer exempts only the files of the commits that carry it', (t) => {
  const root = makeRepo(t);
  const base = git(root, 'rev-parse', 'HEAD');
  write(root, 'scripts/tool.mjs', '// tidy\n');
  commitAll(root, 'refactor: tidy\n\nDocs-Impact: none — internal refactor');
  assert.equal(run(root, ['--range', `${base}..HEAD`]).status, 0);
  write(root, 'scripts/other.mjs', 'export {};\n');
  commitAll(root, 'feat: add another script');
  const result = run(root, ['--range', `${base}..HEAD`]);
  assert.equal(result.status, 1, result.output);
  assert.match(result.stderr, /Other scripts: scripts\/other\.mjs/);
  assert.doesNotMatch(result.stderr, /The tool:/);
});

test('a zero or unknown "before" SHA checks the last commit; a force-push checks from the merge base', (t) => {
  const root = makeRepo(t);
  write(root, 'scripts/tool.mjs', 'process.exit(3);\n');
  commitAll(root, 'feat: tool exits 3');
  write(root, 'docs/scratch.md', 'unmapped\n');
  const head = commitAll(root, 'docs: scratch');

  const zero = run(root, ['--range', `${'0'.repeat(40)}..${head}`]);
  assert.equal(zero.status, 0, zero.output);
  assert.match(zero.output, /no previous commit given/);

  const unknown = run(root, ['--range', `${'a'.repeat(40)}..${head}`]);
  assert.equal(unknown.status, 0, unknown.output);
  assert.match(unknown.output, /not in this clone/);

  // A rewritten history: "before" is a commit the new head does not contain.
  const fork = git(root, 'rev-parse', 'HEAD~2');
  git(root, 'switch', '-q', '-c', 'rewritten', fork);
  write(root, 'rules.json', '{"a":1}\n');
  const before = commitAll(root, 'feat: a rule');
  const forced = run(root, ['--range', `${before}..${head}`]);
  assert.equal(forced.status, 1, forced.output);
  assert.match(forced.output, /force-push/);
  assert.match(forced.stderr, /The tool: scripts\/tool\.mjs/);

  // The very first commit of a repository has no parent to diff against.
  const first = git(root, 'rev-list', '--max-parents=0', 'HEAD');
  const initial = run(root, ['--range', `${'0'.repeat(40)}..${first}`]);
  assert.equal(initial.status, 0, initial.output);
  assert.match(initial.stdout, /ok \(3 changed area\(s\)/, 'the initial commit is checked against the empty tree');
});

test('a malformed range is a usage error (exit 2)', (t) => {
  const root = makeRepo(t);
  const result = run(root, ['--range', 'HEAD']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--range must look like/);
});

// ---------------------------------------------------------------------------
// Stale references

test('references pass on a consistent repository', (t) => {
  const root = makeRepo(t);
  const result = run(root, ['--references']);
  assert.equal(result.status, 0, result.output);
});

test('a new script missing from the scripts page fails', (t) => {
  const root = makeRepo(t);
  write(root, 'scripts/new-tool.sh', 'echo hi\n');
  const result = run(root, ['--references']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /docs\/scripts\.md: scripts\/new-tool\.sh is not documented/);
});

test('stale scripts, options, paths, and aw-memory commands in docs fail', (t) => {
  const root = makeRepo(t);
  write(root, 'docs/guide.md', [
    '# Guide',
    '',
    'Edit `scripts/gone.mjs`, then run:',
    '',
    '```bash',
    'node scripts/tool.mjs --fix',
    'node scripts/removed.mjs',
    'aw-memory hooks reinstall',
    'aw-memory forget --all',
    'aw-memory boot --json',
    '```',
    '',
  ].join('\n'));
  write(root, 'docs/scripts.md', '# Scripts\n\n`tool.mjs`, `aw-memory.mjs`, `retired.mjs`, and `tool` tests.\n');
  const result = run(root, ['--references']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /docs\/guide\.md:3: `scripts\/gone\.mjs` does not exist/);
  assert.match(result.stderr, /docs\/guide\.md:6: `node scripts\/tool\.mjs --fix`: the script has no --fix option/);
  assert.match(result.stderr, /docs\/guide\.md:7: `node scripts\/removed\.mjs`: the script does not exist/);
  assert.match(result.stderr, /docs\/guide\.md:8: `aw-memory hooks reinstall`: expected one of install, uninstall/);
  assert.match(result.stderr, /docs\/guide\.md:9: `aw-memory forget` is not an aw-memory command/);
  assert.doesNotMatch(result.stderr, /guide\.md:10/);
  assert.match(result.stderr, /`retired\.mjs` names a script that does not exist/);
});

test('a map glob that matches no file is reported', (t) => {
  const root = makeRepo(t);
  const map = structuredClone(MAP);
  map.areas[0].docs.push('docs/renamed.md');
  write(root, '.aw_registry/quality/docs-impact-map.json', JSON.stringify(map));
  const result = run(root, ['--references']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /tool docs "docs\/renamed\.md" matches no file/);
});

test('an invalid map is an error (exit 2)', (t) => {
  const root = makeRepo(t);
  write(root, '.aw_registry/quality/docs-impact-map.json', '{"version": 1}');
  const result = run(root, ['--staged']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /docs-impact map: changelog/);
});

// ---------------------------------------------------------------------------
// The Stop hook

test('the Stop hook asks once per session, skips stop_hook_active, and fails open', (t) => {
  const root = makeRepo(t);
  write(root, 'scripts/tool.mjs', 'process.exit(4);\n');
  const stop = (input) => run(root, ['--hook', 'stop'], { input: JSON.stringify(input) });

  const active = stop({ session_id: 's1', stop_hook_active: true });
  assert.equal(active.status, 0);
  assert.equal(active.stdout, '');

  const first = stop({ session_id: 's1', stop_hook_active: false });
  assert.equal(first.status, 0, first.output);
  const decision = JSON.parse(first.stdout);
  assert.equal(decision.decision, 'block');
  assert.match(decision.reason, /docs\/tool\.md/);
  assert.match(decision.reason, /changelog/);

  assert.equal(stop({ session_id: 's1' }).stdout, '', 'asked once per session');
  assert.equal(JSON.parse(stop({ session_id: 's2' }).stdout).decision, 'block', 'a new session is asked');

  const broken = run(root, ['--hook', 'stop'], { input: 'not json' });
  assert.equal(broken.status, 0);
  assert.equal(broken.stdout, '');
  assert.match(broken.stderr, /hook skipped/);
});

test('the Stop hook stays quiet when the docs are already updated', (t) => {
  const root = makeRepo(t);
  write(root, 'scripts/tool.mjs', 'process.exit(4);\n');
  write(root, 'docs/tool.md', '# Tool\n\nExits 4.\n');
  write(root, 'docs/changelog.md', '# Changelog\n\n- Tool exits 4.\n');
  const result = run(root, ['--hook', 'stop'], { input: JSON.stringify({ session_id: 's1' }) });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
});

// ---------------------------------------------------------------------------
// This repository

test('the Antigravity Stop hook emits continue once on NO_TOOL_CALL, skips continuationActive, and emits {} otherwise', (t) => {
  const root = makeRepo(t);
  write(root, 'scripts/tool.mjs', 'process.exit(4);\n');
  const stop = (input) => run(root, ['--hook', 'stop', '--antigravity'], { input: JSON.stringify(input) });

  assert.deepEqual(JSON.parse(stop({ conversationId: 'c1', continuationActive: true, terminationReason: 'NO_TOOL_CALL' }).stdout), {});
  assert.deepEqual(JSON.parse(stop({ conversationId: 'c1', continuationActive: false, terminationReason: 'USER_CANCELED' }).stdout), {});

  const first = stop({ conversationId: 'c1', continuationActive: false, terminationReason: 'NO_TOOL_CALL' });
  assert.equal(first.status, 0, first.output);
  const decision = JSON.parse(first.stdout);
  assert.equal(decision.decision, 'continue');
  assert.match(decision.reason, /docs\/tool\.md/);

  assert.deepEqual(JSON.parse(stop({ conversationId: 'c1', continuationActive: false, terminationReason: 'NO_TOOL_CALL' }).stdout), {});

  const broken = run(root, ['--hook', 'stop', '--antigravity'], { input: 'not json' });
  assert.equal(broken.status, 0);
  assert.deepEqual(JSON.parse(broken.stdout), {});
});

test('the harness Stop hooks run the docs impact check and fail open', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const file of ['.claude/settings.json', '.codex/hooks.json']) {
    const settings = JSON.parse(await readFile(fromRepoRoot(...file.split('/')), 'utf8'));
    const commands = settings.hooks.Stop.flatMap((group) => group.hooks.map((hook) => hook.command));
    assert.ok(commands.some((command) => command.includes('/scripts/docs-impact.mjs') && command.includes('--hook stop') && command.endsWith('|| exit 0')), file);
  }
  const agy = JSON.parse(await readFile(fromRepoRoot('.agents', 'hooks.json'), 'utf8'));
  const agyCommands = agy['docs-impact'].Stop.map((hook) => hook.command);
  assert.ok(agyCommands.some((command) => command.includes('/scripts/docs-impact.mjs') && command.includes('--hook stop --antigravity')), '.agents/hooks.json');
});
