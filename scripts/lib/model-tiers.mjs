// The single place concrete model names live. Agents and swarm workers declare a
// capability tier (deep | standard | fast); each app names its models differently
// (Claude aliases, Codex ids, Antigravity and Cursor keywords), so every mapping
// is kept here and checked in one test instead of being scattered across sync code.
// Codex ids were checked against `codex debug models --bundled`, 2026-12-15.
export const TIERS = Object.freeze(['deep', 'standard', 'fast']);

export const CLAUDE_MODEL_BY_TIER = Object.freeze({ deep: 'opus', standard: 'sonnet', fast: 'haiku' });
export const CODEX_MODEL_BY_TIER = Object.freeze({ deep: 'gpt-6.2-sol', standard: 'gpt-6.1-sol', fast: 'gpt-6-luna' });
export const ANTIGRAVITY_MODEL_BY_TIER = Object.freeze({ deep: 'pro', standard: 'inherit', fast: 'flash' });
// Cursor subagents take `inherit` (the session model) or `fast`; only the cheapest tier asks for fast.
export const CURSOR_MODEL_BY_TIER = Object.freeze({ deep: 'inherit', standard: 'inherit', fast: 'fast' });

const MODEL_MAPS = Object.freeze({
  claude: CLAUDE_MODEL_BY_TIER,
  codex: CODEX_MODEL_BY_TIER,
  antigravity: ANTIGRAVITY_MODEL_BY_TIER,
  cursor: CURSOR_MODEL_BY_TIER,
});
// Copilot and OpenCode model ids are not verified here, so their agents run on the session model.
const INHERIT_APPS = Object.freeze(['copilot', 'opencode']);

export function resolveModel(app, tier) {
  if (!TIERS.includes(tier)) throw new Error(`unknown model tier "${tier}"; use one of ${TIERS.join(', ')}`);
  if (INHERIT_APPS.includes(app)) return 'inherit';
  if (!Object.hasOwn(MODEL_MAPS, app)) throw new Error(`unknown app "${app}" for model tier "${tier}"`);
  return MODEL_MAPS[app][tier];
}
