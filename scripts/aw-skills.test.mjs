import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { KNOWN_STACKS, loadRegisteredSkills, resolveSkillTier } from './lib/registry.mjs';
import { buildSkillOverrides } from './lib/skill-overrides.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const cli = join(repo, 'scripts', 'aw-skills.mjs');

function run(args, options = {}) {
  return spawnSync('node', [cli, ...args], { encoding: 'utf8', cwd: repo, ...options });
}

async function sandbox(t) {
  const dir = await mkdtemp(join(tmpdir(), 'aw-skills-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const backupsOf = async (dir) => (await readdir(dir)).filter((name) => name.includes('.aw-backup-'));

test('resolveSkillTier honours explicit fields and falls back to the domain map', () => {
  assert.deepEqual(resolveSkillTier({ domain: 'mobile-core-flutter' }), { tier: 'stack', stacks: ['flutter'] });
  assert.deepEqual(resolveSkillTier({ domain: 'mobile-core-quality' }), { tier: 'stack', stacks: ['qa'] });
  assert.deepEqual(resolveSkillTier({ domain: 'workspace' }), { tier: 'rare', stacks: [] });
  assert.deepEqual(resolveSkillTier({ domain: 'platform-core' }), { tier: 'rare', stacks: [] });
  assert.deepEqual(
    resolveSkillTier({ domain: 'workspace', tier: 'core' }),
    { tier: 'core', stacks: [] },
  );
  assert.deepEqual(
    resolveSkillTier({ domain: 'platform-data', tier: 'stack', stacks: ['x'] }),
    { tier: 'stack', stacks: ['x'] },
  );
  assert.ok(KNOWN_STACKS.includes('flutter') && KNOWN_STACKS.includes('review'));
});

test('generated overrides: core on, deprecated off, the rest name-only, exactly 10 core', async () => {
  const skills = await loadRegisteredSkills();
  const overrides = buildSkillOverrides(skills);
  const onDisk = JSON.parse(await readFile(join(repo, '.agents', 'skill-overrides.json'), 'utf8'));
  assert.deepEqual(onDisk, overrides);
  assert.equal(Object.keys(overrides).length, skills.length);
  assert.deepEqual(Object.keys(overrides), Object.keys(overrides).sort());
  assert.equal(Object.values(overrides).filter((value) => value === 'on').length, 10);
  assert.equal(overrides['aw-workspace-code-review'], 'on');
  assert.equal(overrides['aw-flutter-design-system-ui'], 'name-only');

  const synthetic = buildSkillOverrides([
    { slug: 'aw-x-a', status: 'stable', domain: 'workspace', tier: 'core' },
    { slug: 'aw-x-b', status: 'deprecated', domain: 'workspace' },
    { slug: 'aw-x-c', status: 'stable', domain: 'platform-data' },
  ]);
  assert.deepEqual(synthetic, { 'aw-x-a': 'on', 'aw-x-b': 'off', 'aw-x-c': 'name-only' });
});

test('apply merges, backs up once, is idempotent, and drops stale aw keys', async (t) => {
  const dir = await sandbox(t);
  const settings = join(dir, 'settings.json');
  await writeFile(settings, JSON.stringify({
    theme: 'dark',
    skillOverrides: { mine: 'off', 'aw-stale-skill': 'on' },
  }));

  const first = run(['apply', '--user', '--settings', settings]);
  assert.equal(first.status, 0, first.stderr);
  const merged = JSON.parse(await readFile(settings, 'utf8'));
  assert.equal(merged.theme, 'dark');
  assert.equal(merged.skillOverrides.mine, 'off');
  assert.equal('aw-stale-skill' in merged.skillOverrides, false);
  assert.equal(merged.skillOverrides['aw-workspace-code-review'], 'on');
  assert.equal((await backupsOf(dir)).length, 1);

  const afterFirst = await readFile(settings, 'utf8');
  const second = run(['apply', '--user', '--settings', settings]);
  assert.equal(second.status, 0, second.stderr);
  assert.equal((await backupsOf(dir)).length, 1);
  // The installer re-runs apply on every update, so a second run must change nothing.
  assert.equal(await readFile(settings, 'utf8'), afterFirst);
});

test('apply --dry-run writes nothing and creates a missing file otherwise', async (t) => {
  const dir = await sandbox(t);
  const settings = join(dir, 'new', 'settings.json');
  assert.equal(run(['apply', '--user', '--dry-run', '--settings', settings]).status, 0);
  assert.deepEqual(await readdir(dir), []);
  assert.equal(run(['apply', '--user', '--settings', settings]).status, 0);
  const created = JSON.parse(await readFile(settings, 'utf8'));
  assert.ok(Object.keys(created.skillOverrides).length > 100);
});

test('apply --remove deletes only aw keys and an emptied skillOverrides', async (t) => {
  const dir = await sandbox(t);
  const settings = join(dir, 'settings.json');
  await writeFile(settings, JSON.stringify({ a: 1, skillOverrides: { 'aw-x': 'on', mine: 'off' } }));
  assert.equal(run(['apply', '--user', '--remove', '--settings', settings]).status, 0);
  assert.deepEqual(JSON.parse(await readFile(settings, 'utf8')), { a: 1, skillOverrides: { mine: 'off' } });

  await writeFile(settings, JSON.stringify({ a: 1, skillOverrides: { 'aw-x': 'on' } }));
  assert.equal(run(['apply', '--user', '--remove', '--settings', settings]).status, 0);
  assert.deepEqual(JSON.parse(await readFile(settings, 'utf8')), { a: 1 });
});

test('apply --target antigravity writes skills.json entry, preserves user config, backs up once, and is byte-stable', async (t) => {
  const dir = await sandbox(t);
  const skillsJson = join(dir, 'skills.json');
  const expectedSkillsDir = join(repo, '.agents', 'skills');
  const onDiskOverrides = JSON.parse(await readFile(join(repo, '.agents', 'skill-overrides.json'), 'utf8'));
  const expectedDeprecated = Object.entries(onDiskOverrides)
    .filter(([, value]) => value === 'off')
    .map(([slug]) => slug)
    .sort();

  await writeFile(skillsJson, JSON.stringify({
    inherits: [{ path: '/shared/skills.json' }],
    entries: [
      { path: '~/personal-skills' },
      { path: expectedSkillsDir, exclude: ['stale-slug'] },
    ],
  }));

  const dry = run(['apply', '--user', '--target', 'antigravity', '--dry-run', '--settings', skillsJson]);
  assert.equal(dry.status, 0, dry.stderr);
  assert.deepEqual(await backupsOf(dir), []);

  const first = run(['apply', '--user', '--target', 'antigravity', '--settings', skillsJson]);
  assert.equal(first.status, 0, first.stderr);
  assert.equal((await backupsOf(dir)).length, 1);

  const merged = JSON.parse(await readFile(skillsJson, 'utf8'));
  assert.deepEqual(merged.inherits, [{ path: '/shared/skills.json' }]);
  assert.equal(merged.entries.length, 2);
  assert.deepEqual(merged.entries[0], { path: '~/personal-skills' });
  const expectedEntry = expectedDeprecated.length > 0
    ? { path: expectedSkillsDir, exclude: expectedDeprecated }
    : { path: expectedSkillsDir };
  assert.deepEqual(merged.entries[1], expectedEntry);

  const afterFirst = await readFile(skillsJson, 'utf8');
  const second = run(['apply', '--user', '--target', 'antigravity', '--settings', skillsJson]);
  assert.equal(second.status, 0, second.stderr);
  assert.equal((await backupsOf(dir)).length, 1);
  assert.equal(await readFile(skillsJson, 'utf8'), afterFirst);
});

test('apply --target antigravity defaults to GEMINI_CONFIG_DIR/skills.json and AW_HOME/.gemini/config/skills.json', async (t) => {
  const dir = await sandbox(t);
  const geminiDir = join(dir, 'custom-gemini');
  const viaGeminiEnv = run(['apply', '--user', '--target', 'antigravity'], {
    env: { ...process.env, GEMINI_CONFIG_DIR: geminiDir },
  });
  assert.equal(viaGeminiEnv.status, 0, viaGeminiEnv.stderr);
  const created = JSON.parse(await readFile(join(geminiDir, 'skills.json'), 'utf8'));
  assert.equal(created.entries.length, 1);
  assert.equal(created.entries[0].path, join(repo, '.agents', 'skills'));

  const fakeHome = join(dir, 'fake-home');
  const envWithoutGemini = { ...process.env, AW_HOME: fakeHome };
  delete envWithoutGemini.GEMINI_CONFIG_DIR;
  const viaAwHome = run(['apply', '--user', '--target', 'antigravity'], { env: envWithoutGemini });
  assert.equal(viaAwHome.status, 0, viaAwHome.stderr);
  const homeCreated = JSON.parse(await readFile(join(fakeHome, '.gemini', 'config', 'skills.json'), 'utf8'));
  assert.equal(homeCreated.entries[0].path, join(repo, '.agents', 'skills'));
});

test('apply --target antigravity includes exclude when deprecated skills exist and removes cleanly', async (t) => {
  const { planAntigravitySkills } = await import('./aw-skills.mjs');
  const skillsDir = join(repo, '.agents', 'skills');
  const withDeprecated = planAntigravitySkills(
    { inherits: [{ path: '/team/skills.json' }], entries: [{ path: '/other/skills' }] },
    skillsDir,
    { 'aw-core-a': 'on', 'aw-old-b': 'off', 'aw-rare-c': 'name-only' },
    false,
  );
  assert.deepEqual(withDeprecated, {
    inherits: [{ path: '/team/skills.json' }],
    entries: [
      { path: '/other/skills' },
      { path: skillsDir, exclude: ['aw-old-b'] },
    ],
  });

  const withoutDeprecated = planAntigravitySkills({}, skillsDir, { 'aw-core-a': 'on' }, false);
  assert.deepEqual(withoutDeprecated, { entries: [{ path: skillsDir }] });

  const dir = await sandbox(t);
  const sharedJson = join(dir, 'shared-skills.json');
  await writeFile(sharedJson, JSON.stringify({
    inherits: [{ path: '/team/skills.json' }],
    entries: [{ path: skillsDir }, { path: '/keep/skills' }],
  }));
  const removeShared = run(['apply', '--user', '--target', 'antigravity', '--remove', '--settings', sharedJson]);
  assert.equal(removeShared.status, 0, removeShared.stderr);
  assert.deepEqual(JSON.parse(await readFile(sharedJson, 'utf8')), {
    inherits: [{ path: '/team/skills.json' }],
    entries: [{ path: '/keep/skills' }],
  });

  const soloJson = join(dir, 'solo-skills.json');
  assert.equal(run(['apply', '--user', '--target', 'antigravity', '--settings', soloJson]).status, 0);
  const removeDry = run(['apply', '--user', '--target', 'antigravity', '--remove', '--dry-run', '--settings', soloJson]);
  assert.equal(removeDry.status, 0, removeDry.stderr);
  assert.equal((await readdir(dir)).includes('solo-skills.json'), true);

  const removeSolo = run(['apply', '--user', '--target', 'antigravity', '--remove', '--settings', soloJson]);
  assert.equal(removeSolo.status, 0, removeSolo.stderr);
  assert.equal((await readdir(dir)).includes('solo-skills.json'), false);

  const removeMissing = run(['apply', '--user', '--target', 'antigravity', '--remove', '--settings', soloJson]);
  assert.equal(removeMissing.status, 0, removeMissing.stderr);
  assert.match(removeMissing.stdout, /No change/);
});

test('apply rejects unknown --target and malformed entries in antigravity skills.json', async (t) => {
  const dir = await sandbox(t);
  const badTarget = run(['apply', '--user', '--target', 'bogus']);
  assert.notEqual(badTarget.status, 0);

  const badEntries = join(dir, 'skills.json');
  await writeFile(badEntries, JSON.stringify({ entries: {} }));
  const res = run(['apply', '--user', '--target', 'antigravity', '--settings', badEntries]);
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /entries/);
});

test('apply leaves invalid JSON untouched and fails', async (t) => {
  const dir = await sandbox(t);
  const settings = join(dir, 'settings.json');
  await writeFile(settings, '{ not json');
  const result = run(['apply', '--user', '--settings', settings]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /not valid JSON/);
  assert.equal(await readFile(settings, 'utf8'), '{ not json');
  assert.deepEqual(await backupsOf(dir), []);
});

test('use writes the project local file, rejects unknown stacks, and clears', async (t) => {
  const dir = await sandbox(t);
  const local = join(dir, '.claude', 'settings.local.json');
  await mkdir(join(dir, '.claude'));
  await writeFile(local, JSON.stringify({ keep: true, skillOverrides: { mine: 'off' } }));

  const ok = run(['use', 'flutter', '--project', dir]);
  assert.equal(ok.status, 0, ok.stderr);
  const written = JSON.parse(await readFile(local, 'utf8'));
  assert.equal(written.keep, true);
  assert.equal(written.skillOverrides.mine, 'off');
  assert.equal(written.skillOverrides['aw-flutter-design-system-ui'], 'on');
  assert.equal('aw-workspace-code-review' in written.skillOverrides, false);

  const bad = run(['use', 'nope', '--project', dir]);
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /Unknown stack.*flutter/s);

  const list = run(['use', '--list']);
  assert.match(list.stdout, /flutter\s+\d+/);

  assert.equal(run(['use', '--clear', '--project', dir]).status, 0);
  assert.deepEqual(JSON.parse(await readFile(local, 'utf8')), { keep: true, skillOverrides: { mine: 'off' } });
});

test('report shows effective listing smaller than the all-on baseline', async (t) => {
  const dir = await sandbox(t);
  const settings = join(dir, 'settings.json');
  await writeFile(settings, '{}');
  assert.equal(run(['apply', '--user', '--settings', settings]).status, 0);
  const out = JSON.parse(execFileSync('node', [cli, 'report', '--json', '--settings', settings, '--project', dir], { encoding: 'utf8' }));
  assert.ok(out.effective.chars < out.baseline.chars);
  assert.equal(out.effective.counts.on, 10);

  const text = run(['report', '--settings', settings, '--project', dir]);
  assert.match(text.stdout, /baseline/i);
  assert.match(text.stdout, /effective/i);
});

// ---- find ----

const docs = [
  { name: 'aw-a-rate-limiting', type: 'skill', description: 'Throttle requests per client', path: 'a', body: 'limit request rate token bucket' },
  { name: 'aw-b-logging', type: 'skill', description: 'Structured logs', path: 'b', body: 'log fields request id' },
  { name: 'rate-notes.md', type: 'reference', description: 'Notes on rates', path: 'c', body: 'rate limiting notes' },
];

test('searchSkills ranks the obvious match first and honours limit and type', async () => {
  const { buildSkillIndex, searchSkills } = await import('./lib/skill-find.mjs');
  const index = buildSkillIndex(docs);
  const hits = searchSkills(index, 'rate limiting requests');
  assert.equal(hits[0].name, 'aw-a-rate-limiting');
  assert.deepEqual(Object.keys(hits[0]).sort(), ['description', 'name', 'path', 'score', 'type']);
  assert.equal(searchSkills(index, 'rate limiting requests', { limit: 1 }).length, 1);
  assert.ok(searchSkills(index, 'rate limiting', { type: 'reference' }).every((hit) => hit.type === 'reference'));
  assert.deepEqual(searchSkills(index, 'zzzunknown'), []);
});

test('aw-skills find prints name, description and path; --json is machine readable', () => {
  const text = run(['find', 'add rate limiting to an api', '--limit', '2']);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^aw-services-rate-limiting — .+\n.+\.agents\/skills\/aw-services-rate-limiting\/SKILL\.md/m);
  const json = JSON.parse(run(['find', 'rate limiting', '--json', '--type', 'reference']).stdout);
  assert.ok(json.length > 0 && json.every((hit) => hit.type === 'reference' && hit.path.startsWith('.agents/references/')));
});

