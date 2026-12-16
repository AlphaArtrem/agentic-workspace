import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { BUILTIN_PRICES, convertLitellm, loadPriceTable, priceFor, refreshLitellmPrices } from './lib/model-prices.mjs';
import { main } from './aw-swarm.mjs';

const dir = mkdtempSync(join(tmpdir(), 'aw-prices-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const sample = {
  sample_spec: { note: 'not a model' },
  'anthropic/claude-sonnet-9-9': { mode: 'chat', input_cost_per_token: 3e-6, output_cost_per_token: 15e-6, cache_read_input_token_cost: 3e-7, cache_creation_input_token_cost: 3.75e-6 },
  'claude-sonnet-9-9': { mode: 'chat', input_cost_per_token: 99, output_cost_per_token: 99 },
  'text-embedding-x': { mode: 'embedding', input_cost_per_token: 1e-7, output_cost_per_token: 0 },
  'free-model': { mode: 'chat', input_cost_per_token: 0, output_cost_per_token: 0 },
  'no-output': { mode: 'chat', input_cost_per_token: 1e-6 },
};

test('convertLitellm gives USD per million, drops non-chat and incomplete entries, first id wins', () => {
  const out = convertLitellm(sample);
  assert.deepEqual(out['claude-sonnet-9-9'], { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 });
  assert.equal('text-embedding-x' in out, false);
  assert.equal('no-output' in out, false);
  assert.deepEqual(out['free-model'], { input: 0, output: 0 });
  assert.deepEqual(convertLitellm(null), {});
});

test('layers: cached LiteLLM copy < built-in table < the user override', () => {
  const lite = join(dir, 'lite.json');
  const user = join(dir, 'user.json');
  writeFileSync(lite, JSON.stringify({ models: { 'claude-sonnet-4-5': { input: 99, output: 99 }, 'brand-new': { input: 2, output: 4 } } }));
  writeFileSync(user, JSON.stringify({ models: { 'brand-new': { input: 7, output: 8 } } }));
  const env = { AW_LITELLM_PRICES_FILE: lite, AW_MODEL_PRICES_FILE: user };
  const table = loadPriceTable(env);
  assert.equal(table['claude-sonnet-4-5'].input, BUILTIN_PRICES['claude-sonnet-4-5'].input, 'built-in beats the cache');
  assert.equal(table['brand-new'].input, 7, 'user beats the cache');
  assert.equal(priceFor('brand-new-20261201', table).key, 'brand-new');
  // No cache file at all: built-in prices still work (the offline fallback).
  const none = loadPriceTable({ AW_LITELLM_PRICES_FILE: join(dir, 'missing.json'), AW_MODEL_PRICES_FILE: join(dir, 'missing2.json') });
  assert.equal(none['gpt-5'].input, 1.25);
});

test('a dated key from the cached copy never beats an undated built-in or user key', () => {
  const lite = join(dir, 'lite2.json');
  const user = join(dir, 'user2.json');
  writeFileSync(lite, JSON.stringify({ models: { 'claude-sonnet-4-5-20250929': { input: 99, output: 99 }, 'my-model-20261201': { input: 99, output: 99 } } }));
  writeFileSync(user, JSON.stringify({ models: { 'my-model': { input: 1, output: 2 } } }));
  const table = loadPriceTable({ AW_LITELLM_PRICES_FILE: lite, AW_MODEL_PRICES_FILE: user });
  assert.equal(priceFor('claude-sonnet-4-5-20250929', table).input, BUILTIN_PRICES['claude-sonnet-4-5'].input);
  assert.equal(priceFor('my-model-20261201', table).input, 1);
  assert.equal(priceFor('my-model', table).key, 'my-model');
});

const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`m${i}`, { mode: 'chat', input_cost_per_token: 1e-6, output_cost_per_token: 2e-6 }]));
const reply = (body, ok = true, status = 200) => async () => ({ ok, status, text: async () => body });

test('refresh stores a pruned file with mode 0600 and refuses bad downloads', async () => {
  const file = join(dir, 'cache', 'lite.json');
  const env = { AW_LITELLM_PRICES_FILE: file };
  const result = await refreshLitellmPrices({ env, fetchImpl: reply(JSON.stringify(many)), now: () => new Date('2026-12-16T00:00:00Z') });
  assert.equal(result.count, 12);
  assert.equal((statSync(file).mode & 0o777), 0o600);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).models.m3.input, 1);
  await assert.rejects(refreshLitellmPrices({ env, fetchImpl: reply('', false, 503) }), /HTTP 503/);
  await assert.rejects(refreshLitellmPrices({ env, fetchImpl: reply('not json') }), /not valid JSON/);
  await assert.rejects(refreshLitellmPrices({ env, fetchImpl: reply(JSON.stringify({ a: many.m1 })) }), /only 1 usable/);
  await assert.rejects(refreshLitellmPrices({ env, fetchImpl: async () => { throw new Error('offline'); } }), /could not download.*offline/);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).models.m3.input, 1, 'a failed refresh keeps the old file');
});

test('a declared or actual size over the cap is refused, and a failed write leaves no temp file', async () => {
  const env = { AW_LITELLM_PRICES_FILE: join(dir, 'size', 'lite.json') };
  const big = async () => ({ ok: true, status: 200, headers: { get: () => String(30 * 1024 * 1024) }, text: async () => { throw new Error('must not read'); } });
  await assert.rejects(refreshLitellmPrices({ env, fetchImpl: big }), /larger than 25 MiB/);
  // The target is a directory, so the final rename fails after the temp file was written.
  const blocked = join(dir, 'blocked.json');
  mkdirSync(blocked);
  await assert.rejects(refreshLitellmPrices({ env: { AW_LITELLM_PRICES_FILE: blocked }, fetchImpl: reply(JSON.stringify(many)) }), /could not store/);
  assert.deepEqual(readdirSync(dir).filter((n) => n.endsWith('.tmp')), []);
});

test('aw-memory swarm prices reports the cache without downloading', async () => {
  let out = '';
  const code = await main(['prices', '--json'], { env: { AW_LITELLM_PRICES_FILE: join(dir, 'nope.json'), AW_MODEL_PRICES_FILE: join(dir, 'nope2.json') }, cwd: dir, stdout: { write: (t) => { out += t; } }, stderr: { write() {} } });
  assert.equal(code, 0);
  const parsed = JSON.parse(out);
  assert.equal(parsed.cached, false);
  assert.ok(parsed.models >= 10);
});
