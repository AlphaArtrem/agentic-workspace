// Worker profiles for multi-app swarms: which CLI runs a task, with which model,
// through which endpoint, and who takes over when it is rate limited.
//
// - A profile names an environment variable that holds the API key. The key
//   itself is never stored, logged, or put in an error message.
// - User profiles come from a JSON file that is untrusted input: bad entries are
//   skipped and reported, never thrown.
// - Health (cooldown after quota/auth/repeated failures) lives in one
//   machine-wide file with the same shape as mnema's ai-health.json, using
//   mnema's pure helpers for classification, reset times and backoff.
//
// VM guard and rtk: scripts/lib/vm-guard.mjs, scripts/aw-vm-guard-hook.mjs and
// scripts/lib/rtk-wiring.mjs read no environment variable that disables them
// (checked 2026-12-16), so there is nothing real to strip. resolveLaunchEnv
// still deletes a few defensive names so a future switch cannot leak into a
// worker, and never adds MNEMA_HOOKS_DISABLED.
import { TIERS } from './model-tiers.mjs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  backoffCooldownMinutes, baseUrlId, classifyAiFailure, failureReason, failureStreak, isRateLimited,
  providerAvailability, resolveUntil, shortReason, untilIso, STREAK_WINDOW_MINUTES, UNAVAILABLE_CLASSES, FAILING_STREAK,
} from '../../packages/mnema/lib/memory/ai-health.mjs';

export const WORKER_PROFILE_SCHEMA = 'aw.worker-profile.v1';
export const HARNESSES = Object.freeze(['claude', 'codex', 'agy', 'cursor', 'copilot', 'opencode']);
export const MODEL_FAMILIES = Object.freeze(['claude', 'openai', 'gemini', 'local', 'unknown']);
export { TIERS };
const KINDS = Object.freeze(['native', 'anthropic-relay', 'openai-local']);

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const ENV_NAME_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/;
// A model name ends up in argv: no leading dash, no whitespace or shell syntax.
const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/;
const SECRET_KEY = /key|token|secret|password|auth/i;
const MAX_FALLBACKS = 8;
const MAX_USER_PROFILES = 64;
const MAX_ARGV_PROMPT_CHARS = 100_000;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
// Harnesses that route to whichever model they pick (copilot `auto`, cursor, opencode providers): with no
// explicit model the family is unknowable, so a profile there is never a cross-family reviewer.
const ROUTER_HARNESSES = new Set(['cursor', 'copilot', 'opencode']);
const isAutoModel = (model) => model === null || /^auto$/i.test(model);
const HARNESS_FAMILY = Object.freeze({ claude: 'claude', codex: 'openai', agy: 'gemini' });
// Names that would disable a guard if one ever read them. Defensive only.
const GUARD_DISABLE_VARS = Object.freeze(['AW_VM_GUARD_DISABLED', 'AW_VM_GUARD_OFF', 'AW_RTK_DISABLED', 'AW_RTK_OFF', 'RTK_DISABLED']);

// ---------------------------------------------------------------------------
// Model family

export function modelFamily(model, harness) {
  const name = typeof model === 'string' ? model.toLowerCase() : '';
  if (/claude|opus|sonnet|haiku|fable/.test(name)) return 'claude';
  if (/gpt|codex|^o\d|openai/.test(name)) return 'openai';
  if (/gemini/.test(name)) return 'gemini';
  if (/qwen|glm|llama|mistral|deepseek|kimi|mlx|gemma|phi/.test(name)) return 'local';
  return HARNESS_FAMILY[harness] ?? 'unknown';
}

// ---------------------------------------------------------------------------
// Native profiles

const DEFAULT_FALLBACKS = Object.freeze({
  claude: ['codex', 'agy'],
  codex: ['claude', 'agy'],
  agy: ['claude', 'codex'],
  cursor: ['claude', 'codex'],
  copilot: ['claude', 'codex'],
  opencode: ['claude', 'codex'],
});