test('aw-skills find rejects an empty query', () => {
  const result = run(['find', '   ']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /non-empty query/);
});

test('sync-skills mirrors sibling files byte for byte and --check sees drift', async (t) => {
  const siblingPairs = [
    [
      join(repo, '.aw_registry', 'workspace', 'skills', 'skill-find', 'find.mjs'),
      join(repo, '.agents', 'skills', 'aw-workspace-skill-find', 'find.mjs'),
      'aw-workspace-skill-find/find.mjs',
    ],
    [
      join(repo, '.aw_registry', 'workspace', 'skills', 'subagent-orchestration', 'references', 'brief-template.md'),
      join(repo, '.agents', 'skills', 'aw-workspace-subagent-orchestration', 'references', 'brief-template.md'),
      'aw-workspace-subagent-orchestration/references/brief-template.md',
    ],
  ];
  for (const [canonical, mirrored] of siblingPairs) {
    assert.equal(Buffer.compare(await readFile(mirrored), await readFile(canonical)), 0);
  }
  const [, mirrored, label] = siblingPairs[0];
  const original = await readFile(mirrored, 'utf8');
  t.after(() => writeFile(mirrored, original));
  await writeFile(mirrored, `${original}\n// drift\n`);
  const check = spawnSync('node', [join(repo, 'scripts', 'sync-skills.mjs'), '--check'], { encoding: 'utf8' });
  assert.notEqual(check.status, 0);
  assert.match(check.stderr, new RegExp(`mismatch for ${label.replace('.', '\\.')}`));
});

test('routing eval: top-3 recall over the fixture prompts', async () => {
  const { cases } = JSON.parse(await readFile(join(repo, 'scripts', 'fixtures', 'skill-routing.json'), 'utf8'));
  assert.ok(cases.length >= 20);
  let hit = 0;
  const misses = [];
  for (const { prompt, expected } of cases) {
    const names = JSON.parse(run(['find', prompt, '--json']).stdout).map((result) => result.name);
    if (expected.some((name) => names.includes(name))) hit += 1;
    else misses.push(`${prompt} -> ${names.join(', ')}`);
  }
  const recall = hit / cases.length;
  console.log(`skill routing top-3 recall: ${hit}/${cases.length} = ${recall.toFixed(2)}`);
  assert.ok(recall >= 0.8, `recall ${recall.toFixed(2)} below 0.8; misses:\n${misses.join('\n')}`);
});
