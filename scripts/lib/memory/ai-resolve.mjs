// Which AI reviewer runs: the provider order for auto-review, the freshness
// recheck, and semantic confirmation.
//
// With `auto_review.ai.provider: auto` (the scaffold default), the first that
// is available wins:
//   1. openai     an OpenAI-compatible chat endpoint the owner configured
//                 (base URL + model, key from the environment or Keychain; a
//                 loopback server such as LM Studio needs no key). Covers
//                 OpenAI, DeepSeek, Anthropic's OpenAI-compatible endpoint,
//                 OpenRouter, and local servers.
//   2. claude-cli the Claude Code CLI, headless, on the owner's login
//                 (skipped when `claude auth status` says it is signed out).
//   3. codex-cli  the Codex CLI, headless, on the owner's login (skipped when
//                 `codex login status` says it is signed out).
//   4. none       machine checks only (high risk escalates).
// The native `anthropic` provider (ANTHROPIC_API_KEY) is used only when named
// explicitly; the key alone never jumps ahead of the CLIs.
//
// Precedence: a project policy `none` is final (the project opted out of
// sending data to any model); an explicit policy provider wins; with `auto`,
// the owner may pin a provider with AW_MEMORY_AI_PROVIDER or the user config's
// `ai.provider`.
import { cliLoginStatus, discoverCli } from './ai-cli.mjs';
import { describeEndpointKey, loadUserConfig, machineContext, resolveEndpoint, userProviderOverride } from './ai-config.mjs';
import { keychainReader } from './keychain.mjs';

const CODEX_MODEL_ENV = 'AW_MEMORY_CODEX_MODEL';

function tier(name, status, detail) {
  return { tier: name, status, detail };
}

// The tier-1 endpoint, usable when a key is available or the host is
// loopback. Returns { usable, endpoint, key, detail }.
async function endpointTier(ai, userConfig, context, notes) {
  const endpoint = resolveEndpoint('ai', { userConfig, policyEndpoint: ai.endpoint ?? null, env: context.env, notes });
  if (!endpoint) return { usable: false, endpoint: null, key: null, detail: 'no OpenAI-compatible endpoint configured' };
  const key = await describeEndpointKey('ai', endpoint, { env: context.env, readSecret: keychainReader(context) });
  if (key.set || endpoint.loopback) {
    return { usable: true, endpoint, key, detail: `${endpoint.base_url} (${endpoint.model}) from ${endpoint.source}; key ${key.set ? `${key.name} from ${key.from}` : 'not needed (loopback)'}` };
  }
  return { usable: false, endpoint, key, detail: `${endpoint.base_url} from ${endpoint.source}, but no usable key (${key.reason})` };
}

function codexModel(userConfig, env) {
  const fromEnv = typeof env[CODEX_MODEL_ENV] === 'string' ? env[CODEX_MODEL_ENV].trim() : '';
  if (/^[A-Za-z0-9][A-Za-z0-9._:@/+-]{0,199}$/.test(fromEnv)) return fromEnv;
  return userConfig.config.ai.codex_model ?? null;
}

// Builds the resolution for one concrete provider name.
async function concrete(provider, ai, { userConfig, context, notes, via }) {
  const base = { provider, via, notes };
  if (provider === 'none') return { ...base, reason: `no AI reviewer (${via})`, models: null };
  if (provider === 'command') return { ...base, reason: `project command ${ai.command?.[0] ?? '(missing)'} (${via})`, models: { model: ai.model, escalation_model: ai.escalation_model } };
  if (provider === 'anthropic') {
    return { ...base, reason: `Anthropic Messages API with ANTHROPIC_API_KEY (${via})`, models: { model: ai.model, escalation_model: ai.escalation_model } };
  }
  if (provider === 'openai') {
    const endpoint = await endpointTier(ai, userConfig, context, notes);
    return {
      ...base,
      reason: `OpenAI-compatible endpoint ${endpoint.detail} (${via})`,
      endpoint: endpoint.endpoint,
      key: endpoint.key,
      models: endpoint.endpoint ? { model: endpoint.endpoint.model, escalation_model: endpoint.endpoint.escalation_model ?? endpoint.endpoint.model } : null,
    };
  }
  const tool = provider === 'claude-cli' ? 'claude' : 'codex';
  const cli = await discoverCli(tool, context);
  const models = tool === 'claude'
    ? { model: ai.model, escalation_model: ai.escalation_model }
    : { model: codexModel(userConfig, context.env), escalation_model: codexModel(userConfig, context.env) };
  const login = cli.found ? await cliLoginStatus(tool, cli.path, { env: context.env, now: context.now }) : null;
  const detail = !cli.found ? `unavailable: ${cli.reason}` : login.state === 'logged-out' ? `${cli.reason}, but ${login.detail}` : cli.reason;
  return { ...base, reason: `${detail} (${via})`, bin: cli.found ? cli.path : null, cli, login, models };
}

// Resolves the reviewer for the normalized `auto_review.ai` settings. Returns
// { provider, reason, via, tiers, models, endpoint?, key?, bin?, notes,
// userConfig }. `key` describes where a key comes from, never its value.
export async function resolveAiReviewer(ai, { context = machineContext(), userConfig = null } = {}) {
  const config = userConfig ?? await loadUserConfig(context);
  const notes = config.diagnostics.map((item) => `user config ignored: ${item.path} ${item.message}`);
  const options = { userConfig: config, context, notes };

  if (ai.provider !== 'auto') {
    return { ...await concrete(ai.provider, ai, { ...options, via: 'set in the project policy' }), tiers: [], userConfig: config };
  }
  const pinned = userProviderOverride('ai', config, context.env, notes);
  if (pinned && pinned.provider !== 'auto') {
    return { ...await concrete(pinned.provider, ai, { ...options, via: `pinned by ${pinned.source}` }), tiers: [], userConfig: config };
  }

  const tiers = [];
  const endpoint = await endpointTier(ai, config, context, notes);
  tiers.push(tier('openai', endpoint.usable ? 'used' : 'skipped', endpoint.detail));
  if (endpoint.usable) {
    return {
      provider: 'openai',
      via: 'auto',
      reason: `OpenAI-compatible endpoint ${endpoint.detail}`,
      endpoint: endpoint.endpoint,
      key: endpoint.key,
      models: { model: endpoint.endpoint.model, escalation_model: endpoint.endpoint.escalation_model ?? endpoint.endpoint.model },
      tiers,
      notes,
      userConfig: config,
    };
  }
  for (const tool of ['claude', 'codex']) {
    const cli = await discoverCli(tool, context);
    const provider = tool === 'claude' ? 'claude-cli' : 'codex-cli';
    // Installed but signed out: skip rather than escalate every candidate.
    const login = cli.found ? await cliLoginStatus(tool, cli.path, { env: context.env, now: context.now }) : null;
    const usable = cli.found && login.state !== 'logged-out';
    tiers.push(tier(provider, usable ? 'used' : 'skipped', cli.found ? `${cli.reason}; ${login.detail}` : cli.reason));
    if (usable) {
      const resolved = await concrete(provider, ai, { ...options, via: 'auto' });
      return { ...resolved, tiers, userConfig: config };
    }
  }
  tiers.push(tier('none', 'used', 'machine checks only; high-risk items escalate'));
  return { provider: 'none', via: 'auto', reason: 'no usable OpenAI-compatible endpoint, signed-in Claude Code CLI, or signed-in Codex CLI', models: null, tiers, notes, userConfig: config };
}
