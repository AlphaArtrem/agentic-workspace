// Swarm orchestrator: bounded worker pool, per-worker git worktrees, supervised spawns, a cross-family
// critic gate before merge, and an atomic swarm-state.json that the board reads.
//
// The worker registry (profiles, launch commands, health/cooldown store) is an INJECTED adapter:
//   { selectProfile, buildWorkerLaunch, resolveLaunchEnv, recordProfileFailure, recordProfileSuccess,
//     pickCriticProfile, modelFamily }
// and optionally { loadRegistry, readWorkerHealth, defaultHealthFile } which runSwarm uses to obtain the
// registry data ({ profiles: Map }, as selectProfile/pickCriticProfile expect) and cooldown state.
// Without a health file nothing is recorded and no failover retry happens.
// The default adapter is imported lazily from ./worker-registry.mjs.
//
// Invariants: every spawn passes assertWorkerGuards first (fail closed, independent of
// MNEMA_HOOKS_DISABLED) and runs through runSupervisedWorker (own process group, deadline watchdog, idle
// TTL). Ids are validated before any path is built. Unmerged work is never deleted.
//
// Trust model: critic verdicts that gate a merge are stored OUTSIDE the repo, in
// <AW_SWARM_HOME or ~/.aw-memory/swarm>/<repo hash>/<thread>/verdicts.json (dir 0700, file 0600); the
// swarm-state.json copy is for display only. Wave-2 writers are limited to harnesses that confine writes to
// their cwd (claude acceptEdits without Bash, codex workspace-write); same-user processes with an
// unrestricted shell could still edit the home-level files, which is why unsandboxed writers are excluded.
// Critics run in an empty scratch dir with the diff only in the prompt, so repo-controlled instruction
// files are never loaded. State and health files are rewritten without a cross-process lock: run one swarm
// per thread at a time.
import { spawnSync } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statfsSync, writeFileSync,
} from 'node:fs';
import { availableParallelism, freemem, homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import {
  installSignalCleanup, isGroupAlive, killProcessGroup, signalKillSync, spawnInProcessGroup, startDeadlineWatchdog,
} from './process-supervisor.mjs';
import { protectedPathReason } from './vm-guard.mjs';
import { changedPaths, describeViolation, repoFingerprint } from './swarm-repo-guard.mjs';
import { VM_GUARD_APPS, vmGuardStatus } from './vm-guard-install.mjs';
import { machineHasTorVm } from './vm-guard-host.mjs';
import { findRtkOnPath, hasExternalRtkHook, rtkHookInstalled } from './rtk-wiring.mjs';
import { createTranscriptWriter, readableOutput, secretValuesFromEnv, transcriptEventsPath, transcriptPath } from './swarm-transcript.mjs';
import { createEventLog } from './transcript/event-log.mjs';
import { createTranscriptSession } from './transcript/session.mjs';
import { buildUsage, defaultLimitProbe, detectBilling } from './swarm-usage.mjs';

export const SWARM_STATE_SCHEMA = 'aw.swarm-state.v1';
const GiB = 1024 ** 3;
const MiB = 1024 ** 2;
export const MIN_FREE_DISK_BYTES = 5 * GiB;
const RAM_RESERVE_BYTES = 2 * GiB;
const RAM_PER_WORKER_BYTES = 512 * MiB;
const MAX_WORKERS_HARD_CAP = 4;
const DEFAULT_IDLE_TTL_MS = 15 * 60_000;
const DEFAULT_MAX_OUTPUT_BYTES = 4 * MiB;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ACTIVITY_WRITE_MS = 5000;
const LIVE_POLL_MS = 700;
const MAX_TASK_ID_LENGTH = 56; // leaves room for the '.critic' suffix inside validateId's 64
const SHA_RE = /^[0-9a-f]{7,64}$/;

export class SwarmError extends Error {
  constructor(code, message = code, details = {}) {
    super(message);
    this.name = 'SwarmError';
    this.code = code;
    Object.assign(this, details);
  }
}

export async function loadDefaultRegistryAdapter() {
  return import('./worker-registry.mjs');
}

// ---------------------------------------------------------------- ids

// Task ids also name the critic (`<id>.critic`), so they are shorter and may not end in '.critic'.
export function validateTaskId(id) {
  validateId(id);
  if (id.length > MAX_TASK_ID_LENGTH) throw new SwarmError('invalid_id', `task id longer than ${MAX_TASK_ID_LENGTH} characters: ${id.slice(0, 20)}...`);
  if (id.endsWith('.critic')) throw new SwarmError('invalid_id', `task id may not end in .critic: ${id}`);
  return id;
}

export function validateId(id) {
  if (typeof id !== 'string' || !ID_RE.test(id) || id.includes('..')) {
    throw new SwarmError('invalid_id', `invalid id: ${JSON.stringify(String(id).slice(0, 80))}`);
  }
  return id;
}

// ---------------------------------------------------------------- hardware

// Pure sizing. ramCap 0 does not zero maxWorkers: wave 1 is read-only and always gets one worker;
// wave 2 (worktrees) refuses to start when ramCap is 0 or the disk is low (see runSwarm).
export function computeConcurrency({ perfCores, availableRamBytes, freeDiskBytes }) {
  const cores = Number.isFinite(perfCores) ? perfCores : 1;
  const cpuCap = Math.max(1, Math.min(MAX_WORKERS_HARD_CAP, Math.floor(cores / 2)));
  const spare = Math.max(0, (Number.isFinite(availableRamBytes) ? availableRamBytes : 0) - RAM_RESERVE_BYTES);
  const ramCap = Math.floor(spare / RAM_PER_WORKER_BYTES);
  const diskOk = Number.isFinite(freeDiskBytes) && freeDiskBytes >= MIN_FREE_DISK_BYTES;
  const reasons = [];
  if (ramCap === 0) reasons.push('insufficient_ram');
  if (!diskOk) reasons.push('low_disk');
  const maxWorkers = Math.max(1, Math.min(cpuCap, ramCap, MAX_WORKERS_HARD_CAP));
  return { maxWorkers, cpuCap, ramCap, diskOk, reasons };
}

// vm_stat: "page size of N bytes" header, then "Pages free: N." lines. Available = free+inactive+purgeable.
export function parseVmStat(text) {
  const pageSize = Number(/page size of (\d+) bytes/.exec(text)?.[1]);
  if (!Number.isInteger(pageSize) || pageSize <= 0) return null;
  const pages = (label) => Number(new RegExp(`^Pages ${label}:\\s+(\\d+)\\.?\\s*$`, 'm').exec(text)?.[1] ?? 0);
  return (pages('free') + pages('inactive') + pages('purgeable')) * pageSize;
}

export function parseMemAvailable(text) {
  const kb = Number(/^MemAvailable:\s+(\d+)\s*kB/m.exec(text)?.[1]);
  return Number.isFinite(kb) ? kb * 1024 : null;
}

const defaultRun = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 5000 });
  return r.status === 0 ? r.stdout : null;
};

function readPerfCores(platform, run) {
  if (platform === 'darwin') {
    const n = Number.parseInt(run('sysctl', ['-n', 'hw.perflevel0.physicalcpu']) ?? '', 10);
    if (Number.isInteger(n) && n > 0) return n;
  }
  return availableParallelism();
}

function readAvailableRam(platform, run, readText) {
  if (platform === 'darwin') {
    const bytes = parseVmStat(run('vm_stat', []) ?? '');
    if (bytes !== null) return bytes;
  } else if (platform === 'linux') {
    const bytes = parseMemAvailable(readText('/proc/meminfo') ?? '');
    if (bytes !== null) return bytes;
  }
  return freemem();
}

