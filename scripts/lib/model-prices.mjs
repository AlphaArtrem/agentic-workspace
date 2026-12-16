// Documented API list prices, USD per million tokens, used ONLY for workers billed per token (API key or
// relay). A model that matches no entry gets NO cost ("unavailable"), never a guess.
// Source: each vendor's public pricing page. The table was last reviewed on PRICE_TABLE_AS_OF; vendors
// change prices, so override or extend it without a code change in ~/.aw-memory/model-prices.json:
//   { "models": { "<model id prefix>": { "input": 3, "output": 15, "cacheRead": 0.3, "cacheWrite": 3.75 } } }
// Matching is longest-prefix on the lower-cased model id (so `gpt-5-mini` wins over `gpt-5`).
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const PRICE_TABLE_AS_OF = '2026-12-16';
export const BUILTIN_PRICES = Object.freeze({
  'claude-opus-4-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-1': { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
  'claude-opus-4': { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
  'claude-sonnet-4': { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  'claude-haiku-4-5': { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
  'gpt-5-mini': { input: 0.25, output: 2, cacheRead: 0.025 },
  'gpt-5': { input: 1.25, output: 10, cacheRead: 0.125 },
  'gemini-2.5-pro': { input: 1.25, output: 10, cacheRead: 0.31 },
  'gemini-2.5-flash': { input: 0.3, output: 2.5, cacheRead: 0.075 },
});

export const userPricesFile = (env = process.env) => env.AW_MODEL_PRICES_FILE || join(homedir(), '.aw-memory', 'model-prices.json');

const validPrice = (p) => p && typeof p === 'object' && ['input', 'output'].every((k) => Number.isFinite(p[k]) && p[k] >= 0);

// Built-in table plus the user's overrides (a bad or missing file is ignored: it only adds entries).
export function loadPriceTable(env = process.env) {
  const table = { ...BUILTIN_PRICES };
  try {
    const user = JSON.parse(readFileSync(userPricesFile(env), 'utf8'))?.models;
    if (user && typeof user === 'object') for (const [id, price] of Object.entries(user)) if (validPrice(price)) table[id.toLowerCase()] = price;
  } catch {
    // Missing or unreadable overrides file: built-in prices only.
  }
  return table;
}

export function priceFor(model, table = BUILTIN_PRICES) {
  const id = typeof model === 'string' ? model.toLowerCase() : '';
  if (!id) return null;
  const key = Object.keys(table).filter((k) => id.startsWith(k)).sort((a, b) => b.length - a.length)[0];
  return key ? { key, ...table[key] } : null;
}

// tokens: { input, output, cacheRead, cacheWrite } (any may be missing). input EXCLUDES cache reads/writes.
export function computeCostUsd(tokens, price) {
  if (!price || !tokens) return null;
  const per = (n, rate) => ((Number.isFinite(n) ? n : 0) * (Number.isFinite(rate) ? rate : price.input)) / 1e6;
  return per(tokens.input, price.input) + per(tokens.output, price.output)
    + per(tokens.cacheRead, price.cacheRead) + per(tokens.cacheWrite, price.cacheWrite);
}