// What a profile may be trusted with. Each is a boolean on the profile; the defaults below come from the
// harness and a user profile may change them (see capabilityFields).
// - readOnly: may run a read-only task (a Wave 1 reviewer or the critic).
// - sandboxedReader: its read-only mode is a real sandbox, so it may read in the main repo (Wave 1).
// - sandboxedWriter: confines a writer to its cwd. Wave-2 writers are limited to these because verdicts
//   live outside the repo only against confined writers (claude acceptEdits with no Bash; codex workspace-write).
export const CAPABILITIES = Object.freeze(['readOnly', 'sandboxedReader', 'sandboxedWriter']);
const CONFINING_HARNESSES = new Set(['claude', 'codex']);
const HARNESS_CAPABILITIES = (harness) => ({
  readOnly: harness !== 'opencode', // the others take a read-only flag; opencode's is enforced only when asked for
  sandboxedReader: CONFINING_HARNESSES.has(harness),
  sandboxedWriter: CONFINING_HARNESSES.has(harness),
});
// Capabilities beyond the defaults that the launch command itself enforces (and the swarm verifies before
// use), so a profile may declare them without attesting. Anything else raised above its default is only
// the user's word and needs `attest`.
const LAUNCH_ENFORCED = Object.freeze({ opencode: ['readOnly', 'sandboxedReader'] });

export const NATIVE_PROFILES = Object.freeze(Object.fromEntries(HARNESSES.map((harness) => [harness, Object.freeze({
  id: harness,
  kind: 'native',
  harness,
  model: null,
  family: modelFamily(null, harness),
  healthKey: harness,
  ...HARNESS_CAPABILITIES(harness),
  fallbackProfileIds: Object.freeze([...DEFAULT_FALLBACKS[harness]]),
})])));

// ---------------------------------------------------------------------------
// Validation (untrusted input)

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Parses a base URL; returns { url, loopback } or { error }. Errors never echo
// the URL, which may carry credentials.
function checkBaseUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') return { error: 'baseUrl must be a non-empty string' };
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return { error: 'baseUrl is not a valid URL' };
  }
  if (url.username || url.password) return { error: 'baseUrl must not contain credentials' };
  const loopback = LOOPBACK_HOSTS.has(url.hostname);
  if (url.protocol === 'http:' && !loopback) return { error: 'baseUrl must use https unless it is loopback' };
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { error: 'baseUrl must be http(s)' };
  return { url, loopback };
}

function checkFallbacks(value, id, errors) {
  if (value === undefined) return null;
  if (!Array.isArray(value)) {
    errors.push('fallbackProfileIds must be an array');
    return null;
  }
  if (value.length > MAX_FALLBACKS) errors.push(`fallbackProfileIds has more than ${MAX_FALLBACKS} entries`);
  for (const item of value) {
    if (typeof item !== 'string' || !ID_PATTERN.test(item)) errors.push('fallbackProfileIds contains an invalid id');
    else if (item === id) errors.push('fallbackProfileIds must not contain the profile itself');
  }
  return value;
}

function checkKindFields(kind, raw, errors) {
  const out = {};
  const wantsUrl = kind === 'anthropic-relay' || kind === 'openai-local';
  if (raw.baseUrl !== undefined && !wantsUrl) errors.push('baseUrl is only valid for relay and local profiles');
  if (raw.apiKeyEnv !== undefined) {
    if (typeof raw.apiKeyEnv !== 'string' || !ENV_NAME_PATTERN.test(raw.apiKeyEnv)) errors.push('apiKeyEnv must be an upper-case environment variable name');
    else out.apiKeyEnv = raw.apiKeyEnv;
  }
  if (kind === 'anthropic-relay' && raw.apiKeyEnv === undefined) errors.push('anthropic-relay requires apiKeyEnv');
  if (wantsUrl) {
    if (raw.baseUrl === undefined) errors.push(`${kind} requires baseUrl`);
    else {
      const checked = checkBaseUrl(raw.baseUrl);
      if (checked.error) errors.push(checked.error);
      else if (kind === 'openai-local' && !checked.loopback) errors.push('openai-local requires a loopback baseUrl');
      else out.baseUrl = raw.baseUrl.trim();
    }
  }
  if (kind === 'anthropic-relay' && raw.harness !== 'claude') errors.push("anthropic-relay requires harness 'claude'");
  if (kind === 'openai-local' && raw.harness !== 'codex') errors.push("openai-local requires harness 'codex'");
  return out;
}