function readFreeDisk(statfs, dir) {
  const s = statfs(dir);
  return Number(s.bavail) * Number(s.bsize);
}

// Seams (platform, run, statfs, readText) keep this testable without touching the real machine.
export function readHardware({
  platform = process.platform, run = defaultRun, statfs = statfsSync, dir = process.cwd(),
  readText = (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } },
} = {}) {
  return {
    perfCores: readPerfCores(platform, run),
    availableRamBytes: readAvailableRam(platform, run, readText),
    freeDiskBytes: readFreeDisk(statfs, dir),
  };
}

// ---------------------------------------------------------------- git + worktrees

// argv-only git; returns { status, stdout, stderr }. Tests inject a wrapper that disables hooks.
export function defaultGit(args, { cwd, env } = {}) {
  const r = spawnSync('git', args, { cwd, env, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.error ? String(r.error.message) : (r.stderr ?? '') };
}

function gitOrThrow(git, args, cwd, code) {
  const r = git(args, { cwd });
  if (r.status !== 0) throw new SwarmError(code, `git ${args[0]} failed: ${r.stderr.trim().slice(0, 300)}`);
  return r.stdout.trim();
}

// Trust model for worker worktrees: a writer controls the `.git` file in its worktree, so the orchestrator
// never lets git discover the repository from there. It records the admin dir right after `worktree add`
// and every later git call pins --git-dir/--work-tree to it, with config-driven command hooks neutralised.
const GIT_NEUTRAL_CONFIG = [
  '-c', 'core.fsmonitor=', '-c', 'core.hooksPath=/dev/null', '-c', 'core.sshCommand=', '-c', 'diff.external=',
  '-c', 'submodule.recurse=false',
];

function cleanGitEnv(base = process.env) {
  const env = {};
  for (const [name, value] of Object.entries(base)) if (!name.startsWith('GIT_')) env[name] = value;
  env.GIT_CONFIG_NOSYSTEM = '1';
  return env;
}

export function worktreeGit(adminDir, worktreePath, args, git = defaultGit) {
  const [command, ...rest] = args;
  // A worker can plant a nested repository whose own config (filters, fsmonitor) git would honour when it
  // recurses into it; status never recurses, and diff never runs external tools.
  const guarded = command === 'diff' ? [command, '--no-ext-diff', '--no-textconv', ...rest]
    : command === 'status' ? [command, '--ignore-submodules=all', ...rest]
      : args;
  return git(
    [`--git-dir=${adminDir}`, `--work-tree=${worktreePath}`, ...GIT_NEUTRAL_CONFIG, ...guarded],
    { cwd: worktreePath, env: cleanGitEnv() },
  );
}

// The admin dir must be a real directory directly under <repo>/.git/worktrees (realpath-compared).
export function trustedAdminDir(repo, adminDir) {
  try {
    const parent = realpathSync(join(resolve(repo), '.git', 'worktrees'));
    const real = realpathSync(adminDir);
    return dirname(real) === parent ? real : null;
  } catch {
    return null;
  }
}

export const workerBranchName = (threadId, workerId) => `aw-swarm/${validateId(threadId)}/${validateId(workerId)}`;
export const workerWorktreePath = (repo, threadId, workerId) =>
  join(resolve(repo), '.aw', 'worktrees', validateId(threadId), validateId(workerId));

// The swarm's own checkouts live under .aw/, so they must not make the base look dirty.
const DIRTY_PATHSPEC = ['--', '.', ':(exclude).aw'];

export function prepareWorktree({
  repo, threadId, workerId, baseSha, git = defaultGit, freeDisk = (dir) => readFreeDisk(statfsSync, dir), env = process.env,
}) {
  validateId(threadId);
  validateId(workerId);
  if (typeof baseSha !== 'string' || !SHA_RE.test(baseSha)) throw new SwarmError('invalid_base_sha');
  const root = resolve(repo);
  const path = workerWorktreePath(root, threadId, workerId);
  const branch = workerBranchName(threadId, workerId);
  for (const candidate of [root, path]) {
    const reason = protectedPathReason(candidate, { cwd: root });
    if (reason) throw new SwarmError('protected_path', reason);
  }
  if (gitOrThrow(git, ['status', '--porcelain', ...DIRTY_PATHSPEC], root, 'git_status_failed')) {
    throw new SwarmError('dirty_base', 'refusing to branch workers from a dirty working tree');
  }
  if (freeDisk(root) < MIN_FREE_DISK_BYTES) throw new SwarmError('low_disk', 'less than 5 GiB free');
  if (existsSync(path)) throw new SwarmError('worktree_exists', path);
  // A stale or forged verdict for this worker id must never be the latest after a failed prepare.
  const stale = readVerdicts(root, threadId, env);
  if (stale.some((v) => v.workerId === workerId)) writeVerdicts(root, threadId, stale.filter((v) => v.workerId !== workerId), env);
  if (git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: root }).status === 0) throw new SwarmError('branch_exists', branch);
  mkdirSync(dirname(path), { recursive: true });
  gitOrThrow(git, ['worktree', 'add', '-b', branch, path, baseSha], root, 'worktree_add_failed');
  // Before any worker runs: this is the only moment the worktree's .git file is still ours.
  const adminDir = trustedAdminDir(root, gitOrThrow(git, ['rev-parse', '--absolute-git-dir'], path, 'admin_dir_failed'));
  if (!adminDir) throw new SwarmError('untrusted_admin_dir', 'worktree admin dir is not under <repo>/.git/worktrees');
  return { path, branch, adminDir };
}

// ---------------------------------------------------------------- supervised worker

const appendCapped = (chunks, state, chunk, cap) => {
  const room = cap - state.bytes;
  if (room <= 0) { state.truncated = true; return; }
  const piece = chunk.length > room ? chunk.subarray(0, room) : chunk;
  if (piece.length < chunk.length) state.truncated = true;
  chunks.push(piece);
  state.bytes += piece.length;
};

