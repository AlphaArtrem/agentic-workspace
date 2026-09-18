// Embedding providers that call a model over HTTP, and `auto` resolution.
//
// - ollama: a local Ollama server at OLLAMA_HOST (default
//   http://127.0.0.1:11434), POST /api/embed, default model nomic-embed-text.
// - voyage: the Voyage AI embeddings API, POST https://api.voyageai.com/v1/embeddings,
//   default model voyage-4, with input_type `query` or `document`. The key is
//   read from VOYAGE_API_KEY at call time only; it is never stored, logged,
//   cached, echoed in errors, or read from configuration.
// - auto: ollama when it answers within a short probe with the model pulled,
//   else voyage when VOYAGE_API_KEY is set, else the built-in local provider.
//   The probe result is cached per process. AW_MEMORY_EMBEDDINGS_PROVIDER
//   (local, ollama, or voyage) overrides the choice, for CI and tests.
//
// Every call has a timeout, a retry limit (retryable statuses and network
// errors only), batches of at most `batch_size` texts, a per-text character
// cap, and a response size cap. Texts are redacted line by line first, so a
// line that looks like it carries a secret is never sent.
import { findRedactionIssues } from '../redaction.mjs';
import { RETRYABLE_STATUSES, defaultSleep, describeFetchError, errorType, readCappedText, retryDelay } from '../http.mjs';

export const DEFAULT_OLLAMA_HOST = 'http://127.0.0.1:11434';
export const DEFAULT_OLLAMA_MODEL = 'nomic-embed-text';
export const VOYAGE_EMBEDDINGS_URL = 'https://api.voyageai.com/v1/embeddings';
// Voyage's recommended general-purpose model (docs.voyageai.com, checked
// 2026-09): voyage-4, 1024 dimensions, 1000 texts and 320K tokens per request.
export const DEFAULT_VOYAGE_MODEL = 'voyage-4';
export const PROVIDER_OVERRIDE_ENV = 'AW_MEMORY_EMBEDDINGS_PROVIDER';

export const EMBEDDING_LIMITS = Object.freeze({
  maxTextChars: 8000,
  maxBatchTexts: 1000,
  maxResponseBytes: 64 * 1024 * 1024,
  maxDimensions: 8192,
  probeTimeoutMs: 300,
  maxRetryWaitMs: 5000,
});

const WITHHELD = '[withheld: possible secret]';

// Withholds each line that looks like it carries a secret, then caps length.
export function prepareEmbeddingText(text) {
  return String(text ?? '')
    .split('\n')
    .map((line) => (findRedactionIssues(line).length > 0 ? WITHHELD : line))
    .join('\n')
    .slice(0, EMBEDDING_LIMITS.maxTextChars);
}

export function checkVectors(vectors, count, label) {
  if (!Array.isArray(vectors) || vectors.length !== count) {
    throw new Error(`${label} returned ${Array.isArray(vectors) ? vectors.length : 'no'} vectors for ${count} texts`);
  }
  if (count === 0) return vectors;
  const dimensions = vectors[0]?.length;
  const valid = Number.isInteger(dimensions) && dimensions > 0 && dimensions <= EMBEDDING_LIMITS.maxDimensions
    && vectors.every((vector) => Array.isArray(vector) && vector.length === dimensions && vector.every(Number.isFinite));
  if (!valid) throw new Error(`${label} vectors must be finite number arrays of one length up to ${EMBEDDING_LIMITS.maxDimensions}`);
  return vectors;
}

// OLLAMA_HOST may be `host:port` or a full http(s) URL. Anything else falls
// back to the default host.
export function ollamaHost(env = process.env) {
  const raw = typeof env.OLLAMA_HOST === 'string' ? env.OLLAMA_HOST.trim() : '';
  if (raw === '') return DEFAULT_OLLAMA_HOST;
  const withScheme = /^[a-z]+:\/\//i.test(raw) ? raw : `http://${raw}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return DEFAULT_OLLAMA_HOST;
    return `${url.protocol}//${url.host}`;
  } catch {
    return DEFAULT_OLLAMA_HOST;
  }
}