// Resolves the three capability booleans: harness default, overridden by the profile. Lowering is always
// allowed. Raising one above its default needs launch enforcement (LAUNCH_ENFORCED) or an explicit
// `attest: { <capability>: true }`, which says "I vouch for this" and is shown as attested by `swarm profiles`.
function capabilityFields(raw, errors) {
  const defaults = HARNESS_CAPABILITIES(raw.harness);
  const out = {};
  const attestRaw = raw.attest;
  if (attestRaw !== undefined && !isPlainObject(attestRaw)) errors.push('attest must be an object of capability booleans');
  const attest = isPlainObject(attestRaw) ? attestRaw : {};
  for (const key of Object.keys(attest)) {
    if (!CAPABILITIES.includes(key)) errors.push(`attest.${key} is not a capability (${CAPABILITIES.join(', ')})`);
    else if (typeof attest[key] !== 'boolean') errors.push(`attest.${key} must be true or false`);
  }
  for (const key of CAPABILITIES) {
    if (raw[key] !== undefined && typeof raw[key] !== 'boolean') errors.push(`${key} must be true or false`);
    // Dropping readOnly also drops the sandboxed-reader default, which cannot exist without it.
    out[key] = typeof raw[key] === 'boolean' ? raw[key] : defaults[key] && !(key === 'sandboxedReader' && out.readOnly === false);
    const raised = out[key] && !defaults[key];
    const enforced = (LAUNCH_ENFORCED[raw.harness] ?? []).includes(key);
    if (raised && !enforced && attest[key] !== true) {
      errors.push(`${key} on harness ${raw.harness} cannot be enforced by the launch: set attest.${key} to true to declare it yourself`);
    }
    if (attest[key] === true && !raised) errors.push(`attest.${key} is only for a capability raised above the ${raw.harness} default`);
  }
  if (out.sandboxedReader && !out.readOnly) errors.push('sandboxedReader requires readOnly');
  if (raw.critic !== undefined && typeof raw.critic !== 'boolean') errors.push('critic must be true or false');
  if (raw.critic === true && !out.readOnly) errors.push('critic requires readOnly');
  const attested = CAPABILITIES.filter((key) => attest[key] === true);
  return { ...out, ...(raw.critic === true ? { critic: true } : {}), ...(attested.length ? { attest: Object.fromEntries(attested.map((key) => [key, true])) } : {}) };
}

// Returns { ok, profile?, errors[] }. Never throws.
export function validateProfile(raw) {
  if (!isPlainObject(raw)) return { ok: false, errors: ['profile must be an object'] };
  const errors = [];
  // healthKey is derived below, so a supplied one is ignored, not a secret.
  for (const key of Object.keys(raw)) {
    if (key !== 'apiKeyEnv' && key !== 'healthKey' && SECRET_KEY.test(key)) errors.push(`field "${key}" is not allowed: secrets are never stored`);
  }
  const id = raw.id;
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) errors.push('id must match /^[a-z0-9][a-z0-9._-]{0,63}$/');
  if (!HARNESSES.includes(raw.harness)) errors.push(`harness must be one of ${HARNESSES.join(', ')}`);
  const kind = raw.kind ?? 'native';
  if (!KINDS.includes(kind)) errors.push(`kind must be one of ${KINDS.join(', ')}`);
  const model = raw.model ?? null;
  if (model !== null && (typeof model !== 'string' || !MODEL_PATTERN.test(model))) errors.push('model must be null or a plain model name');
  if (raw.family !== undefined && !MODEL_FAMILIES.includes(raw.family)) errors.push(`family must be one of ${MODEL_FAMILIES.join(', ')}`);
  if (raw.tier !== undefined && !TIERS.includes(raw.tier)) errors.push(`tier must be one of ${TIERS.join(', ')}`);
  const fallbacks = checkFallbacks(raw.fallbackProfileIds, id, errors);
  const extra = KINDS.includes(kind) ? checkKindFields(kind, raw, errors) : {};
  const capabilities = HARNESSES.includes(raw.harness) ? capabilityFields(raw, errors) : {};
  if (errors.length > 0) return { ok: false, errors };

  const profile = {
    id,
    kind,
    harness: raw.harness,
    model,
    // A declared family is ignored on a router with no explicit model: it could route to the writer's family.
    family: ROUTER_HARNESSES.has(raw.harness) && isAutoModel(model) ? 'unknown' : (raw.family ?? modelFamily(model, raw.harness)),
    ...(raw.tier !== undefined ? { tier: raw.tier } : {}),
    ...extra,
    ...capabilities,
    healthKey: kind === 'native' ? id : `${kind === 'anthropic-relay' ? 'relay' : 'local'}:${baseUrlId(extra.baseUrl)}`,
    fallbackProfileIds: [...(fallbacks ?? (kind === 'native' ? DEFAULT_FALLBACKS[raw.harness]?.filter((item) => item !== id) ?? [] : []))],
  };
  return { ok: true, profile, errors: [] };
}

// ---------------------------------------------------------------------------
// Registry

export function defaultProfilesFile(env = process.env) {
  return env.AW_WORKER_PROFILES || join(homedir(), '.aw-memory', 'worker-profiles.json');
}