// Resolves (never rejects) with the outcome; spawn errors surface as spawnError with exitCode null.
export function runSupervisedWorker({
  launch, env, timeoutMs, idleTtlMs = DEFAULT_IDLE_TTL_MS, onEvent, maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
  graceMs = 2000, watchdogPollMs = 1000,
}) {
  installSignalCleanup();
  const startedAt = new Date().toISOString();
  const emit = (event) => { try { onEvent?.(event); } catch (error) { process.emitWarning(`onEvent failed: ${error.message}`); } };
  return new Promise((done) => {
    const out = { chunks: [], meta: { bytes: 0, truncated: false } };
    const err = { chunks: [], meta: { bytes: 0, truncated: false } };
    const flags = { timedOut: false, idleKilled: false };
    let idleTimer = null;
    let deadlineTimer = null;
    let dog = null;
    let finished = false;

    const child = spawnInProcessGroup(launch.bin, launch.args ?? [], {
      cwd: launch.cwd, env, stdio: ['pipe', 'pipe', 'pipe'],
    });
    const stopTimers = () => { clearTimeout(idleTimer); clearTimeout(deadlineTimer); dog?.stop(); };
    const finish = (extra) => {
      if (finished) return;
      finished = true;
      stopTimers();
      // Reap grandchildren that outlived the leader.
      if (Number.isInteger(child.pid) && isGroupAlive(child.pid)) void killProcessGroup(child, { signal: 'SIGKILL' });
      const text = (c) => Buffer.concat(c.chunks).toString('utf8');
      emit({ type: 'exit', exitCode: extra.exitCode });
      done({
        exitCode: null, signal: null, spawnError: null, ...extra,
        stdout: text(out), stderr: text(err), truncated: out.meta.truncated || err.meta.truncated,
        timedOut: flags.timedOut, idleKilled: flags.idleKilled, startedAt, endedAt: new Date().toISOString(),
      });
    };
    const kill = () => { void killProcessGroup(child, { graceMs }); };
    const armIdle = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => { flags.idleKilled = true; emit({ type: 'idle_kill' }); kill(); }, idleTtlMs);
    };
    const decoders = { stdout: new StringDecoder('utf8'), stderr: new StringDecoder('utf8') };
    const onData = (sink, stream) => (chunk) => {
      appendCapped(sink.chunks, sink.meta, chunk, maxOutputBytes);
      armIdle();
      emit({ type: 'output', bytes: chunk.length, stream, text: decoders[stream].write(chunk) });
    };

    child.on('error', (error) => finish({ spawnError: error.message }));
    child.on('close', (exitCode, signal) => finish({ exitCode, signal }));
    child.stdout.on('data', onData(out, 'stdout'));
    child.stderr.on('data', onData(err, 'stderr'));
    // A child that exits without reading stdin raises EPIPE; that is not a worker failure by itself.
    child.stdin.on('error', (error) => emit({ type: 'stdin_error', code: error.code }));
    if (!Number.isInteger(child.pid)) return; // spawn failed; 'error' event finishes us
    emit({ type: 'start', pid: child.pid, pgid: child.pid });
    armIdle();
    deadlineTimer = setTimeout(() => { flags.timedOut = true; emit({ type: 'timeout_kill' }); kill(); }, timeoutMs);
    // Backstop that survives a SIGKILLed orchestrator.
    dog = startDeadlineWatchdog(child.pid, timeoutMs, {
      graceMs: graceMs + 1000, pollMs: watchdogPollMs,
      onError: (error) => emit({ type: 'watchdog_error', message: error.message }),
    });
    child.stdin.end(launch.stdin ?? undefined);
  });
}

// ---------------------------------------------------------------- guards

const HARNESS_TO_GUARD_APP = Object.freeze({ agy: 'antigravity' });
const RTK_TARGET_BY_APP = Object.freeze({ antigravity: 'antigravity' });

// rtk wiring is verified from the app's settings file (the same file the VM guard status names) for
// claude/codex/cursor/copilot. antigravity (bundle-based) and opencode (plugin rtk.json) are best-effort:
// they are treated as wired because their wiring is not stored in that settings file.
export function defaultRtkWired(app, statusEntry) {
  if (app === 'antigravity' || app === 'opencode') return true;
  let settings;
  try {
    settings = JSON.parse(readFileSync(statusEntry.path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw new SwarmError('rtk_check_failed', `cannot read ${statusEntry.path}: ${error.message}`);
  }
  const target = RTK_TARGET_BY_APP[app] ?? app;
  // The installer leaves a user's own `rtk init -g` hook alone (user-rtk-present), so an external
  // rtk hook is as wired as the AW one; requiring the AW marker made reinstalling unable to fix it.
  return rtkHookInstalled(settings, target) || hasExternalRtkHook(settings, target);
}

// Fail closed before every spawn. `status` returns vmGuardStatus()-shaped data; `rtk` is
// { find(), wired(app, statusEntry) } so tests never depend on this machine's hook install.
// The VM guard is required only on a machine that has a tor-vm (`vmHost`); elsewhere it is not installed.
export function assertWorkerGuards(harness, { status = () => vmGuardStatus(), rtk, vmHost = () => machineHasTorVm() } = {}) {
  const app = HARNESS_TO_GUARD_APP[harness] ?? harness;
  if (!VM_GUARD_APPS.includes(app)) throw new SwarmError('unknown_harness', `unknown harness: ${String(harness)}`);
  const entry = status()?.[app];
  if (vmHost() && !entry?.installed) throw new SwarmError('vm_guard_missing', `VM guard is not installed for ${app}`);
  const find = rtk?.find ?? (() => findRtkOnPath());
  const wired = rtk?.wired ?? defaultRtkWired;
  if (find() && !wired(app, entry)) throw new SwarmError('rtk_missing', `rtk is on PATH but no rtk hook is wired for ${app} in ${entry.path}; run aw-skills hooks install --user --rtk`);
}

// ---------------------------------------------------------------- state

export const swarmStatePath = (repo, threadId) =>
  join(resolve(repo), '.aw', 'memory', 'cache', 'threads', validateId(threadId), 'swarm-state.json');

export function readSwarmState(repo, threadId, baseSha = null) {
  const file = swarmStatePath(repo, threadId);
  try {
    const state = JSON.parse(readFileSync(file, 'utf8'));
    if (state?.schema === SWARM_STATE_SCHEMA) return state;
    throw new SwarmError('bad_state_schema', `unexpected schema in ${file}`);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { schema: SWARM_STATE_SCHEMA, threadId, baseSha, updatedAt: new Date().toISOString(), workers: {}, verdicts: [] };
  }
}

// Atomic: write a sibling temp file then rename over the target.
export function writeSwarmState(repo, state) {
  const file = swarmStatePath(repo, state.threadId);
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 2)}\n`);
  renameSync(tmp, file);
}

// Synchronous read-modify-write, so concurrent workers in this process cannot interleave updates.
export function updateWorkerState(repo, threadId, workerId, patch) {
  const state = readSwarmState(repo, threadId);
  state.workers[workerId] = { ...state.workers[workerId], ...patch, lastActivityAt: new Date().toISOString() };
  writeSwarmState(repo, state);
}

// Verdicts that gate merges live outside the repo (see the trust model in the header).
export const swarmHome = (env = process.env) => env.AW_SWARM_HOME || join(homedir(), '.aw-memory', 'swarm');

// Stable id for a repo under the swarm home: first 16 hex chars of sha256(realpath).
export const repoIdFor = (repo) => createHash('sha256').update(realpathSync(resolve(repo))).digest('hex').slice(0, 16);

export function verdictsPath(repo, threadId, env = process.env) {
  return join(swarmHome(env), repoIdFor(repo), validateId(threadId), 'verdicts.json');
}

export const REPO_REGISTRY_SCHEMA = 'aw.swarm-repo.v1';

// Lets the board find this repo. Never throws (the board is optional): returns { ok } or { ok:false, error }.
export function registerRepoForBoard(repo, env = process.env) {
  try {
    const root = realpathSync(resolve(repo));
    const dir = join(swarmHome(env), repoIdFor(root));
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, 'repo.json');
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ schema: REPO_REGISTRY_SCHEMA, root })}\n`, { mode: 0o600 });
    renameSync(tmp, file);
    return { ok: true, file };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

