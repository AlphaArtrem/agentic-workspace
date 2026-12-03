import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { hookCommand, mergeHookSettings, removeHookSettings } from './lib/memory/hook-install.mjs';
import {
  NUDGE_HOOK_PATH,
  isNudgeCommand,
  mergeNudgeHook,
  nudgeCommand,
  nudgeHookInstalled,
  removeNudgeHook,
} from './lib/skill-nudge-install.mjs';

const cli = fileURLToPath(new URL('./aw-skills.mjs', import.meta.url));
const command = nudgeCommand();
const userHook = { type: 'command', command: 'echo mine' };

test('command bakes the repo path, honours the env override, and is ours', () => {
  assert.ok(command.startsWith('f="${AW_SKILLS_NUDGE_HOOK:-'));
  assert.ok(command.includes(NUDGE_HOOK_PATH));
  assert.ok(command.endsWith('[ -f "$f" ] || exit 0; exec node "$f"'));
  assert.equal(isNudgeCommand(command), true);
  assert.equal(isNudgeCommand(hookCommand('stop')), false);
  assert.equal(nudgeCommand('/a "b"/$x/h.mjs').includes('/a \\"b\\"/\\$x/h.mjs'), true);
});

test('merge adds one PostToolBatch hook with a 5 s timeout and no matcher', () => {
  for (const base of [{}, { model: 'x' }, { hooks: {} }]) {
    const next = mergeNudgeHook(base, command);
    assert.deepEqual(next.hooks.PostToolBatch, [{ hooks: [{ type: 'command', command, timeout: 5 }] }]);
    assert.equal(next.model, base.model);
  }
});

test('merge keeps aw-memory hooks and user PostToolBatch hooks; second merge is a no-op', () => {
  const memory = mergeHookSettings({}, [['Stop', null, 'stop', 30]]);
  const base = { ...memory, hooks: { ...memory.hooks, PostToolBatch: [{ matcher: 'Bash', hooks: [userHook] }] } };
  const once = mergeNudgeHook(base, command);
  assert.deepEqual(once.hooks.Stop, base.hooks.Stop);
  assert.deepEqual(once.hooks.PostToolBatch[0], base.hooks.PostToolBatch[0]);
  assert.equal(once.hooks.PostToolBatch.length, 2);
  assert.deepEqual(mergeNudgeHook(once, command), once);
  assert.equal(nudgeHookInstalled(once), true);
  assert.equal(nudgeHookInstalled(base), false);
});

test('merge refreshes a stale command in place', () => {
  const old = mergeNudgeHook({}, nudgeCommand('/old/hook.mjs'));
  const next = mergeNudgeHook(old, command);
  assert.equal(next.hooks.PostToolBatch.length, 1);
  assert.equal(next.hooks.PostToolBatch[0].hooks[0].command, command);
});

test('merge refuses a malformed hooks block', () => {
  assert.throws(() => mergeNudgeHook({ hooks: [] }, command), /hooks/);
  assert.throws(() => mergeNudgeHook({ hooks: { PostToolBatch: {} } }, command), /PostToolBatch/);
});

test('remove drops only our hook and empty containers', () => {
  assert.deepEqual(removeNudgeHook(mergeNudgeHook({}, command)), {});
  const shared = { hooks: { PostToolBatch: [{ hooks: [userHook, { type: 'command', command }] }], Stop: [{ hooks: [userHook] }] }, model: 'x' };
  const next = removeNudgeHook(shared);
  assert.deepEqual(next.hooks.PostToolBatch, [{ hooks: [userHook] }]);
  assert.deepEqual(next.hooks.Stop, shared.hooks.Stop);
  assert.deepEqual(removeNudgeHook(next), next);
});

test('aw-memory removal leaves our hook, and ours leaves aw-memory hooks', () => {
  const both = mergeNudgeHook(mergeHookSettings({}, [['Stop', null, 'stop', 30]]), command);
  assert.equal(removeHookSettings(both).hooks.PostToolBatch.length, 1);
  assert.equal(removeNudgeHook(both).hooks.Stop.length, 1);
});

function run(args) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
}

test('CLI install, status, uninstall round-trip against a temp settings file', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'aw-nudge-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const settings = join(dir, 'settings.json');
  await writeFile(settings, `${JSON.stringify({ model: 'x', hooks: { PostToolBatch: [{ hooks: [userHook] }] } })}\n`);
  const original = await readFile(settings, 'utf8');
  const args = (sub, ...more) => ['hooks', sub, '--user', '--settings', settings, ...more];

  assert.equal(JSON.parse(run(args('status', '--json')).stdout).installed, false);

  const dry = run(args('install', '--dry-run'));
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(await readFile(settings, 'utf8'), original);

  const install = run(args('install'));
  assert.equal(install.status, 0, install.stderr);
  const installed = JSON.parse(await readFile(settings, 'utf8'));
  assert.equal(installed.hooks.PostToolBatch.length, 2);
  assert.equal(installed.hooks.PostToolBatch[1].hooks[0].command, command);
  assert.equal((await readdir(dir)).filter((n) => n.includes('.aw-backup-')).length, 1);
  assert.equal(JSON.parse(run(args('status', '--json')).stdout).installed, true);

  const again = run(args('install'));
  assert.match(again.stdout, /No change/);
  assert.equal((await readdir(dir)).filter((n) => n.includes('.aw-backup-')).length, 1);

  const out = run(args('uninstall'));
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(await readFile(settings, 'utf8')), JSON.parse(original));
});

test('CLI creates an absent settings file and refuses invalid JSON', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'aw-nudge-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const fresh = join(dir, 'new', 'settings.json');
  assert.equal(run(['hooks', 'install', '--user', '--settings', fresh]).status, 0);
  assert.equal(nudgeHookInstalled(JSON.parse(await readFile(fresh, 'utf8'))), true);

  const bad = join(dir, 'bad.json');
  await writeFile(bad, '{nope');
  const result = run(['hooks', 'install', '--user', '--settings', bad]);
  assert.notEqual(result.status, 0);
  assert.equal(await readFile(bad, 'utf8'), '{nope');
});

test('CLI rejects a missing --user and an unknown hooks action', () => {
  assert.notEqual(run(['hooks', 'install']).status, 0);
  assert.notEqual(run(['hooks', 'bogus', '--user']).status, 0);
});