function voyageKey(env) {
  const key = env.VOYAGE_API_KEY;
  return typeof key === 'string' && key.trim() !== '' ? key.trim() : null;
}

// POSTs JSON and returns the parsed body. Throws Errors with fixed messages.
// `deadline` (epoch ms) cuts the timeout short; retries stop at the deadline.
async function postJson(url, body, { headers = {}, timeoutMs, maxRetries, deadline = null, fetchImpl, sleep, label }) {
  if (typeof fetchImpl !== 'function') throw new Error(`${label}: fetch is not available in this Node.js`);
  const payload = JSON.stringify(body);
  let lastError = 'no attempt made';
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const remaining = deadline === null ? timeoutMs : Math.min(timeoutMs, deadline - Date.now());
    if (remaining <= 0) throw new Error(`${label}: ${lastError}; time budget reached`);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), remaining);
    let response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: payload,
        signal: controller.signal,
      });
      if (response.ok) {
        const text = await readCappedText(response, EMBEDDING_LIMITS.maxResponseBytes);
        try {
          return JSON.parse(text);
        } catch {
          throw new Error(`${label}: response is not valid JSON`);
        }
      }
      lastError = `status ${response.status} (${await errorType(response, 65536)})`;
      if (!RETRYABLE_STATUSES.has(response.status)) throw new Error(`${label}: ${lastError}`);
    } catch (error) {
      if (String(error?.message ?? '').startsWith(`${label}:`)) throw error;
      lastError = describeFetchError(error, { aborted: controller.signal.aborted, timeoutMs: remaining });
      if (/larger than/.test(lastError)) throw new Error(`${label}: ${lastError}`);
    } finally {
      clearTimeout(timer);
    }
    if (attempt < maxRetries) await sleep(retryDelay(response, attempt, EMBEDDING_LIMITS.maxRetryWaitMs));
  }
  throw new Error(`${label}: ${lastError} after ${maxRetries + 1} attempt(s)`);
}

// Splits texts into batches and embeds them in order.
async function embedInBatches(texts, batchSize, embedBatch) {
  const size = Math.max(1, Math.min(batchSize, EMBEDDING_LIMITS.maxBatchTexts));
  const vectors = [];
  for (let index = 0; index < texts.length; index += size) {
    vectors.push(...await embedBatch(texts.slice(index, index + size)));
  }
  return vectors;
}

// nomic-embed-text expects task prefixes on each text.
function ollamaPrefix(model, inputType) {
  if (!/^nomic-embed-text/.test(model)) return '';
  return inputType === 'query' ? 'search_query: ' : 'search_document: ';
}

export function createOllamaProvider(settings, { env = process.env, fetchImpl = globalThis.fetch, sleep = defaultSleep } = {}) {
  const model = settings.model ?? DEFAULT_OLLAMA_MODEL;
  const host = ollamaHost(env);
  return {
    name: 'ollama',
    key: `ollama:${model}`,
    model,
    remote: true,
    inputTypes: true,
    description: `ollama provider (${model})`,
    async embed(texts, { inputType = 'document', deadline = null, maxRetries = settings.max_retries ?? 2 } = {}) {
      const prefix = ollamaPrefix(model, inputType);
      return embedInBatches(texts, settings.batch_size ?? 64, async (batch) => {
        const body = await postJson(`${host}/api/embed`, {
          model,
          input: batch.map((text) => `${prefix}${prepareEmbeddingText(text)}`),
          truncate: true,
        }, { timeoutMs: settings.timeout_ms ?? 10000, maxRetries, deadline, fetchImpl, sleep, label: 'ollama' });
        return checkVectors(body?.embeddings, batch.length, 'ollama');
      });
    },
  };
}

