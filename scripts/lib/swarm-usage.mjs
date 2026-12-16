// What a swarm worker cost or used, shown on the board. Two billing worlds, never mixed:
//   api           per-token billing (an API key or relay is in the worker's environment): tokens + cost computed
//                 from the documented price table (model-prices.mjs). No price => cost "unavailable".
//   subscription  a plan login (Claude, ChatGPT/Codex, Cursor, Copilot, Antigravity): no per-token cost. The plan
//                 limit is shown only where the app exposes it (Antigravity: `agy usage --json`); otherwise the
//                 board says it is not exposed. A cooldown from the worker-health store is added by the board.
// Every number that cannot be known carries a plain-words reason instead of a guess.
import { spawnSync } from 'node:child_process';
import { computeCostUsd, loadPriceTable, priceFor } from './model-prices.mjs';

const num = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
const sum = (...vals) => vals.reduce((acc, v) => acc + (Number.isFinite(v) ? v : 0), 0);

// Which key variables mean per-token billing for each harness. Cursor and Copilot keys only authenticate a plan.
const API_KEY_VARS = {
  claude: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'],
  codex: ['OPENAI_API_KEY', 'CODEX_API_KEY'],
  agy: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
};
const PLAN_NAMES = { claude: 'Claude plan login', codex: 'ChatGPT/Codex login', agy: 'Antigravity login', cursor: 'Cursor plan', copilot: 'GitHub Copilot plan' };
const NOT_EXPOSED = {
  claude: 'Claude Code reported no plan limit in this run',
  codex: 'Codex reported no plan limit in this run',
  cursor: 'Cursor keeps no plan limit on this machine',
  copilot: 'Copilot keeps no plan limit on this machine',
  opencode: 'OpenCode keeps no plan limit',
};

// `env` is the environment the worker actually receives (after scopedKeyEnv).
export function detectBilling(profile, env = {}) {
  const has = (names) => names.some((n) => typeof env[n] === 'string' && env[n] !== '');
  if (profile.kind === 'openai-local') return { mode: 'local', plan: 'local model' };
  if (profile.kind === 'anthropic-relay') return { mode: 'api', plan: 'Anthropic-compatible relay' };
  if (profile.harness === 'opencode') return { mode: 'unknown', plan: 'OpenCode (provider-dependent)' };
  if (API_KEY_VARS[profile.harness]) {
    return has(API_KEY_VARS[profile.harness]) ? { mode: 'api', plan: 'API key' } : { mode: 'subscription', plan: PLAN_NAMES[profile.harness] };
  }
  return { mode: 'subscription', plan: PLAN_NAMES[profile.harness] ?? 'plan login' };
}

