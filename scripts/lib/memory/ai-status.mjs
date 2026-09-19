// `aw-memory ai status` and `aw-memory ai set-key`: which AI each memory role
// resolves to on this machine and why, and storing a key in the macOS
// Keychain. Nothing here ever returns, prints, or writes a key value.
import { loadPolicy } from './policy.mjs';
import { normalizeAutoReviewConfig } from './auto-review-config.mjs';
import { normalizeRetrievalConfig } from './retrieval-adapters/config.mjs';
import { resolveAiReviewer } from './ai-resolve.mjs';
import { discoverCli } from './ai-cli.mjs';
import { AI_KEY_ENV, discoveryEnabled, EMBEDDINGS_KEY_ENV, isValidEnvName, loadUserConfig, machineContext, WELL_KNOWN_KEYS } from './ai-config.mjs';
import { readKeychainSecret, writeKeychainSecret } from './keychain.mjs';
import { resolveAutoProvider } from './retrieval-adapters/embedding-providers.mjs';

function diagnostic(code, path, message) {
  return { code, path, message };
}

// Where each known key name is set (environment, Keychain), never its value.
async function keyPresence(context) {
  const names = [AI_KEY_ENV, EMBEDDINGS_KEY_ENV, ...new Set(Object.values(WELL_KNOWN_KEYS))];
  const keys = [];
  for (const name of names) {
    const env = typeof context.env[name] === 'string' && context.env[name].trim() !== '';
    const keychain = Boolean(await readKeychainSecret(name, context));
    keys.push({ name, env, keychain });
  }
  return keys;
}

function endpointSummary(endpoint) {
  return endpoint ? { base_url: endpoint.base_url, origin: endpoint.origin, source: endpoint.source, model: endpoint.model, escalation_model: endpoint.escalation_model ?? null } : null;
}

async function reviewerStatus(policy, context, userConfig) {
  const config = normalizeAutoReviewConfig(policy.auto_review);
  const resolved = await resolveAiReviewer(config.ai, { context, userConfig });
  return {
    roles: ['auto-review', 'freshness recheck', 'semantic confirmation'],
    policy_provider: config.ai.provider,
    configured: policy.auto_review !== undefined,
    provider: resolved.provider,
    via: resolved.via,
    reason: resolved.reason,
    models: resolved.models,
    endpoint: endpointSummary(resolved.endpoint),
    key: resolved.key ?? null,
    bin: resolved.bin ?? null,
    tiers: resolved.tiers,
    notes: resolved.notes,
    max_reviews_per_run: config.ai.max_reviews_per_run,
    in_session_review: config.in_session_review,
    in_session_limit: config.in_session_limit,
  };
}

async function embeddingsStatus(policy, context, userConfig) {
  const settings = normalizeRetrievalConfig(policy.retrieval).adapters.embeddings;
  const base = { enabled: settings.enabled, policy_provider: settings.provider };
  if (settings.provider !== 'auto') {
    return { ...base, provider: settings.provider, reason: 'set in the project policy', model: settings.model ?? null, base_url: settings.base_url ?? null, tiers: [], notes: [] };
  }
  const choice = await resolveAutoProvider({ env: context.env, fetchImpl: context.fetchImpl, context, userConfig });
  return {
    ...base,
    provider: choice.provider,
    reason: choice.reason,
    model: choice.endpoint?.model ?? null,
    base_url: choice.endpoint?.base_url ?? null,
    endpoint_source: choice.endpoint?.source ?? null,
    tiers: choice.tiers ?? [],
    notes: choice.notes ?? [],
  };
}

// Builds the status. Options: context (a machineContext).
export async function aiStatus(root, { context = machineContext() } = {}) {
  const policy = await loadPolicy(root);
  if (!policy.ok) return { ok: false, diagnostics: policy.diagnostics };
  const userConfig = await loadUserConfig(context);
  const status = {
    ok: true,
    discovery: discoveryEnabled(context.env) ? 'on' : 'off',
    user_config: { path: userConfig.path, status: userConfig.status, problems: userConfig.diagnostics.map((item) => `${item.path}: ${item.message}`) },
    reviewer: await reviewerStatus(policy.policy, context, userConfig),
    embeddings: await embeddingsStatus(policy.policy, context, userConfig),
    cli: {
      claude: await discoverCli('claude', context),
      codex: await discoverCli('codex', context),
    },
    keys: await keyPresence(context),
  };
  return { ...status, text: renderAiStatus(status) };
}