function readUserProfiles(file, errors) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') errors.push(`cannot read profiles file: ${error.code ?? 'error'}`);
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    errors.push('profiles file is not valid JSON');
    return [];
  }
  if (!isPlainObject(parsed) || parsed.version !== 1 || !Array.isArray(parsed.profiles)) {
    errors.push('profiles file must be { "version": 1, "profiles": [...] }');
    return [];
  }
  if (parsed.profiles.length > MAX_USER_PROFILES) errors.push(`profiles file has more than ${MAX_USER_PROFILES} profiles; extra ones ignored`);
  return parsed.profiles.slice(0, MAX_USER_PROFILES);
}

// Natives plus valid user profiles; a user profile with a native id overrides it.
export function loadRegistry({ file, env = process.env } = {}) {
  const errors = [];
  const profiles = new Map(Object.entries(NATIVE_PROFILES));
  const seen = new Set();
  readUserProfiles(file ?? defaultProfilesFile(env), errors).forEach((raw, index) => {
    const result = validateProfile(raw);
    if (!result.ok) {
      errors.push(`profile #${index + 1}: ${result.errors.join('; ')}`);
      return;
    }
    if (seen.has(result.profile.id)) {
      errors.push(`profile #${index + 1}: duplicate id "${result.profile.id}"`);
      return;
    }
    seen.add(result.profile.id);
    profiles.set(result.profile.id, Object.freeze(result.profile));
  });
  return { profiles, errors };
}

// ---------------------------------------------------------------------------
// Launch environment and command line

// The child's environment. Names the variable, never its value, on failure.
export function resolveLaunchEnv(profile, env = process.env) {
  const out = { ...env };
  for (const name of GUARD_DISABLE_VARS) delete out[name];
  if (profile.kind === 'anthropic-relay' || profile.kind === 'openai-local') {
    const value = profile.apiKeyEnv ? env[profile.apiKeyEnv] : undefined;
    const present = typeof value === 'string' && value !== '';
    if (profile.kind === 'anthropic-relay') {
      if (!present) return { ok: false, error: `missing_api_key: environment variable ${profile.apiKeyEnv} is not set` };
      out.ANTHROPIC_BASE_URL = profile.baseUrl;
      out.ANTHROPIC_AUTH_TOKEN = value;
      // Relay requests must never fall back to a direct Anthropic key.
      delete out.ANTHROPIC_API_KEY;
    } else if (present) {
      out.AW_LOCAL_API_KEY = value;
    } else if (profile.apiKeyEnv) {
      delete out.AW_LOCAL_API_KEY;
    }
  }
  out.AW_SWARM_WORKER = '1';
  return { ok: true, env: out };
}

const BINARIES = Object.freeze({ claude: 'claude', codex: 'codex', agy: 'agy', cursor: 'cursor-agent', copilot: 'copilot', opencode: 'opencode' });

function modelArgs(flag, profile) {
  return profile.model ? [flag, profile.model] : [];
}

// `live` asks for the streaming output the board's live transcript reads (claude: stream-json lines as
// they happen; agy: stream-json). Without it the output is the single JSON envelope other callers parse.
function claudeLaunch(profile, { readOnly, live }) {
  const args = ['-p', '--output-format', live ? 'stream-json' : 'json', ...(live ? ['--verbose'] : []), ...modelArgs('--model', profile)];
  // No Bash in any mode: a user or repo allow rule must not give a worker a shell.
  args.push(...(readOnly
    ? ['--tools', 'Read,Grep,Glob', '--permission-mode', 'plan']
    : ['--tools', 'Read,Grep,Glob,Edit,Write,MultiEdit,NotebookEdit', '--permission-mode', 'acceptEdits']));
  return { args, stdin: true };
}

function codexLaunch(profile, { cwd, readOnly, outputFile }) {
  const args = ['exec', '--json', '--skip-git-repo-check', '-C', cwd, ...modelArgs('-m', profile), '-s', readOnly ? 'read-only' : 'workspace-write'];
  if (profile.kind === 'openai-local') {
    // UNVERIFIED: codex 0.177.4 help marks -c deprecated and does not list these provider keys.
    args.push('-c', 'model_provider="aw_local"', '-c', 'model_providers.aw_local.name="aw_local"',
      '-c', `model_providers.aw_local.base_url=${JSON.stringify(profile.baseUrl)}`);
    // The key itself only ever travels in the child env (resolveLaunchEnv); codex is told the variable's name.
    if (profile.apiKeyEnv) args.push('-c', 'model_providers.aw_local.env_key="AW_LOCAL_API_KEY"');
  }
  if (outputFile) args.push('-o', outputFile);
  args.push('-');
  return { args, stdin: true };
}

