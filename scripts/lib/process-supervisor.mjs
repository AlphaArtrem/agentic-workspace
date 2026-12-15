// Shared process-group supervisor: spawn children in their own group, kill the whole group on every
// exit path, and a detached deadline watchdog that survives a SIGKILLed parent.
// POSIX: children are detached (own process group) and killed with process.kill(-pid). Windows has no
// groups: children are not detached and `taskkill /T /F` reaps the tree.
import { spawn, spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';

const IS_WIN = process.platform === 'win32';
const DEFAULT_GRACE_MS = 150;
const DEFAULT_EXIT_CODES = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };

// Live tracked children (removed on exit) and, per child object, whether it leads its own group
// (kept after exit so a late kill can still reap grandchildren).
const activePids = new Set();
const groupLeaders = new WeakMap();
const leaderByPid = new Map();
let signalCleanupInstalled = false;

// A pid we are willing to signal: a positive integer above 1, never this process.
const isKillablePid = (pid) => Number.isInteger(pid) && pid > 1 && pid !== process.pid;

export function spawnInProcessGroup(command, args, options = {}) {
  const detached = options.detached ?? !IS_WIN;
  const child = spawn(command, args, { ...options, detached, windowsHide: true });
  groupLeaders.set(child, detached);
  if (Number.isInteger(child.pid)) {
    activePids.add(child.pid);
    leaderByPid.set(child.pid, detached);
    child.once('exit', () => activePids.delete(child.pid));
  }
  return child;
}

// Returns the error for any failure other than "already gone", or null.
export function signalKillSync(pid, signal = 'SIGKILL', { group = true } = {}) {
  if (!isKillablePid(pid)) return null;
  try {
    if (IS_WIN) {
      spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)], { windowsHide: true, stdio: 'ignore' });
    } else {
      process.kill(group ? -pid : pid, signal);
    }
    return null;
  } catch (error) {
    return error?.code === 'ESRCH' ? null : error;
  }
}

export function isGroupAlive(pid, { group = true } = {}) {
  if (!isKillablePid(pid)) return false;
  try {
    process.kill(IS_WIN || !group ? pid : -pid, 0);
    return true;
  } catch (error) {
    return error?.code !== 'ESRCH';
  }
}

// The first signal is sent synchronously (before any await). SIGKILL returns at once; any other
// signal is followed by SIGKILL after graceMs if the group is still alive.
export async function killProcessGroup(childOrPid, { graceMs = DEFAULT_GRACE_MS, signal = 'SIGTERM', onError } = {}) {
  const pid = typeof childOrPid === 'number' ? childOrPid : childOrPid?.pid;
  if (!isKillablePid(pid)) return;
  // Untracked pids are signalled alone: only a group we created is known to be safe to signal.
  const leader = typeof childOrPid === 'object' ? groupLeaders.get(childOrPid) : leaderByPid.get(pid);
  const group = leader === true;
  const fail = (error) => { if (error) onError?.(error, pid); };
  fail(signalKillSync(pid, signal, { group }));
  if (signal !== 'SIGKILL') {
    const deadline = Date.now() + Math.max(20, graceMs);
    while (isGroupAlive(pid, { group }) && Date.now() < deadline) {
      await new Promise((done) => setTimeout(done, 15));
    }
    if (isGroupAlive(pid, { group })) fail(signalKillSync(pid, 'SIGKILL', { group }));
  }
  activePids.delete(pid);
  leaderByPid.delete(pid);
}

// Synchronous SIGKILL of every tracked group, for exit and signal handlers.
export function cleanupActiveProcessGroups(onError) {
  for (const pid of [...activePids]) {
    const error = signalKillSync(pid, 'SIGKILL', { group: leaderByPid.get(pid) === true });
    if (error) onError?.(error, pid);
    activePids.delete(pid);
    leaderByPid.delete(pid);
  }
}

export const activeProcessGroupCount = () => activePids.size;

// Idempotent (first call wins). exitCodes maps signal to the exit code used after cleanup.
export function installSignalCleanup({ exitCodes = DEFAULT_EXIT_CODES, onError } = {}) {
  if (signalCleanupInstalled) return;
  signalCleanupInstalled = true;
  process.on('exit', () => cleanupActiveProcessGroups(onError));
  for (const [signal, code] of Object.entries(exitCodes)) {
    process.on(signal, () => {
      cleanupActiveProcessGroups(onError);
      process.exit(code);
    });
  }
}

// Detached watchdog: SIGKILLs the group at the deadline and exits as soon as the group is gone. It
// deliberately outlives its parent (that is how it covers a SIGKILLed parent); the deadline bounds it.
const WATCHDOG_CODE = `// aw-model-split-watchdog (argv: pollMs pgid deadlineMs; pgid and deadline stay last so ps shows them)
const pgid = Number(process.argv[2]);
if (!Number.isInteger(pgid) || pgid <= 1) process.exit(0); // nothing to watch
// A missing, NaN or out-of-range deadline falls back to the 15-minute cap, so the watchdog always ends.
const MAX_MS = 15 * 60 * 1000;
const requested = Number(process.argv[3]);
const deadline = Date.now() + (Number.isFinite(requested) && requested >= 0 ? Math.min(requested, MAX_MS) : MAX_MS);
const gone = () => { try { process.kill(-pgid, 0); return false; } catch (error) { return error.code === 'ESRCH'; } };
setInterval(() => {
  if (gone()) process.exit(0);
  if (Date.now() >= deadline) {
    try { process.kill(-pgid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') process.exit(1); }
    process.exit(0);
  }
}, Number(process.argv[1]) || 1000);
`;

// Kill deadline = deadlineMs + graceMs. pollMs is a test seam. Returns { stop(), pid }.
export function startDeadlineWatchdog(pid, deadlineMs, { graceMs = 0, pollMs = 1000, onError } = {}) {
  const noop = { stop() {}, pid: undefined };
  if (IS_WIN || !isKillablePid(pid)) return noop;
  try {
    const dog = spawn(process.execPath, ['-e', WATCHDOG_CODE, String(pollMs), String(pid), String(deadlineMs + graceMs)], { detached: true, stdio: 'ignore' });
    dog.on('error', (error) => onError?.(error));
    dog.unref();
    return {
      pid: dog.pid,
      stop() {
        try { dog.kill('SIGKILL'); } catch (error) { onError?.(error); }
      },
    };
  } catch (error) {
    onError?.(error);
    return noop;
  }
}

// realpath comparison with a resolve() fallback (macOS reports /tmp as /private/tmp).
export function sameRealPath(a, b) {
  const real = (p) => {
    try { return realpathSync(p); } catch { return resolve(p); }
  };
  return real(a) === real(b);
}
