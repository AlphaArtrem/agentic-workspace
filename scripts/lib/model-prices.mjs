// Documented API list prices, USD per million tokens, used ONLY for workers billed per token (API key or
// relay). A model that matches no entry gets NO cost ("unavailable"), never a guess.
// Source: each vendor's public pricing page. The table was last reviewed on PRICE_TABLE_AS_OF; vendors
// change prices, so override or extend it without a code change in ~/.aw-memory/model-prices.json:
//   { "models": { "<model id prefix>": { "input": 3, "output": 15, "cacheRead": 0.3, "cacheWrite": 3.75 } } }
// Matching is the exact lower-cased model id, optionally with a date suffix (`-20251001` or `@20251001`). A
// newer or different model (opus-4-6, gpt-5-nano, ...) is NOT priced as its older sibling: it has no price.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const PRICE_TABLE_AS_OF = '2026-12-16';
export const BUILTIN_PRICES = Object.freeze({
  'claude-opus-4-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-1': { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
  'claude-opus-4': { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
  'claude-sonnet-4-5': { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  'claude-sonnet-4': { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  'claude-haiku-4-5': { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
  'gpt-5-mini': { input: 0.25, output: 2, cacheRead: 0.025 },
  'gpt-5': { input: 1.25, output: 10, cacheRead: 0.125 },
  'gemini-2.5-pro': { input: 1.25, output: 10, cacheRead: 0.31 },
  'gemini-2.5-flash': { input: 0.3, output: 2.5, cacheRead: 0.075 },
});

export const userPricesFile = (env = process.env) => env.AW_MODEL_PRICES_FILE || join(homedir(), '.aw-memory', 'model-prices.json');

const validPrice = (p) => p && typeof p === 'object' && ['input', 'output'].every((k) => Number.isFinite(p[k]) && p[k] >= 0);

// The public LiteLLM price file (per-token prices for most models). A pruned copy is cached on this machine by
// `aw-memory swarm prices --refresh`; nothing fetches it on its own, and every price it gives is lower in
// priority than the built-in table and the user's own overrides.
export const LITELLM_URL = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';
const LITELLM_MAX_BYTES = 25 * 1024 * 1024;
export const litellmPricesFile = (env = process.env) => env.AW_LITELLM_PRICES_FILE || join(homedir(), '.aw-memory', 'litellm-prices.json');

const perMillion = (v) => (Number.isFinite(v) && v >= 0 ? Math.round(v * 1e6 * 1e6) / 1e6 : null);

// Pure: LiteLLM JSON -> { "<model id>": { input, output, cacheRead?, cacheWrite? } } in USD per million
// tokens. Keeps chat and responses models that have both prices; keys mix provider prefixes
// ("anthropic/claude-...", "gemini/..."), so the prefix is dropped and the first entry for an id wins.
export function convertLitellm(json) {
  const out = {};
  if (!json || typeof json !== 'object') return out;
  for (const [rawKey, entry] of Object.entries(json)) {
    if (!entry || typeof entry !== 'object' || !['chat', 'responses', 'completion'].includes(entry.mode)) continue;
    const id = rawKey.split('/').pop().toLowerCase();
    const input = perMillion(entry.input_cost_per_token);
    const output = perMillion(entry.output_cost_per_token);
    if (!id || input === null || output === null || id in out) continue;
    const price = { input, output };
    const cacheRead = perMillion(entry.cache_read_input_token_cost);
    const cacheWrite = perMillion(entry.cache_creation_input_token_cost);
    if (cacheRead !== null) price.cacheRead = cacheRead;
    if (cacheWrite !== null) price.cacheWrite = cacheWrite;
    out[id] = price;
  }
  return out;
}

// Downloads, prunes and atomically stores the price file (mode 0600). Throws with a plain message on failure.
export async function refreshLitellmPrices({ env = process.env, fetchImpl = fetch, now = () => new Date() } = {}) {
  let response;
  try {
    response = await fetchImpl(LITELLM_URL, { signal: AbortSignal.timeout(20_000), redirect: 'error' });
  } catch (error) {
    throw new Error(`could not download the price file: ${error.message}`);
  }
  if (!response.ok) throw new Error(`could not download the price file: HTTP ${response.status}`);
  const declared = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > LITELLM_MAX_BYTES) throw new Error('price file is larger than 25 MiB: not stored');
  const text = await response.text();
  if (Buffer.byteLength(text) > LITELLM_MAX_BYTES) throw new Error('price file is larger than 25 MiB: not stored');
  let json;
  try { json = JSON.parse(text); } catch { throw new Error('price file is not valid JSON: not stored'); }
  const models = convertLitellm(json);
  const count = Object.keys(models).length;
  if (count < 10) throw new Error(`price file held only ${count} usable models: not stored`);
  const file = litellmPricesFile(env);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify({ source: LITELLM_URL, fetchedAt: now().toISOString(), models })}\n`, { mode: 0o600 });
    renameSync(tmp, file);
  } catch (error) {
    rmSync(tmp, { force: true }); // never leave a half-written temp file behind
    throw new Error(`could not store the price file: ${error.message}`);
  }
  return { file, count, fetchedAt: now().toISOString() };
}

function readModels(file) {
  try {
    const models = JSON.parse(readFileSync(file, 'utf8'))?.models;
    return models && typeof models === 'object' ? models : {};
  } catch {
    return {}; // missing or unreadable: the next layer up still prices the model
  }
}

// Layers, lowest first: the cached LiteLLM copy, the built-in table, the user's overrides. A bad or missing
// file is ignored: each only adds entries.
// priceFor matches a dated id (`-20250929`) to its undated key, and takes the first key that fits. So a layer
// that sets an id must first remove the lower layer's dated variants of it, or those would be found first.
function setPrice(table, id, price) {
  const key = id.toLowerCase();
  const dated = new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[-@]\\d{8}$`);
  for (const k of Object.keys(table)) if (dated.test(k)) delete table[k];
  table[key] = price;
}

export function loadPriceTable(env = process.env) {
  const table = {};
  for (const [id, price] of Object.entries(readModels(litellmPricesFile(env)))) if (validPrice(price)) table[id.toLowerCase()] = price;
  for (const [id, price] of Object.entries(BUILTIN_PRICES)) setPrice(table, id, price);
  try {
    const user = JSON.parse(readFileSync(userPricesFile(env), 'utf8'))?.models;
    if (user && typeof user === 'object') for (const [id, price] of Object.entries(user)) if (validPrice(price)) setPrice(table, id, price);
  } catch {
    // Missing or unreadable overrides file: built-in prices only.
  }
  return table;
}

export function priceFor(model, table = BUILTIN_PRICES) {
  const id = typeof model === 'string' ? model.toLowerCase() : '';
  if (!id) return null;
  const key = Object.keys(table).find((k) => id === k || new RegExp(`^${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[-@]\\d{8}$`).test(id));
  return key ? { key, ...table[key] } : null;
}

// tokens: { input, output, cacheRead, cacheWrite } (any may be missing). input EXCLUDES cache reads/writes.
// Returns null when the cost cannot be computed.
export function computeCostUsd(tokens, price) {
  if (!price || !tokens) return null;
  // A cache rate the table lacks makes the cost unknown rather than guessed at the input rate.
  const missing = (n, rate) => Number.isFinite(n) && n > 0 && !Number.isFinite(rate);
  if (missing(tokens.cacheRead, price.cacheRead) || missing(tokens.cacheWrite, price.cacheWrite)) return null;
  const per = (n, rate) => ((Number.isFinite(n) ? n : 0) * (Number.isFinite(rate) ? rate : 0)) / 1e6;
  return per(tokens.input, price.input) + per(tokens.output, price.output)
    + per(tokens.cacheRead, price.cacheRead) + per(tokens.cacheWrite, price.cacheWrite);
}