const ARGV_BUILDERS = Object.freeze({
  agy: (profile, { readOnly, live }, prompt) => ['-p', prompt, '--output-format', live ? 'stream-json' : 'json', ...modelArgs('--model', profile), '--mode', readOnly ? 'plan' : 'accept-edits'],
  // A read-only cursor-agent in a new folder stops at its Workspace Trust prompt (exit 1). Only an isolated
  // run (the critic's empty scratch dir, nothing to trust) passes --trust; writers already pass --force.
  cursor: (profile, { cwd, readOnly, isolated }, prompt) => ['-p', prompt, '--output-format', 'json', '--workspace', cwd, ...modelArgs('--model', profile),
    ...(readOnly ? ['--mode', 'plan', ...(isolated ? ['--trust'] : [])] : ['--force'])],
  // A pre-assigned session id tells the board which events.jsonl under ~/.copilot/session-state is this worker's.
  copilot: (profile, { cwd, readOnly, sessionId }, prompt) => ['-p', prompt, '--output-format', 'json', '-C', cwd, ...modelArgs('--model', profile), '--no-ask-user',
    ...(sessionId ? ['--session-id', sessionId] : []),
    ...(readOnly ? ['--deny-tool', 'write', '--deny-tool', 'shell'] : ['--allow-all-tools'])],
  // Read-only: a private server (--standalone, so the inline config below is honoured) and the deny-by-default
  // agent from opencodeReadOnly(); never --auto. opencode's own `plan` agent is NOT read-only (it allows shell).
  // `--` keeps a prompt starting with a dash positional.
  opencode: (profile, { readOnly }, prompt) => ['run', ...(readOnly ? ['--standalone'] : []), '--format', 'json', ...modelArgs('-m', profile),
    ...(readOnly ? ['--agent', opencodeReadOnly().agent] : ['--auto']), '--', prompt],
});

// { bin, args, stdin, cwd }. Never passes flags that skip user settings or hooks
// (claude --bare/--setting-sources/--restricted, codex --ignore-user-config/--ignore-rules).
export function buildWorkerLaunch(profile, { prompt, cwd, readOnly = true, isolated = false, outputFile, live = false, sessionId } = {}) {
  if (typeof prompt !== 'string' || prompt === '') throw new Error('prompt_required');
  if (typeof cwd !== 'string' || cwd === '') throw new Error('cwd_required');
  const options = { cwd, readOnly: readOnly !== false, isolated: isolated === true, outputFile, live: live === true, sessionId };
  const bin = BINARIES[profile.harness];
  if (!bin) throw new Error(`unknown_harness: ${profile.harness}`);
  if (profile.harness === 'claude') return { bin, ...withStdin(claudeLaunch(profile, options), prompt), cwd };
  if (profile.harness === 'codex') return { bin, ...withStdin(codexLaunch(profile, options), prompt), cwd };
  if (prompt.length > MAX_ARGV_PROMPT_CHARS) throw new Error('prompt_too_long');
  // A prompt that starts with '-' could parse as a flag when it is the value of -p.
  const argvPrompt = profile.harness !== 'opencode' && prompt.trimStart().startsWith('-') ? `Task: ${prompt}` : prompt;
  const launch = { bin, args: ARGV_BUILDERS[profile.harness](profile, options, argvPrompt), stdin: null, cwd };
  // Extra environment the launch needs (the runner merges it over the worker's environment).
  if (profile.harness === 'opencode' && options.readOnly) launch.env = { OPENCODE_CONFIG_CONTENT: opencodeReadOnly().content };
  return launch;
}

// ---------------------------------------------------------------------------
// opencode read-only enforcement
//
// A deny-by-default agent injected through OPENCODE_CONFIG_CONTENT: everything is denied except reading
// (read, glob, grep, list), `.env` files stay unreadable and nothing outside the workspace is touched.
// The agent name carries a hash of its definition, so a user or project agent cannot shadow it by name.
// Verified, not trusted: verifyOpencodeReadOnly asks opencode for the agent's effective permissions in the
// launch's own cwd and environment (user, project and .opencode config all merge into it) before any read-only run.
const OPENCODE_READ_ACTIONS = new Set(['read', 'glob', 'grep', 'list']);
let opencodeReadOnlyCache = null;

export function opencodeReadOnly() {
  if (opencodeReadOnlyCache) return opencodeReadOnlyCache;
  const permission = {
    '*': 'deny',
    read: { '*': 'allow', '*.env': 'deny', '*.env.*': 'deny', '*.env.example': 'allow' },
    glob: 'allow', grep: 'allow', list: 'allow', external_directory: 'deny',
  };
  const agent = { mode: 'primary', description: 'AW read-only worker', permission };
  const hash = createHash('sha256').update(JSON.stringify(agent)).digest('hex').slice(0, 8);
  const name = `aw-readonly-${hash}`;
  opencodeReadOnlyCache = Object.freeze({ agent: name, content: JSON.stringify({ agent: { [name]: agent } }) });
  return opencodeReadOnlyCache;
}

