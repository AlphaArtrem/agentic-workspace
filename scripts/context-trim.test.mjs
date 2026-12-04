// Context trims the installer ships through `aw-skills apply`: Anthropic bundled
// skills with long descriptions list name-only, only where the user set nothing,
// and the uninstaller removes only the values AW added.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { BUNDLED_NAME_ONLY, addedSettingsPath } from './lib/skill-overrides.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const cli = join(repo, 'scripts', 'aw-skills.mjs');
// AW_TEST_SCRATCH lets a reviewer keep sandboxes in a known folder; CI uses tmpdir.
const scratchRoot = process.env.AW_TEST_SCRATCH ?? tmpdir();

// Bundled skills whose listing text carries a guard or a trigger the model must
// see (cost limits, "never call it yourself", settings and approvals safety).
const GUARDED = ['code-review', 'ship-local', 'steward', 'update-config', 'claude-approvals'];

async function sandboxHome(t) {
  await mkdir(scratchRoot, { recursive: true });
  const home = await mkdtemp(join(scratchRoot, 'context-trim-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const settings = join(home, '.claude', 'settings.json');
  await mkdir(join(home, '.claude'), { recursive: true });
  return { home, settings };
}

function apply(settings, ...extra) {
  const result = spawnSync('node', [cli, 'apply', '--user', '--settings', settings, ...extra], {
    encoding: 'utf8',
    cwd: repo,
  });
  assert.equal(result.status, 0, result.stderr);
  return result;
}

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
const backups = async (dir) => (await readdir(dir)).filter((name) => name.includes('.aw-backup-'));

test('the vetted list names only long-description bundled skills and keeps guarded ones listed', () => {
  assert.ok(BUNDLED_NAME_ONLY.length > 0);
  for (const name of BUNDLED_NAME_ONLY) assert.ok(!name.startsWith('aw-'), `${name} is not an aw skill`);
  for (const name of GUARDED) assert.ok(!BUNDLED_NAME_ONLY.includes(name), `${name} keeps its description`);
});

test('apply lists vetted bundled skills name-only and a re-run changes nothing', async (t) => {
  const { home, settings } = await sandboxHome(t);
  await writeFile(settings, JSON.stringify({ theme: 'dark' }));
  apply(settings);

  const after = await readJson(settings);
  for (const name of BUNDLED_NAME_ONLY) assert.equal(after.skillOverrides[name], 'name-only', name);
  assert.equal(after.theme, 'dark');
  assert.equal('skillListingBudgetFraction' in after, false, 'the budget fraction is not shipped');

  const bytes = await readFile(settings, 'utf8');
  const tracked = await readFile(addedSettingsPath(settings), 'utf8');
  apply(settings);
  assert.equal(await readFile(settings, 'utf8'), bytes, 'second run leaves settings.json byte-identical');
  assert.equal(await readFile(addedSettingsPath(settings), 'utf8'), tracked);
  assert.equal((await backups(join(home, '.claude'))).length, 1);
});

test('apply never overwrites a value the user set and never re-adds one they removed', async (t) => {
  const { settings } = await sandboxHome(t);
  const [kept, removed] = BUNDLED_NAME_ONLY;
  await writeFile(settings, JSON.stringify({ skillOverrides: { [kept]: 'on' } }));
  apply(settings);
  assert.equal((await readJson(settings)).skillOverrides[kept], 'on');

  // The user deletes an entry AW added: the next install leaves it absent.
  const current = await readJson(settings);
  delete current.skillOverrides[removed];
  await writeFile(settings, JSON.stringify(current));
  apply(settings);
  assert.equal(removed in (await readJson(settings)).skillOverrides, false);
});

test('apply --remove drops only the bundled values AW added and still holds', async (t) => {
  const { settings } = await sandboxHome(t);
  const [userOwned, changed] = BUNDLED_NAME_ONLY;
  await writeFile(settings, JSON.stringify({ a: 1, skillOverrides: { mine: 'off', [userOwned]: 'off' } }));
  apply(settings);

  // A value AW added that the user later changed is now theirs.
  const current = await readJson(settings);
  current.skillOverrides[changed] = 'on';
  await writeFile(settings, JSON.stringify(current));

  apply(settings, '--remove');
  assert.deepEqual(await readJson(settings), {
    a: 1,
    skillOverrides: { mine: 'off', [userOwned]: 'off', [changed]: 'on' },
  });
  await assert.rejects(readFile(addedSettingsPath(settings)), { code: 'ENOENT' });
});

test('install then uninstall on a fresh home leaves no AW skill overrides behind', async (t) => {
  const { settings } = await sandboxHome(t);
  apply(settings);
  apply(settings, '--remove');
  assert.deepEqual(await readJson(settings), {});
});

test('apply --dry-run writes neither settings nor the tracking file', async (t) => {
  const { home, settings } = await sandboxHome(t);
  apply(settings, '--dry-run');
  assert.deepEqual(await readdir(join(home, '.claude')), []);
});

test('a corrupt record is moved aside: apply adds only unset names, remove deletes no bundled value', async (t) => {
  const { home, settings } = await sandboxHome(t);
  const [userOwned] = BUNDLED_NAME_ONLY;
  await writeFile(settings, JSON.stringify({ skillOverrides: { [userOwned]: 'on' } }));
  await writeFile(addedSettingsPath(settings), '{ not json');

  const applied = apply(settings);
  assert.match(applied.stderr, /warning: .*not valid JSON.*corrupt-/);
  const corrupt = (await readdir(join(home, '.claude'))).filter((name) => name.startsWith('aw-added-settings.json.corrupt-'));
  assert.equal(corrupt.length, 1);
  const after = await readJson(settings);
  assert.equal(after.skillOverrides[userOwned], 'on');
  for (const name of BUNDLED_NAME_ONLY.slice(1)) assert.equal(after.skillOverrides[name], 'name-only', name);

  // Corrupt again before uninstall: no bundled value is removed, aw-* still is.
  await writeFile(addedSettingsPath(settings), '[]');
  const removed = apply(settings, '--remove');
  assert.match(removed.stderr, /warning: .*unexpected shape/);
  const left = await readJson(settings);
  assert.deepEqual(Object.keys(left.skillOverrides).sort(), [...BUNDLED_NAME_ONLY].sort());
  await assert.rejects(readFile(addedSettingsPath(settings)), { code: 'ENOENT' });
});
