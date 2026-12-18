#!/usr/bin/env node
// `aw-memory swarm`: run a multi-app worker fleet (scripts/lib/swarm-orchestrator.mjs) over the worker
// profiles in scripts/lib/worker-registry.mjs. Subcommands:
//   hardware                 worker cap from CPU, RAM and disk
//   profiles                 profiles and which are cooling down (no secrets: keys stay in env vars)
//   run --plan <file>        wave 1 read-only, wave 2 in worktrees, cross-family critic per commit
//   status --thread <id>     the thread's swarm-state.json
//   check-merge --thread <id> --worker <id>   may this worker's branch merge?
//   prune --thread <id>      stop idle workers, remove merged clean worktrees, keep the rest as orphaned
// The plan file is untrusted input: it is validated before anything runs.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { providerAvailability } from '../packages/mnema/lib/memory/ai-health.mjs';
import {
  checkMergeAllowed, computeConcurrency, pruneSwarm, readHardware, readSwarmState, readVerdicts, runSwarm, validateId, validateTaskId,
} from './lib/swarm-orchestrator.mjs';
import { ensureBoard } from './lib/swarm-board-server.mjs';
import * as registry from './lib/worker-registry.mjs';
import { litellmPricesFile, loadPriceTable, refreshLitellmPrices } from './lib/model-prices.mjs';

const USAGE = [
  'Usage: aw-memory swarm <command> [options]',
  '  aw-memory swarm hardware|profiles|prices|run|status|check-merge|prune',
  '  hardware [--json]',
  '  profiles [--json]',
  '  prices [--refresh] [--json]   show or refresh the cached LiteLLM price file (API-billed workers only)',
  '  run --plan <file> (tasks name a profileId or a tier: deep|standard|fast; profileId wins) [--thread <id>] [--repo <dir>] [--no-critic] [--no-board] [--json]',
  '  status --thread <id> [--repo <dir>] [--json]',
  '  check-merge --thread <id> --worker <id> [--repo <dir>] [--json]',
  '  prune --thread <id> [--repo <dir>] [--json]',
].join('\n');

export const MAX_TASKS_PER_WAVE = 16;
export const MAX_PROMPT_CHARS = 100_000;
export const MAX_NAME_CHARS = 60;
export const MAX_DESCRIPTION_CHARS = 300;

export class UsageError extends Error {}

const VALUE_FLAGS = new Set(['--plan', '--thread', '--worker', '--repo']);
const BOOLEAN_FLAGS = new Set(['--json', '--no-critic', '--no-board', '--refresh']);

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (VALUE_FLAGS.has(arg)) {
      if (rest[i + 1] === undefined || rest[i + 1].startsWith('--')) throw new UsageError(`${arg} needs a value`);
      flags[arg] = rest[(i += 1)];
    } else if (BOOLEAN_FLAGS.has(arg)) {
      flags[arg] = true;
    } else {
      throw new UsageError(`unknown option: ${arg}`);
    }
  }
  return { command, flags };
}

// Validates a plan object: { threadId?, wave1?: [task], wave2?: [task] }, task = { id, prompt, profileId | tier, name?, description? } (profileId wins when both are given).
// Returns { threadId, wave1, wave2 } with only the known fields; throws UsageError naming the problem.
export function validatePlan(plan, { threadId: threadOverride } = {}) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) throw new UsageError('plan must be a JSON object');
  const threadId = threadOverride ?? plan.threadId;
  if (typeof threadId !== 'string') throw new UsageError('plan needs a threadId (or pass --thread)');
  checkId(threadId, 'threadId');
  const seen = new Set();
  const wave = (name) => {
    const tasks = plan[name] ?? [];
    if (!Array.isArray(tasks)) throw new UsageError(`${name} must be an array`);
    if (tasks.length > MAX_TASKS_PER_WAVE) throw new UsageError(`${name} has ${tasks.length} tasks; at most ${MAX_TASKS_PER_WAVE}`);
    return tasks.map((task, index) => {
      const where = `${name}[${index}]`;
      if (!task || typeof task !== 'object' || Array.isArray(task)) throw new UsageError(`${where} must be an object`);
      checkTaskId(task.id, `${where}.id`);
      if (seen.has(task.id)) throw new UsageError(`${where}.id ${task.id} is used twice`);
      seen.add(task.id);
      if (typeof task.prompt !== 'string' || task.prompt.trim() === '') throw new UsageError(`${where}.prompt must be a non-empty string`);
      if (task.prompt.length > MAX_PROMPT_CHARS) throw new UsageError(`${where}.prompt is longer than ${MAX_PROMPT_CHARS} characters`);
      if (task.profileId !== undefined && (typeof task.profileId !== 'string' || task.profileId === '')) throw new UsageError(`${where}.profileId must be a profile id`);
      if (task.tier !== undefined && !registry.TIERS.includes(task.tier)) throw new UsageError(`${where}.tier must be one of ${registry.TIERS.join(', ')}`);
      if (task.profileId === undefined && task.tier === undefined) throw new UsageError(`${where}.profileId must be a profile id (or give a tier)`);
      const taskName = optionalText(task.name, `${where}.name`, MAX_NAME_CHARS);
      const description = optionalText(task.description, `${where}.description`, MAX_DESCRIPTION_CHARS);
      return { id: task.id, prompt: task.prompt, ...(task.profileId !== undefined ? { profileId: task.profileId } : {}), ...(task.tier !== undefined ? { tier: task.tier } : {}), ...(taskName ? { name: taskName } : {}), ...(description ? { description } : {}) };
    });
  };
  const wave1 = wave('wave1');
  const wave2 = wave('wave2');
  if (wave1.length + wave2.length === 0) throw new UsageError('plan has no tasks');
  return { threadId, wave1, wave2 };
}

