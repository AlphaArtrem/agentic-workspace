// Claude Code: `claude -p --output-format stream-json --verbose` prints one JSON event per line while the
// worker runs. Each API message arrives as several `assistant` events (one per content block); tool results
// arrive later as `user` events carrying `tool_result` blocks keyed by `tool_use_id`. Plan limits come from
// `rate_limit_event`. Layout verified against claude 2.1.323 (see scripts/test-fixtures/transcripts/claude).
import { CAPS, maskThenClip, diffFromHunks, diffFromPair, finishTool, startTool } from './events.mjs';

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const WINDOW_LABELS = { five_hour: '5-hour window', seven_day: 'Weekly window' };

// Plain text of a tool_result `content`: a string, or blocks of text / image / tool_reference.
export function toolResultText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((block) => {
    if (typeof block === 'string') return block;
    if (!isObject(block)) return '';
    if (block.type === 'text') return String(block.text ?? '');
    if (block.type === 'image') return '[image not shown]';
    if (block.type === 'tool_reference') return `[tool: ${block.tool_name ?? 'reference'}]`;
    return '';
  }).filter(Boolean).join('\n');
}

const INJECTED = /^\s*(?:<(system-reminder|command-|local-command|user-prompt-submit-hook)|Stop hook feedback:)/;

function diffsFor(toolName, input, sidecar) {
  const diffs = [];
  const patch = isObject(sidecar) ? sidecar.structuredPatch : null;
  if (Array.isArray(patch) && patch.length) {
    diffs.push(diffFromHunks(sidecar.filePath ?? input?.file_path, patch));
  } else if (isObject(sidecar?.bashEditDiff) && Array.isArray(sidecar.bashEditDiff.files)) {
    for (const file of sidecar.bashEditDiff.files) diffs.push(diffFromHunks(file.filePath, file.hunks));
  } else if (toolName === 'Edit' && isObject(input) && typeof input.new_string === 'string') {
    diffs.push(diffFromPair(input.file_path, input.old_string, input.new_string));
  } else if (toolName === 'Write' && isObject(input) && typeof input.content === 'string') {
    diffs.push(diffFromPair(input.file_path, '', input.content));
  } else if (toolName === 'MultiEdit' && isObject(input) && Array.isArray(input.edits)) {
    for (const edit of input.edits.slice(0, 20)) diffs.push(diffFromPair(input.file_path, edit?.old_string, edit?.new_string));
  }
  return diffs.filter((diff) => diff.patch !== '');
}