function tierLines(tiers) {
  return tiers.map((item) => `  - ${item.tier}: ${item.status} (${item.detail})`);
}

export function renderAiStatus(status) {
  const { reviewer, embeddings } = status;
  const lines = [
    '# Project Memory AI',
    '',
    `Discovery: ${status.discovery}. User config: ${status.user_config.status} (${status.user_config.path}).`,
    ...status.user_config.problems.map((problem) => `- user config problem: ${problem}`),
    '',
    `## AI reviewer (${reviewer.roles.join(', ')})`,
    '',
    `Provider: ${reviewer.provider} (${reviewer.reason}).`,
    `Policy: auto_review.ai.provider ${reviewer.policy_provider}${reviewer.configured ? '' : ' (no auto_review section: hooks do not trigger auto-review)'}.`,
  ];
  if (reviewer.models) lines.push(`Models: ${reviewer.models.model ?? 'CLI default'} (low risk), ${reviewer.models.escalation_model ?? 'CLI default'} (high risk and confirmations).`);
  if (reviewer.endpoint) lines.push(`Endpoint: ${reviewer.endpoint.base_url} from ${reviewer.endpoint.source}.`);
  if (reviewer.key) lines.push(`Key: ${reviewer.key.set ? `${reviewer.key.name} from ${reviewer.key.from}` : `none (${reviewer.key.reason})`}.`);
  if (reviewer.bin) lines.push(`Binary: ${reviewer.bin}.`);
  lines.push(`Limits: at most ${reviewer.max_reviews_per_run} reviewer call(s) per run; in-session review ${reviewer.in_session_review ? `on (up to ${reviewer.in_session_limit} low-risk item(s), once per session)` : 'off'}.`);
  if (reviewer.tiers.length > 0) lines.push('Order checked:', ...tierLines(reviewer.tiers));
  lines.push(...reviewer.notes.map((note) => `- note: ${note}`));
  lines.push(
    '',
    '## Embeddings',
    '',
    `Semantic retrieval: ${embeddings.enabled ? 'on' : 'off (retrieval.adapters.embeddings.enabled is false)'}. Policy provider: ${embeddings.policy_provider}.`,
    `Provider: ${embeddings.provider}${embeddings.model ? ` (${embeddings.model}${embeddings.base_url ? ` at ${embeddings.base_url}` : ''})` : ''}: ${embeddings.reason}.`,
  );
  if (embeddings.tiers.length > 0) lines.push('Order checked:', ...tierLines(embeddings.tiers));
  lines.push(...embeddings.notes.map((note) => `- note: ${note}`));
  lines.push('', '## CLIs', '');
  for (const [name, cli] of Object.entries(status.cli)) lines.push(`- ${name}: ${cli.found ? cli.path : 'not found'} (${cli.reason})`);
  lines.push('', '## Keys (values are never shown)', '');
  for (const key of status.keys) {
    const where = [key.env ? 'environment' : null, key.keychain ? 'Keychain' : null].filter(Boolean);
    lines.push(`- ${key.name}: ${where.length > 0 ? `set in ${where.join(' and ')}` : 'not set'}`);
  }
  lines.push('', 'Store a key in the macOS Keychain with `aw-memory ai set-key <ENV_NAME>` (reads the key from stdin).', '');
  return lines.join('\n');
}

// Reads a key from `readKey` (stdin) and stores it in the Keychain. Returns
// { ok, name, service, text } or { ok: false, diagnostics }.
export async function setKey(name, readKey, { context = machineContext() } = {}) {
  if (!isValidEnvName(name)) {
    return { ok: false, diagnostics: [diagnostic('input.invalid', 'name', 'must be an environment variable name like AW_MEMORY_AI_API_KEY (A-Z, 0-9, _)')] };
  }
  if (context.platform !== 'darwin') {
    return { ok: false, diagnostics: [diagnostic('keychain.unsupported', name, `the Keychain is only available on macOS; export ${name} in the shell and scheduler environment instead`)] };
  }
  const value = await readKey();
  const stored = await writeKeychainSecret(name, value, context);
  if (!stored.ok) return { ok: false, diagnostics: [diagnostic('keychain.write', name, stored.error)] };
  return { ok: true, name, service: stored.service, text: `Stored ${name} in the login Keychain (service ${stored.service}, account ${name}). aw-memory reads it when ${name} is not set in the environment.\n` };
}