// Optional display text for the board: a short string, shown as text only.
function optionalText(value, label, max) {
  if (value === undefined) return null;
  if (typeof value !== 'string' || value.length > max) throw new UsageError(`${label} must be a string of at most ${max} characters`);
  return value.trim() || null;
}

function checkTaskId(id, label) {
  try {
    validateTaskId(id);
  } catch {
    throw new UsageError(`${label} must match [A-Za-z0-9._-], at most 56 characters, without "..", and not end in ".critic"`);
  }
}

function checkId(id, label) {
  try {
    validateId(id);
  } catch {
    throw new UsageError(`${label} must match [A-Za-z0-9._-], at most 64 characters, without ".."`);
  }
}

function requireFlag(flags, name) {
  if (flags[name] === undefined) throw new UsageError(`${name} is required`);
  return flags[name];
}

function readPlanFile(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    throw new UsageError(`cannot read plan ${path}: ${error.code ?? error.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new UsageError(`plan ${path} is not valid JSON: ${error.message}`);
  }
}

// Each capability as 'default' (the harness's own), 'enforced' (the launch enforces it and the swarm verifies
// that before use) or 'attested' (the profile's author vouches for it); an absent key is not granted.
function describeCapabilities(profile) {
  const out = {};
  for (const key of registry.CAPABILITIES) {
    if (profile[key] !== true) { out[key] = false; continue; }
    out[key] = profile.attest?.[key] ? 'attested' : (profile.harness === 'opencode' ? 'enforced' : 'default');
  }
  return { ...out, ...(profile.critic ? { critic: true } : {}) };
}

// Profiles as shown to a person: never a key, never a full relay URL (base_url_id only).
export function describeProfiles({ env, now = new Date() } = {}) {
  const { profiles, errors } = registry.loadRegistry({ env });
  const health = registry.readWorkerHealth(registry.defaultHealthFile(env));
  const rows = [...profiles.values()].map((profile) => {
    const status = providerAvailability(health, profile.healthKey, now);
    return {
      id: profile.id, kind: profile.kind, harness: profile.harness, model: profile.model ?? null, family: profile.family,
      tier: profile.tier ?? null, capabilities: describeCapabilities(profile),
      ...(profile.harness === 'opencode' && profile.sandboxedWriter ? { warning: 'attested opencode writer runs with --auto: it can write outside its worktree, including the verdict store' } : {}),
      ...(profile.baseUrl ? { base_url_id: profile.healthKey.split(':').slice(1).join(':') } : {}),
      ...(profile.apiKeyEnv ? { apiKeyEnv: profile.apiKeyEnv } : {}),
      fallbackProfileIds: profile.fallbackProfileIds,
      available: status.available, ...(status.available ? {} : { until: status.until, class: status.class }),
    };
  });
  return { profiles: rows, errors };
}

function latestVerdict(verdicts, workerId) {
  return [...verdicts].reverse().find((v) => v.workerId === workerId) ?? null;
}

// Starts (or reuses) the live board and prints its URL to stderr. Never blocks or fails the run.
async function announceBoard({ flags, env, stderr }) {
  if (flags['--no-board'] || env.AW_SWARM_BOARD === 'off') return;
  const board = await ensureBoard({ env });
  stderr.write(board.error ? `aw-memory swarm: board unavailable: ${board.error}\n` : `aw-memory swarm: board ${board.url}\n`);
}

async function dispatch({ command, flags }, { env, cwd, stderr }) {
  const repo = resolve(cwd, flags['--repo'] ?? '.');
  if (command === 'hardware') {
    const hardware = readHardware({ dir: repo });
    return { ...hardware, ...computeConcurrency(hardware) };
  }
  if (command === 'profiles') return describeProfiles({ env });
  if (command === 'prices') {
    if (flags['--refresh']) return { refreshed: await refreshLitellmPrices({ env }) };
    const file = litellmPricesFile(env);
    return { file, cached: existsSync(file), models: Object.keys(loadPriceTable(env)).length };
  }
  if (command === 'run') {
    const plan = validatePlan(readPlanFile(resolve(cwd, requireFlag(flags, '--plan'))), { threadId: flags['--thread'] });
    await announceBoard({ flags, env, stderr });
    return runSwarm({ repo, ...plan, env, critic: !flags['--no-critic'] });
  }
  const threadId = requireFlag(flags, '--thread');
  checkId(threadId, '--thread');
  if (command === 'status') return readSwarmState(repo, threadId);
  if (command === 'prune') return pruneSwarm({ repo, threadId });
  if (command === 'check-merge') {
    const workerId = requireFlag(flags, '--worker');
    checkId(workerId, '--worker');
    // Gate ONLY on the home-level verdict store: swarm-state.json is repo-writable and display-only.
    const verdict = latestVerdict(readVerdicts(repo, threadId, env), workerId);
    if (!verdict) return { ok: false, reason: 'no_verdict' };
    return checkMergeAllowed({ repo, verdict, workerFamily: verdict.workerFamily });
  }
  throw new UsageError(command ? `unknown command: ${command}` : 'a command is required');
}

function capabilityText(capabilities) {
  const granted = Object.entries(capabilities).filter(([, value]) => value).map(([key, value]) => (value === true ? key : `${key}(${value})`));
  return granted.length ? granted.join(',') : 'no capabilities';
}

function summaryLine(command, result) {
  if (command === 'hardware') return `workers ${result.maxWorkers} (cpu ${result.cpuCap}, ram ${result.ramCap}), disk ${result.diskOk ? 'ok' : 'below 5 GiB'}`;
  if (command === 'profiles') return result.profiles.map((p) => `${p.id} [${p.harness}/${p.family}/${p.tier ?? 'no tier'}] ${capabilityText(p.capabilities)}${p.warning ? ` WARNING: ${p.warning}` : ''} ${p.available ? 'available' : `cooling down until ${p.until} (${p.class})`}`).join('\n');
  if (command === 'check-merge') return result.ok ? 'merge allowed' : `merge refused: ${result.reason}`;
  return JSON.stringify(result, null, 2);
}

// `run` exit rule: 0 only when every task finished `done`. Any failed, killed or refused task (including a
// wave 2 the concurrency check refused) makes it 1, so automation never reads a partly or fully failed run as success.
export function runExitCode(result) {
  const outcomes = [...(result?.wave1 ?? []), ...(result?.wave2 ?? [])];
  return outcomes.some((outcome) => outcome?.status !== 'done') || result?.wave2Refused ? 1 : 0;
}

// Returns the exit code: 0 done, 1 refused or failed (run: any task not done), 2 usage error.
export async function main(argv, { env = process.env, cwd = process.cwd(), stdout = process.stdout, stderr = process.stderr } = {}) {
  let parsed;
  try {
    parsed = parseArgs(argv);
    if (!parsed.command || parsed.command === '--help' || parsed.command === 'help') {
      stdout.write(`${USAGE}\n`);
      return parsed.command ? 0 : 2;
    }
    const result = await dispatch(parsed, { env, cwd, stderr });
    stdout.write(`${parsed.flags['--json'] ? JSON.stringify(result, null, 2) : summaryLine(parsed.command, result)}\n`);
    if (parsed.command === 'check-merge' && !result.ok) return 1;
    if (parsed.command === 'run') return runExitCode(result);
    return 0;
  } catch (error) {
    if (error instanceof UsageError) {
      stderr.write(`aw-memory swarm: ${error.message}\n${USAGE}\n`);
      return 2;
    }
    stderr.write(`aw-memory swarm: ${error.code ? `${error.code}: ` : ''}${error.message}\n`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await main(process.argv.slice(2));
}