export function createClaudeAdapter(emit) {
  const tools = new Map(); // tool_use id -> the running tool event
  const seen = new Set(); // event uuids already shown (the same line must never be drawn twice)
  const usageByMessage = new Map(); // api message id -> latest usage
  let finalUsage = null;
  let model = null;

  const emitUsage = () => {
    let inputTokens = 0; let outputTokens = 0; let cacheReadTokens = 0; let cacheWriteTokens = 0;
    const total = finalUsage ?? [...usageByMessage.values()].reduce((sum, u) => ({
      input_tokens: sum.input_tokens + (u.input_tokens ?? 0), output_tokens: sum.output_tokens + (u.output_tokens ?? 0),
      cache_read_input_tokens: sum.cache_read_input_tokens + (u.cache_read_input_tokens ?? 0),
      cache_creation_input_tokens: sum.cache_creation_input_tokens + (u.cache_creation_input_tokens ?? 0),
    }), { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
    inputTokens = total.input_tokens ?? 0; outputTokens = total.output_tokens ?? 0;
    cacheReadTokens = total.cache_read_input_tokens ?? 0; cacheWriteTokens = total.cache_creation_input_tokens ?? 0;
    emit({ kind: 'usage', inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, ...(model ? { model } : {}) });
  };

  const onAssistant = (event) => {
    const message = event.message;
    if (!isObject(message) || !Array.isArray(message.content)) return;
    if (message.model && message.model !== '<synthetic>') model = message.model;
    const parent = event.parent_tool_use_id || undefined;
    const ts = event.timestamp;
    message.content.forEach((block, index) => {
      if (!isObject(block)) return;
      const key = `${event.uuid ?? message.id}:${index}`;
      if (seen.has(key)) return;
      seen.add(key);
      if (block.type === 'text' && String(block.text ?? '').trim() !== '') {
        emit({ kind: 'assistant', text: block.text, ts, ...(parent ? { parent } : {}) });
      } else if (block.type === 'thinking') {
        const text = String(block.thinking ?? '').trim();
        emit({ kind: 'thinking', ts, ...(text ? { text } : { hidden: true }), ...(Number.isFinite(event.thinkingDurationMs) ? { durationMs: event.thinkingDurationMs } : {}) });
      } else if (block.type === 'tool_use') {
        const tool = startTool({ id: block.id, name: block.name, input: block.input, ts, parent, detail: detailFor(block) });
        tools.set(block.id, { tool, input: block.input, name: block.name });
        emit(tool);
      }
    });
  };

  const onUser = (event) => {
    const message = event.message;
    if (!isObject(message)) return;
    const content = message.content;
    if (typeof content === 'string') {
      if (event.isMeta !== true && !INJECTED.test(content) && content.trim() !== '') emit({ kind: 'user', text: content, ts: event.timestamp });
      return;
    }
    if (!Array.isArray(content)) return;
    for (const block of content) {
      if (!isObject(block)) continue;
      if (block.type === 'text' && event.isMeta !== true && !INJECTED.test(block.text ?? '') && String(block.text ?? '').trim() !== '') {
        emit({ kind: 'user', text: block.text, ts: event.timestamp });
      } else if (block.type === 'tool_result') {
        const pending = tools.get(block.tool_use_id);
        if (!pending) continue;
        const sidecar = event.tool_use_result ?? event.toolUseResult;
        const ok = block.is_error !== true;
        const output = toolResultText(block.content);
        const exitCode = isObject(sidecar) && Number.isInteger(sidecar.exitCode) ? sidecar.exitCode : undefined;
        emit(finishTool(pending.tool, { ok, output, exitCode, diffs: ok ? diffsFor(pending.name, pending.input, sidecar) : [], ts: event.timestamp }));
        tools.delete(block.tool_use_id);
      }
    }
  };

  const onRateLimit = (event) => {
    const info = event.rate_limit_info;
    if (!isObject(info) || !isObject(info.unifiedWindows)) return;
    const windows = [];
    for (const [id, label] of Object.entries(WINDOW_LABELS)) {
      const w = info.unifiedWindows[id];
      if (!isObject(w) || !Number.isFinite(w.utilization)) continue;
      // `utilization` is a 0-1 fraction in every sample seen (0.35 beside 40% in the app); a value above 1 is read as a percentage.
      const fraction = w.utilization > 1 ? w.utilization / 100 : w.utilization;
      windows.push({ id, label, usedPct: Math.round(fraction * 1000) / 10, resetsAt: Number.isFinite(w.resetsAt) ? w.resetsAt * 1000 : null, status: w.status ?? null });
    }
    if (windows.length) emit({ kind: 'limits', windows, source: 'claude rate_limit_event', ...(info.status && info.status !== 'allowed' ? { note: `Status: ${info.status}` } : {}) });
  };

  return {
    feed(line) {
      let event;
      try { event = JSON.parse(line); } catch { return false; }
      if (!isObject(event)) return false;
      switch (event.type) {
        case 'system':
          if (event.subtype === 'init') {
            // A run restarted by a hook initialises again; the same model is not announced twice.
            if (event.model !== model) emit({ kind: 'note', text: `Started on ${event.model ?? 'the default model'}`, ts: event.timestamp });
            if (event.model) model = event.model;
          } else if (event.subtype === 'api_error') {
            emit({ kind: 'error', text: String(event.error?.message ?? event.error ?? 'API error'), ts: event.timestamp });
          } else if (event.subtype === 'permission_denied') {
            emit({ kind: 'note', level: 'warn', text: `Not allowed: ${event.tool_name ?? 'tool'} (${maskThenClip(event.message ?? event.decision_reason ?? 'needs approval', 160)})` });
          }
          return true;
        case 'assistant': onAssistant(event); return true;
        case 'user': onUser(event); return true;
        case 'rate_limit_event': onRateLimit(event); return true;
        case 'stream_event': {
          const inner = event.event;
          if (isObject(inner) && inner.type === 'message_delta' && isObject(inner.usage) && event.api_message_id && !event.parent_tool_use_id) {
            usageByMessage.set(event.api_message_id, { ...usageByMessage.get(event.api_message_id), ...inner.usage });
            emitUsage();
          }
          return true;
        }
        case 'result':
          if (isObject(event.usage)) { finalUsage = event.usage; }
          if (isObject(event.modelUsage)) model = Object.keys(event.modelUsage)[0] ?? model;
          emitUsage();
          if (event.is_error === true) emit({ kind: 'error', text: String(event.result ?? 'The run reported an error.') });
          emit({ kind: 'status', state: event.is_error === true ? 'failed' : 'done' });
          return true;
        default: return false;
      }
    },
    end() {
      // Tools still running when the stream stops never got a result: say so instead of spinning forever.
      for (const { tool } of tools.values()) emit({ ...tool, status: 'error', output: 'No result was recorded before the run ended.' });
      tools.clear();
    },
  };
}

function detailFor(block) {
  const input = block.input;
  if (block.name === 'Bash' && isObject(input) && typeof input.command === 'string' && input.command.includes('\n')) return maskThenClip(input.command, CAPS.detail);
  return undefined;
}
