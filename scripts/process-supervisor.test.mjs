import assert from 'node:assert/strict';
import { platform } from 'node:os';
import { test } from 'node:test';
import {
  activeProcessGroupCount, cleanupActiveProcessGroups, isGroupAlive, killProcessGroup, sameRealPath,
  spawnInProcessGroup, startDeadlineWatchdog,
} from './lib/process-supervisor.mjs';

const posixOnly = { skip: platform() === 'win32' };
const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code !== 'ESRCH'; }
};
const waitFor = async (predicate, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return predicate();
};
// Child that spawns a grandchild sleeper in the same group and prints its pid.
const TREE = `const c = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore' });
console.log(c.pid); setTimeout(()=>{},60000);`;

async function spawnTree(t) {
  const child = spawnInProcessGroup(process.execPath, ['-e', TREE], { stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => cleanupActiveProcessGroups());
  const grandchild = await new Promise((resolve) => child.stdout.once('data', (d) => resolve(Number(String(d).trim()))));
  return { child, grandchild };
}

test('killProcessGroup kills the child and its grandchild', posixOnly, async (t) => {
  const { child, grandchild } = await spawnTree(t);
  assert.ok(alive(child.pid) && alive(grandchild));
  await killProcessGroup(child, { graceMs: 500 });
  assert.ok(await waitFor(() => !alive(grandchild)), 'grandchild gone');
  assert.ok(await waitFor(() => !alive(child.pid)), 'child gone');
  assert.equal(isGroupAlive(child.pid), false);
});

test('killProcessGroup refuses pid 0, 1, undefined, and its own pid', async () => {
  for (const bad of [0, 1, -5, undefined, null, NaN, process.pid, { pid: process.pid }, { pid: 1 }]) {
    await killProcessGroup(bad, { signal: 'SIGKILL' }); // would kill this test run if not refused
  }
  assert.ok(alive(process.pid));
});

test('cleanupActiveProcessGroups kills tracked groups and clears the set', posixOnly, async (t) => {
  const { child, grandchild } = await spawnTree(t);
  assert.ok(activeProcessGroupCount() >= 1);
  cleanupActiveProcessGroups();
  assert.equal(activeProcessGroupCount(), 0);
  assert.ok(await waitFor(() => !alive(grandchild) && !alive(child.pid)));
});

test('deadline watchdog kills a long sleeper and then exits itself', posixOnly, async (t) => {
  const sleeper = spawnInProcessGroup(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore' });
  const dog = startDeadlineWatchdog(sleeper.pid, 300, { graceMs: 0, pollMs: 100 });
  t.after(() => { dog.stop(); cleanupActiveProcessGroups(); });
  assert.ok(Number.isInteger(dog.pid));
  assert.ok(await waitFor(() => !alive(sleeper.pid), 5000), 'sleeper killed at the deadline');
  assert.ok(await waitFor(() => !alive(dog.pid), 5000), 'watchdog exited on its own');
});

test('a NaN deadline neither kills early nor leaves the watchdog behind once the group is gone', posixOnly, async (t) => {
  const sleeper = spawnInProcessGroup(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore' });
  const dog = startDeadlineWatchdog(sleeper.pid, Number.NaN, { pollMs: 100 });
  t.after(() => { dog.stop(); cleanupActiveProcessGroups(); });
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.ok(alive(sleeper.pid), 'the 15-minute fallback cap does not fire at once');
  killProcessGroup(sleeper.pid);
  assert.ok(await waitFor(() => !alive(dog.pid), 5000), 'watchdog exits when its group is gone');
});

test('watchdog refuses an unkillable pid and returns a no-op', () => {
  for (const bad of [0, 1, process.pid, undefined]) {
    const dog = startDeadlineWatchdog(bad, 100);
    assert.equal(dog.pid, undefined);
    dog.stop();
  }
});

test('sameRealPath resolves symlinked aliases and falls back for missing paths', () => {
  if (platform() === 'darwin') assert.equal(sameRealPath('/tmp', '/private/tmp'), true);
  assert.equal(sameRealPath('/tmp', '/'), false);
  assert.equal(sameRealPath('/no/such/aw-path', '/no/such/aw-path/../aw-path'), true);
});