// Pure check of `opencode debug agents` JSON. Rules are ordered and the last match wins, so everything
// after the last `*` deny must itself be a deny or a read-type allow, and `.env` reads must be denied last.
export function checkOpencodeReadOnlyAgents(agents, agentId) {
  const agent = Array.isArray(agents) ? agents.find((item) => item?.id === agentId) : null;
  if (!agent || !Array.isArray(agent.permissions)) return { ok: false, reason: `agent ${agentId} not found in opencode's agent list` };
  const rules = agent.permissions;
  let last = -1;
  rules.forEach((rule, index) => { if (rule?.action === '*' && rule?.resource === '*' && rule?.effect === 'deny') last = index; });
  if (last < 0) return { ok: false, reason: 'agent has no final deny-everything rule' };
  const after = rules.slice(last + 1);
  const loose = after.find((rule) => rule?.effect !== 'deny' && !OPENCODE_READ_ACTIONS.has(rule?.action));
  if (loose) return { ok: false, reason: `agent permits ${String(loose.effect)} on "${String(loose.action)}"` };
  // `.env` secrets: the last rule touching each .env pattern must deny.
  for (const pattern of ['*.env', '*.env.*']) {
    const touching = rules.filter((rule) => rule?.action === 'read' && rule?.resource === pattern);
    const readAll = rules.map((rule, index) => (rule?.action === 'read' && rule?.resource === '*' && rule?.effect !== 'deny' ? index : -1)).filter((i) => i >= 0).at(-1) ?? -1;
    const lastIndex = rules.lastIndexOf(touching.at(-1));
    if (touching.length === 0 || touching.at(-1).effect !== 'deny' || lastIndex < readAll) return { ok: false, reason: `agent can read ${pattern} files` };
  }
  return { ok: true };
}

const opencodeVerdicts = new Map();

// Runs `opencode debug agents --standalone` with the launch's cwd and environment and checks the agent. Fails
// closed (ok:false with a reason) on a missing binary, a timeout or unparsable output. Cached per cwd and
// OPENCODE_*/HOME environment for the life of the process.
export function verifyOpencodeReadOnly({ cwd, env = process.env, run = spawnSync } = {}) {
  const { agent, content } = opencodeReadOnly();
  const runEnv = { ...env, OPENCODE_CONFIG_CONTENT: content };
  const keyParts = Object.entries(runEnv).filter(([name]) => name.startsWith('OPENCODE_') || name === 'HOME' || name === 'XDG_CONFIG_HOME').sort();
  const key = createHash('sha256').update(JSON.stringify([cwd, keyParts])).digest('hex');
  if (opencodeVerdicts.has(key)) return opencodeVerdicts.get(key);
  const result = run(BINARIES.opencode, ['debug', 'agents', '--standalone'], { cwd, env: runEnv, encoding: 'utf8', timeout: 30_000, maxBuffer: 16 * 1024 * 1024 });
  let verdict;
  if (result.error || result.status !== 0) {
    verdict = { ok: false, reason: `opencode agent check failed: ${result.error ? result.error.code ?? 'error' : `exit ${result.status}`}` };
  } else {
    try {
      verdict = checkOpencodeReadOnlyAgents(JSON.parse(result.stdout), agent);
    } catch {
      verdict = { ok: false, reason: 'opencode agent check returned unparsable output' };
    }
  }
  opencodeVerdicts.set(key, verdict);
  return verdict;
}

// For the swarm: { ok, reason? } for one profile in one task's cwd. Only opencode needs a launch-side check.
export function verifyReadOnly(profile, { cwd, env, run } = {}) {
  if (profile.harness !== 'opencode') return { ok: true };
  return verifyOpencodeReadOnly({ cwd, env, run });
}

function withStdin({ args }, prompt) {
  return { args, stdin: prompt };
}

// ---------------------------------------------------------------------------
// Health store (machine-wide; synchronous because callers record one failure
// at a time and the write is an atomic rename)

export function defaultHealthFile(env = process.env) {
  return env.AW_WORKER_HEALTH_FILE || join(homedir(), '.aw-memory', 'worker-health.json');
}

function emptyHealth() {
  return { version: 1, providers: {} };
}