function parseJson(text) {
  const s = String(text ?? '').trim();
  if (!/^[{[]/.test(s)) return undefined;
  try { return JSON.parse(s); } catch { return undefined; }
}

function claudeUsage(stdout) {
  const doc = parseJson(stdout);
  if (!doc || typeof doc !== 'object') return null;
  const u = doc.usage ?? {};
  // modelUsage has one entry per model the run used (a haiku helper next to the main model), so cost is summed per model.
  const perModel = doc.modelUsage && typeof doc.modelUsage === 'object'
    ? Object.entries(doc.modelUsage).filter(([, m]) => m && typeof m === 'object').map(([model, m]) => ({
      model, tokens: { input: num(m.inputTokens), output: num(m.outputTokens), cacheRead: num(m.cacheReadInputTokens), cacheWrite: num(m.cacheCreationInputTokens) },
    }))
    : [];
  return {
    tokens: { input: num(u.input_tokens), output: num(u.output_tokens), cacheRead: num(u.cache_read_input_tokens), cacheWrite: num(u.cache_creation_input_tokens) },
    model: perModel.length === 1 ? perModel[0].model : null, perModel,
  };
}

// Codex JSONL: each turn.completed carries usage; input_tokens INCLUDES cached_input_tokens.
function codexUsage(stdout) {
  let input = 0; let cached = 0; let output = 0; let seen = false;
  let model = null;
  for (const line of String(stdout ?? '').split('\n')) {
    const e = parseJson(line);
    if (!e || typeof e !== 'object') continue;
    if (typeof e.model === 'string') model = e.model;
    const u = e.type === 'turn.completed' ? e.usage : null;
    if (!u) continue;
    seen = true;
    input += num(u.input_tokens) ?? 0; cached += num(u.cached_input_tokens) ?? 0; output += num(u.output_tokens) ?? 0;
  }
  return seen ? { tokens: { input: Math.max(0, input - cached), output, cacheRead: cached, cacheWrite: null }, model } : null;
}

function agyUsage(stdout) {
  const doc = parseJson(stdout);
  const u = doc?.usage;
  if (!u || typeof u !== 'object') return null;
  const cacheRead = num(u.cache_read_tokens);
  const input = num(u.input_tokens);
  return {
    tokens: { input: input === null ? null : Math.max(0, input - (cacheRead ?? 0)), output: num(u.output_tokens), cacheRead, cacheWrite: null },
    model: typeof doc.model === 'string' ? doc.model : null,
  };
}

export function parseTokenUsage(harness, stdout) {
  if (harness === 'claude') return claudeUsage(stdout);
  if (harness === 'codex') return codexUsage(stdout);
  if (harness === 'agy') return agyUsage(stdout);
  return null; // cursor, copilot, opencode print no token counts in headless JSON
}

// `agy usage --json` -> { windows:[{group,window,remainingPct,resetsAt}] } | null
export function parseAgyLimits(stdout) {
  const groups = parseJson(stdout)?.command?.data?.groups;
  if (!Array.isArray(groups)) return null;
  const windows = [];
  for (const g of groups) {
    for (const b of Array.isArray(g?.buckets) ? g.buckets : []) {
      if (!Number.isFinite(b?.remaining_fraction)) continue;
      windows.push({
        group: String(g.name ?? '').slice(0, 60), window: String(b.window ?? b.name ?? '').slice(0, 20),
        remainingPct: Math.round(b.remaining_fraction * 1000) / 10, resetsAt: typeof b.reset_time === 'string' ? b.reset_time : null,
      });
    }
  }
  return windows.length ? { windows } : null;
}

let agyCache = null;
// Default limit probe: only Antigravity exposes a quota query. Cached for a minute; never throws.
export function defaultLimitProbe(harness, { run = spawnSync, now = Date.now } = {}) {
  if (harness !== 'agy') return null;
  if (agyCache && now() - agyCache.at < 60_000) return agyCache.value;
  let value = null;
  try {
    const r = run('agy', ['usage', '--json'], { encoding: 'utf8', timeout: 8000 });
    if (r.status === 0) value = parseAgyLimits(r.stdout);
  } catch {
    value = null;
  }
  agyCache = { at: now(), value };
  return value;
}
export const resetLimitProbeCache = () => { agyCache = null; };

// Live readings arrive as used percent per window; the board shows remaining percent like `agy usage`.
function liveLimitWindows(live) {
  const windows = (Array.isArray(live?.windows) ? live.windows : [])
    .filter((w) => Number.isFinite(w?.usedPct))
    .map((w) => ({
      group: String(live.plan ?? '').slice(0, 60), window: String(w.label ?? w.id ?? '').slice(0, 20),
      remainingPct: Math.round(Math.max(0, 100 - w.usedPct) * 10) / 10,
      resetsAt: Number.isFinite(w.resetsAt) ? new Date(w.resetsAt).toISOString() : null,
    }));
  return windows.length ? { windows } : null;
}

const modelFamilyGroup = (family) => (family === 'gemini' ? 'gemini' : 'claude and gpt');

// Builds the usage object stored on the worker. `limitProbe(harness)` -> { windows } | null.
// `liveLimits` is the plan-limit reading the app itself reported during the run (Claude's rate_limit_event,
// Codex's rollout), as { windows: [{ id, label?, usedPct, resetsAt (epoch ms) }], source }.
export function buildUsage({ profile, billing, stdout, env = process.env, limitProbe = defaultLimitProbe, prices, liveLimits = null }) {
  const parsed = parseTokenUsage(profile.harness, stdout);
  const tokens = parsed?.tokens ?? null;
  // The model the run reports beats the profile's (a profile may say `opus`; the run says the full id).
  const model = parsed?.model ?? profile.model ?? null;
  const perModel = parsed?.perModel?.length > 1 ? parsed.perModel : null;
  const usage = {
    tokens: tokens ? { ...tokens, total: sum(tokens.input, tokens.output, tokens.cacheRead, tokens.cacheWrite) } : null,
    tokensNote: tokens ? null : `${profile.harness} printed no token counts`,
    model, costUsd: null, costNote: null, limit: null, limitNote: null,
  };
  if (billing.mode === 'api') {
    const table = prices ?? loadPriceTable(env);
    const relay = billing.plan.includes('relay') ? '; relay billing may differ' : '';
    const parts = (perModel ?? [{ model, tokens }]).map((p) => ({ model: p.model, price: priceFor(p.model, table), tokens: p.tokens }));
    const unpriced = parts.find((p) => !p.price);
    if (!tokens) usage.costNote = 'cost unavailable: no token counts reported';
    else if (!model && !perModel) usage.costNote = 'cost unavailable: model not reported';
    else if (unpriced) usage.costNote = `cost unavailable: no price for ${unpriced.model ?? 'unknown model'} (add it to ~/.aw-memory/model-prices.json)`;
    else {
      const costs = parts.map((p) => computeCostUsd(p.tokens, p.price));
      if (costs.some((c) => c === null)) usage.costNote = 'cost unavailable: price table lacks a cache rate for this model';
      else {
        usage.costUsd = Math.round(costs.reduce((a, b) => a + b, 0) * 1e6) / 1e6;
        usage.costNote = `computed from list prices for ${parts.map((p) => p.price.key).join(' + ')}${relay}`;
      }
    }
  } else if (billing.mode === 'subscription') {
    usage.costNote = 'subscription: no per-token cost';
    const live = liveLimitWindows(liveLimits);
    const limit = live ?? limitProbe(profile.harness);
    if (live) usage.limit = { source: liveLimits.source ?? 'reported by the app', windows: live.windows };
    else if (limit) {
      const want = modelFamilyGroup(profile.family);
      const relevant = limit.windows.filter((w) => w.group.toLowerCase().includes(want));
      usage.limit = { source: 'agy usage', windows: relevant.length ? relevant : limit.windows };
    } else usage.limitNote = NOT_EXPOSED[profile.harness] ?? 'plan limit not exposed by this app';
  } else if (billing.mode === 'local') {
    usage.costNote = 'local model: no API cost';
  } else {
    usage.costNote = 'billing mode unknown for this harness';
  }
  return usage;
}
