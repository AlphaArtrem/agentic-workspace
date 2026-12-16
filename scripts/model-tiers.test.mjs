import assert from 'node:assert/strict';
import test from 'node:test';
import { TIERS, resolveModel } from './lib/model-tiers.mjs';

test('TIERS is the frozen deep/standard/fast list', () => {
  assert.deepEqual([...TIERS], ['deep', 'standard', 'fast']);
  assert.ok(Object.isFrozen(TIERS));
});

test('resolveModel returns each app native model per tier', () => {
  const expected = {
    claude: ['opus', 'sonnet', 'haiku'],
    codex: ['gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6-luna'],
    antigravity: ['pro', 'inherit', 'flash'],
    cursor: ['inherit', 'inherit', 'fast'],
  };
  for (const [app, models] of Object.entries(expected)) {
    assert.deepEqual(TIERS.map((tier) => resolveModel(app, tier)), models, app);
  }
});

test('copilot and opencode inherit the session model at every tier', () => {
  for (const app of ['copilot', 'opencode']) {
    for (const tier of TIERS) assert.equal(resolveModel(app, tier), 'inherit');
  }
});

test('resolveModel throws on an unknown tier or app', () => {
  assert.throws(() => resolveModel('claude', 'ultra'), /unknown model tier "ultra"/);
  assert.throws(() => resolveModel('claude', undefined), /unknown model tier/);
  assert.throws(() => resolveModel('toaster', 'deep'), /unknown app "toaster"/);
  assert.throws(() => resolveModel('toString', 'deep'), /unknown app/);
});