// Missing or corrupt reads as empty: the file only remembers.
export function readWorkerHealth(file) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (isPlainObject(parsed) && isPlainObject(parsed.providers)) return { version: 1, providers: parsed.providers };
  } catch {
    // Missing, unreadable or corrupt: this file is only a cache, so start empty.
  }
  return emptyHealth();
}

function writeWorkerHealth(file, health) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(health, null, 2)}\n`, { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, file);
  } catch (error) {
    try { unlinkSync(tmp); } catch (cleanup) { if (cleanup.code !== 'ENOENT') throw cleanup; }
    throw error;
  }
}

function toMs(now) {
  const ms = now instanceof Date ? now.getTime() : Number(now);
  return Number.isNaN(ms) ? Date.now() : ms;
}

// Entries still inside the streak window of their `until`; older ones are dropped.
function pruneHealth(providers, nowMs) {
  return Object.fromEntries(Object.entries(providers).filter(([, entry]) => {
    const until = Date.parse(entry?.until);
    return !Number.isNaN(until) && until + STREAK_WINDOW_MINUTES * 60_000 > nowMs;
  }));
}

function failureTextOf({ error, stderr, stdout, exitCode }) {
  const failed = typeof exitCode === 'number' && exitCode !== 0;
  return [error, stderr, failed ? stdout : null].filter((part) => typeof part === 'string' && part !== '').map((part) => part.slice(0, 8192)).join('\n');
}

// Records a failed call. Returns the cooldown entry, or null when the profile
// stays available (timeout/other, or the first `failing` in a row).
export function recordProfileFailure(file, profile, failure = {}, now = new Date()) {
  let failureClass = classifyAiFailure(failure);
  if (failureClass === 'other' && isRateLimited(failure)) failureClass = 'quota';
  if (!UNAVAILABLE_CLASSES.includes(failureClass)) return null;

  const at = new Date(toMs(now));
  const health = readWorkerHealth(file);
  const streak = failureStreak(health.providers[profile.healthKey], at, { windowMinutes: STREAK_WINDOW_MINUTES }) + 1;
  const cooling = failureClass !== 'failing' || streak >= FAILING_STREAK;
  let backoff = backoffCooldownMinutes(streak);
  if (failureClass === 'auth') backoff = Math.max(60, backoff);
  const until = cooling ? resolveUntil(failureTextOf(failure), at, backoff) : at;
  const entry = {
    // 'observed' counts toward a streak without blocking the profile.
    state: cooling ? 'unavailable' : 'observed',
    class: failureClass,
    reason: failureReason(failureClass, failure),
    since: at.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    until: untilIso(until),
    failures: streak,
  };
  const providers = pruneHealth(health.providers, at.getTime());
  providers[profile.healthKey] = entry;
  writeWorkerHealth(file, { version: 1, providers });
  return cooling ? entry : null;
}

export function recordProfileSuccess(file, profile, now = new Date()) {
  const health = readWorkerHealth(file);
  if (!Object.hasOwn(health.providers, profile.healthKey)) return;
  delete health.providers[profile.healthKey];
  writeWorkerHealth(file, { version: 1, providers: pruneHealth(health.providers, toMs(now)) });
}

// ---------------------------------------------------------------------------
// Selection

function evaluateProfile(profile, { health, now, excludeFamily, requireReadOnlyHarness, requireSandboxedWriter, requireSandboxedReader, verifyReadOnly }) {
  if (excludeFamily !== undefined) {
    if (profile.family === 'unknown') return { reason: 'unknown_family' };
    if (profile.family === excludeFamily) return { reason: 'same_family' };
  }
  if (requireReadOnlyHarness && profile.readOnly !== true) return { reason: 'no_read_only' };
  if (requireSandboxedWriter && profile.sandboxedWriter !== true) return { reason: 'unsandboxed_writer' };
  if (requireSandboxedReader && profile.sandboxedReader !== true) return { reason: 'unsandboxed_reader' };
  // opencode's read-only is enforced by the launch, so it is verified first; no verifier means refused.
  if (requireReadOnlyHarness && profile.harness === 'opencode') {
    const checked = verifyReadOnly ? verifyReadOnly(profile) : { ok: false, reason: 'no read-only check available' };
    if (!checked.ok) return { reason: 'read_only_not_enforced', detail: checked.reason };
  }
  const availability = providerAvailability(health, profile.healthKey, now);
  if (!availability.available) return { reason: 'unavailable', until: availability.until };
  return null;
}

// The preferred profile, else its fallbacks depth-first in listed order, each
// id visited once. { profile|null, skipped: [{ id, reason, until? }], reason? }.
// With no preferredId and a `tier`, the candidates are the profiles of that tier (registry order),
// and only profiles of that tier are ever returned; none at all -> reason 'no_profile_for_tier'.
export function selectProfile(registry, preferredId, { health = emptyHealth(), now = new Date(), excludeFamily, requireReadOnlyHarness = false, requireSandboxedWriter = false, requireSandboxedReader = false, tier, verifyReadOnly } = {}) {
  if (excludeFamily !== undefined && !MODEL_FAMILIES.includes(excludeFamily)) throw new Error(`unknown_family_name: ${String(excludeFamily)}`);
  const byTier = (preferredId === undefined || preferredId === null || preferredId === '') && tier !== undefined;
  if (byTier && !TIERS.includes(tier)) throw new Error(`unknown_tier_name: ${String(tier)}`);
  const skipped = [];
  const seen = new Set();
  const rules = { health, now, excludeFamily, requireReadOnlyHarness, requireSandboxedWriter, requireSandboxedReader, verifyReadOnly };
  const visit = (id) => {
    if (seen.has(id)) return null;
    seen.add(id);
    const profile = registry.profiles.get(id);
    if (!profile) {
      skipped.push({ id, reason: 'missing' });
      return null;
    }
    if (byTier && profile.tier !== tier) {
      skipped.push({ id, reason: 'other_tier' });
      return null;
    }
    const problem = evaluateProfile(profile, rules);
    if (!problem) return profile;
    skipped.push({ id, ...problem });
    for (const next of profile.fallbackProfileIds ?? []) {
      const found = visit(next);
      if (found) return found;
    }
    return null;
  };
  if (!byTier) return { profile: visit(preferredId), skipped };
  const candidates = [...registry.profiles.values()].filter((profile) => profile.tier === tier);
  if (candidates.length === 0) return { profile: null, skipped, reason: 'no_profile_for_tier' };
  for (const candidate of candidates) {
    const found = visit(candidate.id);
    if (found) return { profile: found, skipped };
  }
  return { profile: null, skipped };
}

const CRITIC_MATRIX = Object.freeze({
  claude: ['codex', 'agy'],
  openai: ['claude', 'agy'],
  gemini: ['claude', 'codex'],
  local: ['claude', 'codex'],
  unknown: ['claude', 'codex'],
});

// A reviewer from a different, known family than the worker (deep tier first); null when none is available.
export function pickCriticProfile(registry, workerFamily, { health = emptyHealth(), now = new Date() } = {}) {
  const candidates = CRITIC_MATRIX[workerFamily] ?? CRITIC_MATRIX.unknown;
  const usable = candidates
    .map((id) => registry.profiles.get(id))
    .concat([...registry.profiles.values()].filter((profile) => profile.critic === true && !candidates.includes(profile.id)))
    .filter((profile) => profile && profile.readOnly === true && profile.family !== 'unknown' && profile.family !== workerFamily
      && providerAvailability(health, profile.healthKey, now).available);
  // Prefer a deep-tier reviewer; the different-family rule above applies to both passes.
  return usable.find((profile) => profile.tier === 'deep') ?? usable[0] ?? null;
}

// ---------------------------------------------------------------------------
// Local server probe

// GET <baseUrl>/models on a loopback server. Never throws.
export async function probeOpenAiServer(baseUrl, { fetchImpl = globalThis.fetch, timeoutMs = 1000 } = {}) {
  const checked = checkBaseUrl(baseUrl);
  if (checked.error || !checked.loopback) return { ok: false, models: [], error: checked.error ?? 'not_loopback' };
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => { controller.abort(); resolve({ timedOut: true }); }, timeoutMs);
  });
  try {
    const request = (async () => {
      const response = await fetchImpl(`${baseUrl.trim().replace(/\/+$/, '')}/models`, { signal: controller.signal });
      if (!response.ok) return { error: `http_${response.status}` };
      return { body: await response.json() };
    })();
    request.catch(() => {}); // a late rejection after the timeout is expected
    const result = await Promise.race([request, timeout]);
    if (result.timedOut) return { ok: false, models: [], error: 'timeout' };
    if (result.error) return { ok: false, models: [], error: result.error };
    const data = isPlainObject(result.body) && Array.isArray(result.body.data) ? result.body.data : null;
    if (!data) return { ok: false, models: [], error: 'bad_response' };
    const models = data.map((item) => item?.id).filter((id) => typeof id === 'string').map((id) => shortReason(id));
    return { ok: true, models };
  } catch (error) {
    return { ok: false, models: [], error: error instanceof SyntaxError ? 'bad_json' : 'request_failed' };
  } finally {
    clearTimeout(timer);
  }
}