export function readVerdicts(repo, threadId, env = process.env) {
  try {
    const data = JSON.parse(readFileSync(verdictsPath(repo, threadId, env), 'utf8'));
    return Array.isArray(data?.verdicts) ? data.verdicts : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

export function writeVerdicts(repo, threadId, verdicts, env = process.env) {
  const file = verdictsPath(repo, threadId, env);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ threadId, verdicts }, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

export function recordCriticVerdict(state, verdict) {
  return { ...state, verdicts: [...(state.verdicts ?? []), verdict] };
}

// ---------------------------------------------------------------- critic gate

// undefined when the text is not JSON (raw text is always included by the caller).
function tryParseJson(text) {
  if (typeof text !== 'string' || !/^\s*[{["]/.test(text)) return undefined;
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

// copilot --output-format json: { type: 'assistant.message', data: { content } } (a user.message echo has the same data.content but is not an agent event).
const eventText = (e) => [e?.item?.text, e?.text, e?.message, e?.item?.message, e?.data?.content].find((t) => typeof t === 'string');

// The critic prompt embeds the worker's diff, so an echo of it could plant a verdict line. Only the
// critic's final answer is read: claude's JSON envelope `.result`, the LAST agent message of codex
// `--json` JSONL, the LAST `assistant.message` of copilot's JSON stream, or else the raw text.
function finalAnswer(output) {
  const raw = String(output ?? '');
  const whole = tryParseJson(raw);
  if (whole !== undefined) return typeof whole?.result === 'string' ? whole.result : (typeof whole?.response === 'string' ? whole.response : '');
  const events = raw.split('\n').map(tryParseJson).filter((e) => e && typeof e === 'object');
  if (!events.length) return raw;
  const isAgent = (e) => e.item?.type === 'agent_message' || /agent|assistant/i.test(String(e.type ?? e.item?.type ?? ''));
  const last = events.filter((e) => isAgent(e) && eventText(e) !== undefined).at(-1);
  return last ? eventText(last) : '';
}

// Counts only when the last non-empty line of the final answer is exactly a verdict marker; anything
// else is 'none' (which never allows a merge).
export function parseCriticVerdict(output) {
  const lines = finalAnswer(output).split('\n').map((l) => l.trim()).filter(Boolean);
  const last = lines.at(-1);
  if (last === '[APPROVED]') return 'approved';
  if (last === '[CHANGES]') return 'changes';
  return 'none';
}

export const MAX_CRITIC_DIFF_CHARS = 60_000;

export function capDiff(diff, max = MAX_CRITIC_DIFF_CHARS) {
  if (diff.length <= max) return diff;
  return `${diff.slice(0, max)}\n[diff truncated at ${max} of ${diff.length} characters]`;
}

// Read-only critics cannot run git, so the orchestrator computes the diff and embeds it.
export function buildCriticPrompt({ workerId, branch, baseSha, reviewedCommitSha, diff }) {
  return [
    `You are an independent reviewer for worker ${workerId}. Do not modify any files.`,
    `reviewed_commit_sha: ${reviewedCommitSha}`,
    `Reviewing branch ${branch}: git diff ${baseSha}..${reviewedCommitSha}`,
    '```diff',
    capDiff(diff ?? ''),
    '```',
    'Check correctness, tests, security and scope. End your reply with exactly one line:',
    '[APPROVED] if the change can merge as is, or [CHANGES] if it needs work.',
  ].join('\n');
}

// Verdict shape: { workerId, branch, baseSha, reviewed_commit_sha, verdict, criticProfileId, criticFamily }.
export function checkMergeAllowed({ repo, verdict, workerFamily, mainRef = 'HEAD', git = defaultGit }) {
  const root = resolve(repo);
  if (verdict?.verdict !== 'approved') return { ok: false, reason: 'not_approved' };
  const unknown = (f) => !f || f === 'unknown';
  if (unknown(workerFamily) || unknown(verdict.criticFamily)) return { ok: false, reason: 'unknown_family' };
  if (workerFamily === verdict.criticFamily) return { ok: false, reason: 'same_family' };
  const sha = verdict.reviewed_commit_sha;
  if (typeof sha !== 'string' || !SHA_RE.test(sha)) return { ok: false, reason: 'sha_mismatch' };
  const tip = git(['rev-parse', '--verify', `${verdict.branch}^{commit}`], { cwd: root });
  if (tip.status !== 0 || tip.stdout.trim() !== sha) return { ok: false, reason: 'sha_mismatch' };
  // The critic saw only the first MAX_CRITIC_DIFF_CHARS of the diff, so its approval does not cover a larger
  // commit. Measured again here with the critic's diff flags, neutral config and cleaned environment (so
  // GIT_CONFIG_* or a system diff setting cannot change the length) and verdicts stored without the flag are
  // refused too; the stored flag is kept for display.
  const diff = git([...GIT_NEUTRAL_CONFIG, 'diff', '--no-ext-diff', '--no-textconv', `${verdict.baseSha}..${sha}`], { cwd: root, env: cleanGitEnv() });
  if (verdict.diffTruncated || diff.status !== 0 || diff.stdout.length > MAX_CRITIC_DIFF_CHARS) return { ok: false, reason: 'diff_truncated' };
  // The critic reviewed the change against verdict.baseSha: if the main ref is no longer that commit, the
  // change must be re-reviewed (a still-matching merge-base is not enough, main may carry new commits).
  const main = git(['rev-parse', '--verify', `${mainRef}^{commit}`], { cwd: root });
  if (main.status !== 0 || main.stdout.trim() !== verdict.baseSha) return { ok: false, reason: 'base_moved' };
  const base = git(['merge-base', mainRef, sha], { cwd: root });
  if (base.status !== 0 || base.stdout.trim() !== verdict.baseSha) return { ok: false, reason: 'base_mismatch' };
  const merge = git(['merge-tree', '--write-tree', mainRef, sha], { cwd: root });
  if (merge.status !== 0) return { ok: false, reason: 'merge_conflict' };
  return { ok: true };
}

// ---------------------------------------------------------------- scheduling

// Runs fn over items with at most `limit` in flight.
export async function boundedPool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, lane));
  return results;
}

const failedRun = (result) => Boolean(result.errorCode || result.spawnError || result.timedOut || result.idleKilled
  || (result.exitCode ?? 1) !== 0);
const summarize = (profile, result) => ({
  profileId: profile.id, exitCode: result.exitCode ?? null, timedOut: Boolean(result.timedOut),
  idleKilled: Boolean(result.idleKilled), errorCode: result.errorCode ?? null,
});

// The last stream-json line that is the run's final result (claude: type "result"; agy: event "result").
export function lastResultLine(stdout) {
  if (typeof stdout !== 'string') return null;
  const lines = stdout.split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (!line.startsWith('{') || !line.includes('"result"')) continue;
    try {
      const event = JSON.parse(line);
      if (event && (event.type === 'result' || event.event === 'result')) return line;
    } catch { /* not a whole JSON line: keep looking */ }
  }
  return null;
}

// A worker's own stdout is repo text and must not cool a profile down. Only claude's JSON error envelope
// ({ is_error: true, result }) is provider output; its `result` is passed on, anything else is dropped.
function claudeErrorStdout(stdout) {
  const parsed = tryParseJson(stdout);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.is_error === true && typeof parsed.result === 'string') {
    return { stdout: parsed.result };
  }
  return {};
}

// One task: select a profile, execute, and on a cooldown-class failure retry ONCE on the fallback.
async function runTask(task, ctx) {
  const attempts = [];
  const skipped = [];
  let last = null;
  // Cooldowns this task itself recorded. ctx.health() may be a snapshot (critic waves), which would not show them.
  const own = {};
  const healthNow = () => {
    const base = ctx.health();
    return Object.keys(own).length ? { ...base, providers: { ...base.providers, ...own } } : base;
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const now = ctx.now();
    const selection = ctx.registry.selectProfile(ctx.profiles, task.profileId, {
      tier: task.profileId ? undefined : task.tier, health: healthNow(), now, verifyReadOnly: ctx.verifyReadOnly ? (candidate) => ctx.verifyReadOnly(candidate, task) : undefined, requireReadOnlyHarness: Boolean(task.readOnly), requireSandboxedWriter: !task.readOnly,
      requireSandboxedReader: Boolean(task.readOnly) && !task.isolated, excludeFamily: task.excludeFamily,
    });
    skipped.push(...(selection.skipped ?? []));
    const profile = selection.profile;
    if (!profile) return { id: task.id, status: 'failed', error: selection.reason ?? 'no_profile_available', attempts, skipped, result: last };
    if (attempts.some((a) => a.profileId === profile.id)) break; // fallback resolved to the same profile
    if (attempt > 0 && ctx.beforeRetry) {
      try {
        ctx.beforeRetry(task);
      } catch (error) {
        return { id: task.id, status: 'failed', error: error.code ?? 'retry_reset_failed', attempts, skipped, result: last };
      }
    }
    const result = await ctx.execute(task, profile, attempt);
    last = result;
    attempts.push(summarize(profile, result));
    if (!failedRun(result)) {
      if (ctx.healthFile) await ctx.registry.recordProfileSuccess?.(ctx.healthFile, profile);
      return { id: task.id, status: 'done', profileId: profile.id, attempts, skipped, result };
    }
    if (result.errorCode) break; // guard/launch problems are not provider failures: no cooldown, no retry
    if (!ctx.healthFile) break; // nowhere to record a cooldown, so no failover
    const failure = { exitCode: result.exitCode, error: result.spawnError ?? (result.timedOut ? 'timeout' : undefined), stderr: result.stderr, ...claudeErrorStdout(result.stdout) };
    const cooled = await ctx.registry.recordProfileFailure?.(ctx.healthFile, profile, failure, ctx.now());
    if (!cooled) break;
    own[profile.healthKey] = cooled;
  }
  return { id: task.id, status: 'failed', profileId: attempts.at(-1)?.profileId ?? null, attempts, skipped, result: last };
}

// tasks: [{ id, prompt, profileId, readOnly, cwd? }]; execute(task, profile, attempt) -> run outcome.
export function runWave({
  tasks, maxWorkers, registry, profiles, execute, healthFile = null, health = () => ({ version: 1, providers: {} }),
  now = () => new Date(), beforeRetry = null, verifyReadOnly = null,
}) {
  tasks.forEach((t) => validateId(t.id));
  const ctx = { registry, profiles, execute, healthFile, health, now, beforeRetry, verifyReadOnly };
  return boundedPool(tasks, maxWorkers, (task) => runTask(task, ctx));
}

// ---------------------------------------------------------------- swarm

// Display fields every worker carries on the board: who it is and what it is for.
const firstLine = (text) => String(text ?? '').split('\n').map((l) => l.trim()).find(Boolean) ?? '';
export function workerIdentity(task, wave) {
  const isCritic = task.id.endsWith('.critic');
  return {
    wave, role: isCritic ? 'critic' : 'worker', ...(isCritic ? { reviews: task.id.slice(0, -'.critic'.length) } : {}),
    name: (task.name ?? task.id).slice(0, 60), description: (task.description ?? firstLine(task.prompt)).slice(0, 300),
  };
}

function makeExecutor({ repo, threadId, wave, registry, profiles, guardOptions, timeoutMs, idleTtlMs, env, runner, git, baseSha, limitProbe }) {
  return async (task, profile, attempt = 0) => {
    const cwd = task.cwd ?? resolve(repo);
    let result;
    let lastTouch = Date.now();
    let writer = null;
    let billing = null;
    let session = null;
    let log = null;
    let pollTimer = null;
    const streamed = { stdout: false, stderr: false };
    const startedAt = new Date().toISOString();
    try {
      updateWorkerState(repo, threadId, task.id, {
        ...workerIdentity(task, wave), profileId: profile.id, harness: profile.harness, family: profile.family, model: profile.model ?? null,
        healthKey: profile.healthKey ?? null, status: 'running', startedAt, ...(task.worktree ?? {}),
      });
      assertWorkerGuards(profile.harness, guardOptions);
      const launchEnv = registry.resolveLaunchEnv(profile, env);
      if (!launchEnv.ok) throw new SwarmError('launch_env_failed', launchEnv.error ?? 'launch env failed');
      const workerEnv = scopedKeyEnv(launchEnv.env, profile, profiles);
      billing = detectBilling(profile, workerEnv);
      updateWorkerState(repo, threadId, task.id, { billing });
      try {
        const file = transcriptPath(repo, threadId, task.id);
        writer = createTranscriptWriter({ file, secrets: secretValuesFromEnv(workerEnv), append: attempt > 0 });
        if (attempt > 0) writer.write('stdout', `--- attempt ${attempt + 1} on profile ${profile.id} ---\n`);
      } catch (error) {
        writer = null; // a transcript problem must never fail the worker
        process.emitWarning(`transcript disabled for ${task.id}: ${error.message}`);
      }
      // The live, structured transcript the board renders. Like the plain one it can never fail the worker.
      const copilotSessionId = profile.harness === 'copilot' ? randomUUID() : undefined;
      try {
        log = createEventLog({ file: transcriptEventsPath(repo, threadId, task.id), secrets: secretValuesFromEnv(workerEnv), append: attempt > 0 });
        session = createTranscriptSession({ harness: profile.harness, cwd, prompt: task.prompt, sessionId: copilotSessionId, log });
        pollTimer = setInterval(() => session?.poll(), LIVE_POLL_MS);
        pollTimer.unref?.();
      } catch (error) {
        session = null;
        process.emitWarning(`live transcript disabled for ${task.id}: ${error.message}`);
      }
      const launch = registry.buildWorkerLaunch(profile, { prompt: task.prompt, cwd, readOnly: Boolean(task.readOnly), isolated: task.isolated === true, outputFile: null, live: Boolean(session), sessionId: copilotSessionId });
      result = await runner({
        launch, env: { ...workerEnv, ...launch.env }, timeoutMs, idleTtlMs,
        onEvent: (e) => {
          if (e.type === 'start') updateWorkerState(repo, threadId, task.id, { pid: e.pid, pgid: e.pgid });
          else if (e.type === 'output') {
            if (typeof e.text === 'string') safeSession(() => (e.stream === 'stderr' ? session?.stderr(e.text) : session?.stdout(e.text)));
            // Claude's stdout is a JSON stream: it is written readable at the end, not streamed raw.
            if (typeof e.text === 'string' && !(profile.harness === 'claude' && e.stream === 'stdout')) {
              streamed[e.stream === 'stderr' ? 'stderr' : 'stdout'] = true;
              safeWrite(writer, e.stream, e.text);
            }
            if (Date.now() - lastTouch > ACTIVITY_WRITE_MS) {
              lastTouch = Date.now();
              updateWorkerState(repo, threadId, task.id, {}); // refreshes lastActivityAt for the board and prune
            }
          }
        },
      });
      // A runner that did not stream (tests, replays) still gets a transcript from its final output.
      if (!streamed.stdout && result.stdout) safeSession(() => session?.stdout(result.stdout));
      if (!streamed.stderr && (result.stderr || result.spawnError)) safeSession(() => session?.stderr(result.stderr || result.spawnError));
      // The run's final summary from the live stream: it survives the captured-output cap, and keeps the
      // verdict and usage parsers reading the single-JSON shape they were written for.
      // When the session could not catch it (no live transcript, an oversized line) read it from the stdout itself.
      const envelope = session?.envelope() ?? (session ? lastResultLine(result.stdout) : null);
      if (envelope && (profile.harness === 'claude' || profile.harness === 'agy')) result = { ...result, stdout: envelope };
      // Output a stream did not already deliver (non-streaming runners, claude's envelope) is written now.
      const rest = (text) => (text ? `${text}${text.endsWith('\n') ? '' : '\n'}` : '');
      if (!streamed.stdout) safeWrite(writer, 'stdout', rest(readableOutput(profile.harness, result.stdout)));
      if (!streamed.stderr) safeWrite(writer, 'stderr', rest(result.stderr || result.spawnError));
    } catch (error) {
      result = { errorCode: error.code ?? 'worker_error', stderr: String(error.message), stdout: '', exitCode: null };
      if (!streamed.stderr) safeWrite(writer, 'stderr', `${result.stderr}\n`);
    }
    try { writer?.end(); } catch (error) { process.emitWarning(`transcript flush failed: ${error.message}`); }
    clearInterval(pollTimer);
    safeSession(() => session?.finish({ exitCode: result.exitCode ?? null, error: result.spawnError ?? (result.timedOut ? 'The worker timed out.' : result.idleKilled ? 'The worker was stopped for being idle.' : null) }));
    // The log holds the worker's secrets for masking and an open file; release both once the run is over.
    try { log?.end(); } catch (error) { process.emitWarning(`event log close failed: ${error.message}`); }
    // Wave-2 writers have no shell: the orchestrator commits their work so the reviewed sha is its own.
    const commit = task.worktree && !failedRun(result) ? commitWorkerChanges(git, task.worktree, threadId, task.id, baseSha) : null;
    if (commit?.error === 'commit_failed') result = { ...result, errorCode: 'commit_failed', stderr: `${result.stderr ?? ''}\n${commit.detail}` };
    const usageInfo = collectUsage({ profile, billing, env, result, limitProbe, liveLimits: session?.limits() ?? null });
    updateWorkerState(repo, threadId, task.id, {
      ...(commit?.sha ? { commitSha: commit.sha } : {}), ...(commit?.error === 'no_changes' ? { commit: 'no_changes' } : {}),
      status: failedRun(result) ? (result.timedOut || result.idleKilled ? 'killed' : 'failed') : 'done',
      exitCode: result.exitCode ?? null, endedAt: new Date().toISOString(), ...(writer ? { transcriptBytes: writer.bytes() } : {}), ...usageInfo,
    });
    return result;
  };
}

// The live transcript is display-only: whatever goes wrong inside it is a warning, never a worker failure.
function safeSession(fn) {
  try { fn(); } catch (error) { process.emitWarning(`live transcript failed: ${error.message}`); }
}

function safeWrite(writer, stream, text) {
  if (!writer || !text) return;
  try { writer.write(stream, text); } catch (error) { process.emitWarning(`transcript write failed: ${error.message}`); }
}

// Never throws: usage is display-only, so a parser or probe failure only means "unavailable".
function collectUsage({ profile, billing, env, result, limitProbe, liveLimits = null }) {
  const mode = billing ?? { mode: 'unknown', plan: 'not determined (worker did not start)' };
  try {
    return { usage: buildUsage({ profile, billing: mode, stdout: result.stdout, env, limitProbe, liveLimits }) };
  } catch (error) {
    return { usage: { tokens: null, tokensNote: `usage unavailable: ${error.message}`, costUsd: null, costNote: null, limit: null, limitNote: null } };
  }
}

// Well-known provider credential variables each harness legitimately uses; opencode is multi-provider.
const HARNESS_CREDENTIAL_VARS = {
  claude: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'],
  codex: ['OPENAI_API_KEY', 'CODEX_API_KEY'],
  agy: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  cursor: ['CURSOR_API_KEY'],
  copilot: ['GH_TOKEN', 'GITHUB_TOKEN', 'COPILOT_GITHUB_TOKEN'],
};
const ALL_CREDENTIAL_VARS = Object.values(HARNESS_CREDENTIAL_VARS).flat();

// Workers get an allowlisted environment: the basics a CLI needs to run, its own harness's variables,
// and its own key. Everything else (cloud keys, SSH agent, other providers' keys) stays out.
const BASE_ENV_VARS = new Set([
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TERM', 'COLORTERM', 'NO_COLOR', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'TZ',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'all_proxy',
  'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS',
  'SystemRoot', 'SYSTEMROOT', 'ComSpec', 'PATHEXT', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH',
]);
const BASE_ENV_PREFIXES = ['LC_', 'XDG_', 'AW_'];
const HARNESS_ENV_PREFIXES = {
  claude: ['CLAUDE_', 'ANTHROPIC_'],
  codex: ['CODEX_', 'OPENAI_'],
  agy: ['GEMINI_', 'GOOGLE_GENAI_', 'ANTIGRAVITY_'],
  cursor: ['CURSOR_'],
  copilot: ['COPILOT_'],
  opencode: ['OPENCODE_'],
};

export function scopedKeyEnv(launchEnv, profile, registryProfiles) {
  const prefixes = [...BASE_ENV_PREFIXES, ...(HARNESS_ENV_PREFIXES[profile.harness] ?? [])];
  const ownVars = profile.harness === 'opencode' ? ALL_CREDENTIAL_VARS : (HARNESS_CREDENTIAL_VARS[profile.harness] ?? []);
  const env = {};
  for (const [name, value] of Object.entries(launchEnv)) {
    const allowed = BASE_ENV_VARS.has(name) || ownVars.includes(name) || name === profile.apiKeyEnv
      || prefixes.some((prefix) => name.startsWith(prefix));
    if (allowed) env[name] = value;
  }
  // Other providers' keys never pass, even if a prefix or a user-chosen apiKeyEnv name would match them.
  for (const name of ALL_CREDENTIAL_VARS) if (!ownVars.includes(name)) delete env[name];
  if (profile.kind !== 'openai-local') delete env.AW_LOCAL_API_KEY;
  for (const other of registryProfiles.profiles.values()) {
    if (other.apiKeyEnv && other.apiKeyEnv !== profile.apiKeyEnv) delete env[other.apiKeyEnv];
  }
  return env;
}

// `git diff --raw` lines read ":<old mode> <new mode> ...": a new mode of 160000 is a gitlink, whose
// contents the critic never sees, so workers may not add or move one.
export function addsGitlink(rawDiff) {
  return rawDiff.split('\n').some((line) => /^:\d{6} 160000 /.test(line));
}

const COMMIT_IDENTITY = ['-c', 'user.name=aw-swarm', '-c', 'user.email=aw-swarm@localhost'];

// Stage and commit whatever the worker left in its worktree. { sha } | { error: 'no_changes' | 'commit_failed' }.
function commitWorkerChanges(git, { worktreePath: wt, adminDir }, threadId, workerId, baseSha) {
  const wg = (args) => worktreeGit(adminDir, wt, args, git);
  const status = wg(['status', '--porcelain']);
  if (status.status !== 0) return { error: 'commit_failed', detail: status.stderr.trim().slice(0, 300) };
  if (status.stdout.trim()) {
    const add = wg(['add', '-A']);
    if (add.status !== 0) return { error: 'commit_failed', detail: add.stderr.trim().slice(0, 300) };
    const staged = wg(['diff', '--cached', '--raw', '--no-abbrev']);
    if (staged.status !== 0) return { error: 'commit_failed', detail: staged.stderr.trim().slice(0, 300) };
    if (addsGitlink(staged.stdout)) return { error: 'commit_failed', detail: 'nested_repository: workers may not add or change submodules' };
    const commit = wg([...COMMIT_IDENTITY, 'commit', '-m', `aw-swarm ${threadId}/${workerId}`]);
    if (commit.status !== 0) return { error: 'commit_failed', detail: commit.stderr.trim().slice(0, 300) };
  }
  const head = wg(['rev-parse', 'HEAD']);
  const sha = head.stdout.trim();
  if (head.status !== 0 || sha === baseSha) return { error: 'no_changes' };
  return { sha };
}

// Wave 2 workers each get a worktree. Failures to prepare become per-worker failed results, not a crash.
function prepareWave2(wave2, { repo, threadId, baseSha, git, freeDisk, env }) {
  const prepared = [];
  const failures = [];
  for (const task of wave2) {
    try {
      const wt = prepareWorktree({ repo, threadId, workerId: task.id, baseSha, git, freeDisk, env });
      const suffix = '\n\nDo not run git or commit; leave your changes in the working tree and the orchestrator will commit them.';
      prepared.push({ ...task, cwd: wt.path, readOnly: false, isolated: false, prompt: task.prompt + suffix, worktree: { worktreePath: wt.path, branch: wt.branch, adminDir: wt.adminDir } });
    } catch (error) {
      updateWorkerState(repo, threadId, task.id, { wave: 2, status: 'failed' });
      failures.push({ id: task.id, status: 'failed', error: error.code ?? error.message, attempts: [], skipped: [] });
    }
  }
  return { prepared, failures };
}

// A finished wave-2 worker must have committed: returns the commit sha or a failure code.
function workerCommit(git, { worktreePath: wt, adminDir }, baseSha) {
  const dirty = worktreeGit(adminDir, wt, ['status', '--porcelain'], git);
  if (dirty.status !== 0 || dirty.stdout.trim()) return { error: 'uncommitted_changes' };
  const head = worktreeGit(adminDir, wt, ['rev-parse', 'HEAD'], git);
  const sha = head.stdout.trim();
  if (head.status !== 0 || sha === baseSha) return { error: 'no_changes' };
  const raw = worktreeGit(adminDir, wt, ['diff', '--raw', '--no-abbrev', `${baseSha}..${sha}`], git);
  if (raw.status !== 0) return { error: 'diff_failed' };
  if (addsGitlink(raw.stdout)) return { error: 'nested_repository' };
  return { sha };
}

async function reviewWorker({ item, profiles, registry, health, now, git, baseSha, runCriticWave, maxWorkers }) {
  const { task, outcome } = item;
  const commit = workerCommit(git, task.worktree, baseSha);
  if (commit.error) return { workerId: task.id, verdict: 'none', error: commit.error };
  const workerProfile = profiles.profiles.get(outcome.profileId) ?? {};
  const workerFamily = workerProfile.family ?? registry.modelFamily(workerProfile.model, workerProfile.harness);
  if (!workerFamily || workerFamily === 'unknown') {
    return { workerId: task.id, verdict: 'none', error: 'unknown_worker_family', reviewed_commit_sha: commit.sha };
  }
  const critic = registry.pickCriticProfile(profiles, workerFamily, { health: health(), now: now() });
  const diffResult = worktreeGit(task.worktree.adminDir, task.worktree.worktreePath, ['diff', `${baseSha}..${commit.sha}`], git);
  if (diffResult.status !== 0) return { workerId: task.id, verdict: 'none', error: 'diff_failed', reviewed_commit_sha: commit.sha };
  const diffText = diffResult.stdout;
  const base = {
    workerId: task.id, branch: task.worktree.branch, baseSha, reviewed_commit_sha: commit.sha, workerFamily,
    ...(diffText.length > MAX_CRITIC_DIFF_CHARS ? { diffTruncated: true, diffChars: diffText.length } : {}),
  };
  if (!critic) return { ...base, verdict: 'none', error: 'no_critic_available' };
  // The critic CLI must not load instruction or settings files the worker committed, so it runs in an
  // empty scratch dir and sees the diff only through the prompt.
  const scratch = mkdtempSync(join(tmpdir(), 'aw-critic-'));
  const criticTask = {
    id: `${task.id}.critic`, name: `${task.name ?? task.id} critic`, description: `Independent cross-family review (not ${workerFamily}) of ${task.id}'s commit ${commit.sha.slice(0, 10)}`, profileId: critic.id, readOnly: true, isolated: true, cwd: scratch, excludeFamily: workerFamily,
    prompt: buildCriticPrompt({ workerId: task.id, branch: base.branch, baseSha, reviewedCommitSha: commit.sha, diff: diffText }),
  };
  let run;
  try {
    [run] = await runCriticWave([criticTask], maxWorkers);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  const finalProfile = profiles.profiles.get(run.profileId) ?? critic;
  // `truncated` is stdout OR stderr hitting the capture cap; either way the final answer may have been cut
  // off, and an earlier message ending in [APPROVED] must not count.
  const outputCut = run.status === 'done' && run.result?.truncated === true;
  return {
    ...base, criticProfileId: run.profileId ?? critic.id, criticFamily: finalProfile.family ?? null,
    verdict: run.status === 'done' && !outputCut ? parseCriticVerdict(run.result?.stdout) : 'none',
    ...(outputCut ? { error: 'critic_output_truncated' } : {}),
    ...(run.status === 'done' ? {} : { error: run.error ?? 'critic_failed' }),
  };
}

// Fails the finished wave-1 tasks when the checkout changed while they ran (see swarm-repo-guard.mjs).
function failReadOnlyViolations(results, before, { git, root, threadId }) {
  // Fail closed both ways: a checkout that cannot be read before or after cannot be shown unchanged.
  const after = before.ok ? repoFingerprint(git, root) : null;
  const paths = !before.ok ? ['(checkout unreadable before the wave)'] : (after.ok ? changedPaths(before, after) : ['(checkout unreadable after the wave)']);
  if (paths.length === 0) return results;
  const detail = !before.ok ? 'checkout unreadable before the wave' : describeViolation(paths);
  return results.map((outcome) => {
    if (outcome.status !== 'done') return outcome;
    updateWorkerState(root, threadId, outcome.id, { status: 'failed', error: 'read_only_violation' });
    return { ...outcome, status: 'failed', error: 'read_only_violation', detail, changedPaths: paths.slice(0, 20) };
  });
}

export async function runSwarm({
  repo, threadId, wave1 = [], wave2 = [], registry, profiles, hardware, critic = true, git = defaultGit,
  guardOptions = {}, timeoutMs = 10 * 60_000, idleTtlMs = DEFAULT_IDLE_TTL_MS, env = process.env,
  healthFile: healthFileOption, now = () => new Date(), runner = runSupervisedWorker,
  freeDisk = (dir) => readFreeDisk(statfsSync, dir), limitProbe = defaultLimitProbe,
}) {
  validateId(threadId);
  [...wave1, ...wave2].forEach((t) => validateTaskId(t.id));
  const adapter = registry ?? await loadDefaultRegistryAdapter();
  const registryProfiles = profiles instanceof Map ? { profiles } : (profiles ?? adapter.loadRegistry?.({ env }));
  if (!registryProfiles) throw new SwarmError('no_profiles', 'pass profiles or a registry adapter with loadRegistry');
  const healthFile = healthFileOption ?? adapter.defaultHealthFile?.(env) ?? null;
  const root = resolve(repo);
  const baseSha = gitOrThrow(git, ['rev-parse', 'HEAD'], root, 'rev_parse_failed');
  const hw = hardware ?? readHardware({ dir: root });
  const conc = computeConcurrency(hw);
  const health = () => (healthFile && adapter.readWorkerHealth?.(healthFile)) || { version: 1, providers: {} };
  writeSwarmState(root, { ...readSwarmState(root, threadId, baseSha), baseSha });
  registerRepoForBoard(root, env);

  // A harness whose read-only mode is enforced by its launch (opencode) is checked in the task's cwd with the
  // worker's own environment before it may take a read-only task. Missing adapter support means refused.
  const verifyReadOnly = (profile, task) => {
    if (!adapter.verifyReadOnly) return { ok: false, reason: 'registry cannot verify read-only enforcement' };
    const launchEnv = adapter.resolveLaunchEnv(profile, env);
    if (!launchEnv.ok) return { ok: false, reason: launchEnv.error };
    return adapter.verifyReadOnly(profile, { cwd: task.cwd ?? root, env: scopedKeyEnv(launchEnv.env, profile, registryProfiles) });
  };
  const waveOptions = { registry: adapter, profiles: registryProfiles, healthFile, health, now, verifyReadOnly };
  const exec = (wave) => makeExecutor({
    repo: root, threadId, wave, registry: adapter, profiles: registryProfiles, guardOptions, timeoutMs, idleTtlMs, env, runner, git, baseSha, limitProbe,
  });
  const resetWorktree = (task) => {
    for (const args of [['reset', '--hard', baseSha], ['clean', '-ffdx']]) {
      const r = worktreeGit(task.worktree.adminDir, task.worktree.worktreePath, args, git);
      if (r.status !== 0) throw new SwarmError('retry_reset_failed', `git ${args[0]} failed: ${r.stderr.trim().slice(0, 300)}`);
    }
  };
  const mark = (tasks, wave) => tasks.forEach((t) => updateWorkerState(root, threadId, validateId(t.id), { ...workerIdentity(t, wave), status: 'queued' }));

  mark(wave1, 1);
  // Only the critic is isolated (it alone runs in an empty scratch dir): a caller's task can never claim it.
  // Wave 1 is read-only in the main checkout: it must come out exactly as it went in.
  const before = wave1.length ? repoFingerprint(git, root) : null;
  const raw1 = await runWave({ ...waveOptions, tasks: wave1.map((t) => ({ ...t, readOnly: true, isolated: false })), maxWorkers: conc.maxWorkers, execute: exec(1) });
  const results1 = before ? failReadOnlyViolations(raw1, before, { git, root, threadId }) : raw1;
  if (!wave2.length) return { baseSha, concurrency: conc, wave1: results1, wave2: [], verdicts: [] };
  if (conc.ramCap === 0 || !conc.diskOk) {
    return { baseSha, concurrency: conc, wave1: results1, wave2: [], verdicts: [], wave2Refused: conc.reasons };
  }

  const { prepared, failures } = prepareWave2(wave2, { repo: root, threadId, baseSha, git, freeDisk, env });
  mark(prepared, 2);
  const results2 = await runWave({ ...waveOptions, tasks: prepared, maxWorkers: conc.maxWorkers, execute: exec(2), beforeRetry: resetWorktree });
  const verdicts = [];
  if (critic) {
    const reviewable = results2.map((outcome, i) => ({ outcome, task: prepared[i] })).filter((x) => x.outcome.status === 'done');
    // Sibling critics share one health entry per profile. Reading health once, before any critic starts, means
    // one critic's failure cools the profile for later runs but cannot starve a sibling of the same wave.
    // A task still sees its own cooldowns (runTask), so its fallback still works. Siblings that all try a profile
    // that is really rate limited each add to its failure streak (longer backoff): the accepted cost.
    const criticHealthSnapshot = health();
    const criticHealth = () => criticHealthSnapshot;
    const runCriticWave = (tasks, maxWorkers) => runWave({ ...waveOptions, health: criticHealth, tasks, maxWorkers, execute: exec(2) });
    const reviewed = await boundedPool(reviewable, conc.maxWorkers, (item) =>
      reviewWorker({ item, profiles: registryProfiles, registry: adapter, health: criticHealth, now, git, baseSha, runCriticWave, maxWorkers: 1 }));
    // The home-level file is what gates a merge; the state copy is display only.
    writeVerdicts(root, threadId, [...readVerdicts(root, threadId, env), ...reviewed], env);
    let state = readSwarmState(root, threadId);
    for (const verdict of reviewed) state = recordCriticVerdict(state, verdict);
    writeSwarmState(root, state);
    verdicts.push(...reviewed);
  }
  return { baseSha, concurrency: conc, wave1: results1, wave2: [...failures, ...results2], verdicts };
}

// ---------------------------------------------------------------- pruning

// Workers are spawned as their own group leaders (pgid == pid), so a stale pid is killed as a group.
async function killStaleGroup(pid) {
  signalKillSync(pid, 'SIGTERM');
  const end = Date.now() + 300;
  while (isGroupAlive(pid) && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  if (isGroupAlive(pid)) signalKillSync(pid, 'SIGKILL');
}

const isTerminal = (s) => ['done', 'failed', 'killed', 'merged', 'empty', 'orphaned'].includes(s);

// Stop dead/idle running workers, then remove worktrees of terminal workers that are clean AND either
// merged into HEAD (status merged: tip differs from the base and is an ancestor of HEAD) or empty (no
// commits; status empty). Everything else with a worktree is marked orphaned and kept: unmerged work is
// never deleted. A running worker with no pid is left alone unless its lastActivityAt is present and
// older than idleTtlMs. Note: a finished-but-unmerged worker is reported as orphaned, so call this after
// the merge step.
export async function pruneSwarm({
  repo, threadId, now = new Date(), idleTtlMs = DEFAULT_IDLE_TTL_MS, isAlive = (pid) => isGroupAlive(pid),
  kill = killStaleGroup, git = defaultGit,
}) {
  const root = resolve(repo);
  const state = readSwarmState(root, threadId);
  const report = { killed: [], removed: [], orphaned: [], errors: [] };
  for (const [id, worker] of Object.entries(state.workers)) {
    if (!isTerminal(worker.status)) {
      const hasPid = Number.isInteger(worker.pid);
      const alive = hasPid && isAlive(worker.pid);
      const lastActivity = Date.parse(worker.lastActivityAt ?? '');
      const idle = Number.isFinite(lastActivity) && now.getTime() - lastActivity > idleTtlMs;
      if (alive && !idle) continue; // healthy and active
      if (!hasPid && !idle) continue; // cannot tell dead from live: leave it alone
      if (alive) { await kill(worker.pid); report.killed.push(id); }
      worker.status = alive ? 'killed' : 'failed';
    }
    if (!worker.worktreePath || worker.status === 'merged' || worker.status === 'empty') continue;
    const outcome = pruneWorktree(root, worker, state.baseSha ?? worker.baseSha, git);
    if (outcome.error) report.errors.push({ id, error: outcome.error });
    worker.status = outcome.status;
    (outcome.status === 'orphaned' ? report.orphaned : report.removed).push(id);
  }
  writeSwarmState(root, state);
  return { ...report, state };
}

function pruneWorktree(root, worker, baseSha, git) {
  const keep = (error) => ({ status: 'orphaned', ...(error ? { error } : {}) });
  // Never trust the worktree's own .git file: the admin dir comes from state and must live under <repo>/.git/worktrees.
  const adminDir = typeof worker.adminDir === 'string' ? trustedAdminDir(root, worker.adminDir) : null;
  if (!adminDir) return keep('untrusted_admin_dir');
  const wg = (args) => worktreeGit(adminDir, worker.worktreePath, args, git);
  const clean = wg(['status', '--porcelain']);
  if (clean.status !== 0 || clean.stdout.trim() || !baseSha) return keep();
  const tip = git(['rev-parse', '--verify', `${worker.branch}^{commit}`], { cwd: root });
  if (tip.status !== 0) return keep();
  let status = 'empty';
  if (tip.stdout.trim() !== baseSha) {
    const merged = git(['merge-base', '--is-ancestor', worker.branch, 'HEAD'], { cwd: root });
    if (merged.status !== 0) return keep();
    status = 'merged';
  }
  const removed = worktreeGit(adminDir, worker.worktreePath, ['worktree', 'remove', worker.worktreePath], git);
  if (removed.status !== 0) return keep(removed.stderr.trim().slice(0, 300));
  git(['branch', '-d', worker.branch], { cwd: root }); // -d refuses unmerged branches; leftover branch is harmless
  return { status };
}