export function createVoyageProvider(settings, { env = process.env, fetchImpl = globalThis.fetch, sleep = defaultSleep } = {}) {
  const model = settings.model ?? DEFAULT_VOYAGE_MODEL;
  return {
    name: 'voyage',
    key: `voyage:${model}`,
    model,
    remote: true,
    inputTypes: true,
    description: `voyage provider (${model})`,
    async embed(texts, { inputType = 'document', deadline = null, maxRetries = settings.max_retries ?? 2 } = {}) {
      // Read at call time and passed only in the header.
      const apiKey = voyageKey(env);
      if (!apiKey) throw new Error('voyage: VOYAGE_API_KEY is not set');
      return embedInBatches(texts, settings.batch_size ?? 64, async (batch) => {
        const body = await postJson(VOYAGE_EMBEDDINGS_URL, {
          input: batch.map(prepareEmbeddingText),
          model,
          input_type: inputType === 'query' ? 'query' : 'document',
          truncation: true,
        }, { headers: { authorization: `Bearer ${apiKey}` }, timeoutMs: settings.timeout_ms ?? 10000, maxRetries, deadline, fetchImpl, sleep, label: 'voyage' });
        const data = Array.isArray(body?.data) ? [...body.data].sort((left, right) => (left?.index ?? 0) - (right?.index ?? 0)) : null;
        return checkVectors(data?.map((item) => item?.embedding), batch.length, 'voyage');
      });
    },
  };
}

// ---------------------------------------------------------------------------
// auto

// Probe results per fetch implementation, then per host and timeout, so a
// test's mocked fetch never sees another fetch's cached answer.
let probeCache = new WeakMap();

// True when Ollama answers GET /api/tags within the timeout and lists `model`
// (with or without a tag). Never throws.
export async function probeOllama({ env = process.env, fetchImpl = globalThis.fetch, model = DEFAULT_OLLAMA_MODEL, timeoutMs = EMBEDDING_LIMITS.probeTimeoutMs } = {}) {
  if (typeof fetchImpl !== 'function') return { ok: false, reason: 'fetch is not available' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${ollamaHost(env)}/api/tags`, { method: 'GET', signal: controller.signal });
    if (!response.ok) return { ok: false, reason: `ollama answered status ${response.status}` };
    const tags = JSON.parse(await readCappedText(response, 1024 * 1024));
    const names = (Array.isArray(tags?.models) ? tags.models : []).flatMap((item) => [item?.name, item?.model]).filter((name) => typeof name === 'string');
    const pulled = names.some((name) => name === model || name.startsWith(`${model}:`));
    return pulled ? { ok: true } : { ok: false, reason: `ollama is running but ${model} is not pulled` };
  } catch (error) {
    return { ok: false, reason: controller.signal.aborted ? `ollama did not answer within ${timeoutMs}ms` : `ollama is not reachable (${describeFetchError(error, { aborted: false, timeoutMs })})` };
  } finally {
    clearTimeout(timer);
  }
}

export function clearProbeCache() {
  probeCache = new WeakMap();
}

// Picks the provider `auto` means right now: { provider, reason }. The probe
// is cached per process and host; `probeTimeoutMs` bounds it.
export async function resolveAutoProvider({ env = process.env, fetchImpl = globalThis.fetch, probeTimeoutMs = EMBEDDING_LIMITS.probeTimeoutMs } = {}) {
  const override = env[PROVIDER_OVERRIDE_ENV];
  if (['local', 'ollama', 'voyage'].includes(override)) return { provider: override, reason: `${PROVIDER_OVERRIDE_ENV}=${override}` };

  const cacheKey = `${ollamaHost(env)}|${probeTimeoutMs}`;
  const owner = typeof fetchImpl === 'function' ? fetchImpl : resolveAutoProvider;
  if (!probeCache.has(owner)) probeCache.set(owner, new Map());
  const probes = probeCache.get(owner);
  if (!probes.has(cacheKey)) probes.set(cacheKey, probeOllama({ env, fetchImpl, timeoutMs: probeTimeoutMs }));
  const probe = await probes.get(cacheKey);
  if (probe.ok) return { provider: 'ollama', reason: `ollama answered with ${DEFAULT_OLLAMA_MODEL}` };
  if (voyageKey(env)) return { provider: 'voyage', reason: `${probe.reason}; VOYAGE_API_KEY is set` };
  return { provider: 'local', reason: `${probe.reason}; VOYAGE_API_KEY is not set` };
}
