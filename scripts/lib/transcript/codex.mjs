// Codex CLI: every session appends one JSON object per line to a rollout file
// (`~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`) as `{timestamp, ordinal, type, payload}`. The same content is
// often written twice (a `response_item` and an `event_msg/item_completed`), so each kind of content is read from
// ONE of the two, never both. Layout verified against codex 0.178 (see scripts/test-fixtures/transcripts/codex).
import { diffFromPair, finishTool, startTool } from './events.mjs';

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// Context the app injects as user messages; it is never something the person typed.
const INJECTED = /^\s*<(environment_context|user_instructions|app-context)/;
const NO_RESULT = 'No result was recorded before the run ended.';

function windowLabel(minutes) {
  if (minutes === 300) return '5-hour window';
  // Weekly shows up as 10080 and sometimes 10081.
  if (Number.isFinite(minutes) && Math.abs(minutes - 10080) <= 60) return 'Weekly window';
  return `${Math.floor(Number(minutes) / 60) || 0}-hour window`;
}

const textOf = (blocks) => (Array.isArray(blocks)
  ? blocks.map((block) => (typeof block === 'string' ? block : isObject(block) && typeof block.text === 'string' ? block.text : '')).filter(Boolean).join('\n')
  : '');

// function_call_output / custom_tool_call_output carry a string or an array of input_text / input_image blocks.
function outputText(output) {
  if (typeof output === 'string') return output;
  if (!Array.isArray(output)) return '';
  return output.map((block) => (isObject(block) && block.type === 'input_text' ? String(block.text ?? '') : isObject(block) && block.type === 'input_image' ? '[image not shown]' : '')).filter(Boolean).join('\n');
}

// exec_command output: "Chunk ID..\nWall time: 0.05 seconds\nProcess exited with code 0\n..Output:\n<text>".
export function parseExecOutput(output) {
  const exit = /Process exited with code (-?\d+)/.exec(output);
  const wall = /Wall time: ([\d.]+) seconds/.exec(output);
  const marker = output.indexOf('Output:\n');
  return {
    exitCode: exit ? Number(exit[1]) : undefined,
    durationMs: wall ? Math.round(Number(wall[1]) * 1000) : undefined,
    text: marker >= 0 ? output.slice(marker + 'Output:\n'.length) : output,
  };
}

// The `*** Update File: path` sections of an apply_patch body, as one diff per file.
export function diffsFromPatchText(patch) {
  const diffs = [];
  let current = null;
  for (const line of String(patch ?? '').split('\n')) {
    const header = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(line);
    if (header) { current = { path: header[2], lines: [] }; diffs.push(current); continue; }
    if (line.startsWith('*** ') || !current) continue; // Begin/End Patch, Move to
    current.lines.push(line);
  }
  return diffs.map((d) => ({ path: d.path, patch: d.lines.join('\n').trim() })).filter((d) => d.patch !== '');
}

function diffsFromChanges(changes) {
  const diffs = [];
  for (const [path, change] of Object.entries(isObject(changes) ? changes : {})) {
    if (!isObject(change)) continue;
    if (typeof change.unified_diff === 'string' && change.unified_diff !== '') diffs.push({ path, patch: change.unified_diff });
    else if (typeof change.content === 'string') diffs.push(diffFromPair(path, '', change.content));
  }
  return diffs.filter((diff) => diff.patch !== '');
}

function parseJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

export function createCodexAdapter(emit) {
  const tools = new Map(); // call id -> running tool event (exec_command)
  const patches = new Map(); // call id -> held apply_patch call, shown only if no FileChange item arrives
  const handledPatches = new Set(); // call ids already shown from a FileChange item
  const webQueries = new Set(); // a web search is written both as response_item and as item_completed
  let model = null;
  let contextWindow = null;
  let maxTotal = -1;
  let lastLimits = '';

  const onItem = (item, ts) => {
    switch (item.type) {
      case 'UserMessage': {
        const text = textOf(item.content);
        if (text.trim() !== '' && !INJECTED.test(text)) emit({ kind: 'user', text, ts });
        break;
      }
      case 'AgentMessage': {
        const text = textOf(item.content);
        if (text.trim() !== '') emit({ kind: 'assistant', text, ts, ...(item.phase ? { phase: item.phase === 'final_answer' ? 'final' : item.phase } : {}) });
        break;
      }
      case 'Reasoning': {
        const text = textOf(item.summary_text).trim();
        emit({ kind: 'thinking', ts, ...(text ? { text } : { hidden: true }) });
        break;
      }
      case 'CommandExecution': {
        const argv = Array.isArray(item.command) ? item.command : [String(item.command ?? '')];
        // ["/bin/zsh","-lc","<script>"]: show the script, not the wrapper.
        const command = argv.length >= 3 && /^-\w*c$/.test(argv[argv.length - 2]) ? argv[argv.length - 1] : argv.join(' ');
        const secs = Number(item.duration?.secs ?? 0); const nanos = Number(item.duration?.nanos ?? 0);
        emit(finishTool(startTool({ id: item.id, name: 'command_execution', input: { command }, ts }), {
          ok: item.status !== 'failed' && (item.exit_code == null || item.exit_code === 0),
          output: item.aggregated_output, exitCode: item.exit_code, durationMs: Number.isFinite(secs + nanos) ? Math.round(secs * 1000 + nanos / 1e6) : undefined, ts,
        }));
        break;
      }
      case 'FileChange': {
        const diffs = diffsFromChanges(item.changes);
        handledPatches.add(String(item.id));
        patches.delete(String(item.id));
        const paths = Object.keys(isObject(item.changes) ? item.changes : {});
        const ok = item.status !== 'failed';
        emit(finishTool(startTool({ id: item.id, name: 'apply_patch', input: paths.join(', '), ts }), { ok, output: ok ? item.stdout : item.stderr || item.stdout, diffs, ts }));
        break;
      }
      case 'McpToolCall': {
        const result = isObject(item.result) ? item.result : {};
        const secs = Number(item.duration?.secs ?? 0); const nanos = Number(item.duration?.nanos ?? 0);
        emit(finishTool(startTool({ id: item.id, name: `mcp__${item.server}__${item.tool}`, input: item.arguments, ts }), {
          ok: item.status !== 'failed' && result.isError !== true, output: textOf(result.content), durationMs: Number.isFinite(secs + nanos) ? Math.round(secs * 1000 + nanos / 1e6) : undefined, ts,
        }));
        break;
      }
      case 'WebSearch':
        emitWebSearch(item.id, item.query, ts);
        break;
      case 'Plan':
        emit(finishTool(startTool({ id: item.id, name: 'update_plan', input: '', ts }), { ok: true, output: String(item.text ?? ''), ts }));
        break;
      case 'ContextCompaction':
        emit({ kind: 'note', text: 'Conversation compacted', ts });
        break;
      default: break;
    }
  };

  const emitWebSearch = (id, query, ts) => {
    const text = String(query ?? '');
    if (text === '' || webQueries.has(text)) return;
    webQueries.add(text);
    emit(finishTool(startTool({ id: id ?? `web:${webQueries.size}`, name: 'web_search', input: { query: text }, ts }), { ok: true, ts }));
  };

  const onTokenCount = (payload, ts) => {
    const info = payload.info;
    if (isObject(info) && isObject(info.total_token_usage)) {
      const total = info.total_token_usage;
      if (Number.isFinite(info.model_context_window)) contextWindow = info.model_context_window;
      const sum = Number(total.total_tokens ?? 0);
      // Duplicate lines happen and the counters only grow: keep the largest, never add up.
      if (sum > maxTotal) {
        maxTotal = sum;
        const cached = Number(total.cached_input_tokens ?? 0);
        const last = isObject(info.last_token_usage) ? info.last_token_usage : null;
        emit({
          kind: 'usage', ts,
          inputTokens: Math.max(0, Number(total.input_tokens ?? 0) - cached), outputTokens: Number(total.output_tokens ?? 0),
          cacheReadTokens: cached, reasoningTokens: Number(total.reasoning_output_tokens ?? 0),
          ...(Number.isFinite(total.cache_write_input_tokens) ? { cacheWriteTokens: total.cache_write_input_tokens } : {}),
          ...(model ? { model } : {}),
          ...(last && Number.isFinite(last.input_tokens) ? { contextTokens: last.input_tokens } : {}),
          ...(contextWindow ? { contextWindow } : {}),
        });
      }
    }
    const limits = payload.rate_limits;
    if (!isObject(limits)) return;
    if (limits.limit_id === 'premium' && !isObject(limits.primary) && !isObject(limits.secondary)) {
      emit({ kind: 'note', level: 'warn', text: 'Codex usage limit reached: no plan window is available.', ts });
      return;
    }
    // Other buckets (a model-specific limit) would overwrite the main windows in the header.
    if (limits.limit_id != null && limits.limit_id !== 'codex') return;
    const windows = [];
    for (const id of ['primary', 'secondary']) {
      const w = limits[id];
      if (!isObject(w) || !Number.isFinite(w.used_percent)) continue;
      windows.push({ id, label: windowLabel(w.window_minutes), usedPct: w.used_percent, resetsAt: Number.isFinite(w.resets_at) ? w.resets_at * 1000 : null });
    }
    if (!windows.length) return;
    const event = { kind: 'limits', windows, ...(limits.plan_type ? { plan: limits.plan_type } : {}), source: 'codex rollout' };
    const key = JSON.stringify(event);
    if (key === lastLimits) return;
    lastLimits = key;
    emit({ ...event, ts });
  };

  const onEventMsg = (payload, ts) => {
    switch (payload.type) {
      case 'item_completed': if (isObject(payload.item)) onItem(payload.item, ts); break;
      case 'token_count': onTokenCount(payload, ts); break;
      case 'task_started':
        if (Number.isFinite(payload.model_context_window)) contextWindow = payload.model_context_window;
        emit({ kind: 'status', state: 'running', ts });
        break;
      case 'task_complete': {
        const error = isObject(payload.error) ? payload.error : null;
        if (!error) { emit({ kind: 'status', state: 'done', ts }); break; }
        const text = String(error.message ?? 'The turn reported an error.');
        const limited = error.codex_error_info === 'usage_limit_exceeded';
        emit({ kind: 'error', text, ts });
        emit({ kind: 'status', state: limited ? 'limit' : 'failed', text: limited ? text : undefined, ts });
        break;
      }
      case 'turn_aborted':
        emit({ kind: 'note', level: 'warn', text: `Turn ${payload.reason ?? 'aborted'}`, ts });
        break;
      default: break;
    }
  };

  const onResponseItem = (payload, ts) => {
    switch (payload.type) {
      case 'function_call': {
        if (payload.name !== 'exec_command' || !payload.call_id) break;
        const args = parseJson(payload.arguments);
        const tool = startTool({ id: payload.call_id, name: 'exec_command', input: { command: isObject(args) ? args.cmd : '' }, ts, detail: isObject(args) && typeof args.cmd === 'string' && args.cmd.includes('\n') ? args.cmd : undefined });
        tools.set(payload.call_id, tool);
        emit(tool);
        break;
      }
      case 'function_call_output': {
        const tool = tools.get(payload.call_id);
        if (!tool) break;
        const parsed = parseExecOutput(outputText(payload.output));
        emit(finishTool(tool, { ok: parsed.exitCode == null || parsed.exitCode === 0, output: parsed.text, exitCode: parsed.exitCode, durationMs: parsed.durationMs, ts }));
        tools.delete(payload.call_id);
        break;
      }
      case 'custom_tool_call':
        // The matching FileChange item (it has the real diff) usually follows; wait to see whether it does.
        if (payload.name === 'apply_patch' && payload.call_id && !handledPatches.has(String(payload.call_id))) patches.set(String(payload.call_id), { patch: String(payload.input ?? ''), ts });
        break;
      case 'custom_tool_call_output': {
        const held = patches.get(String(payload.call_id));
        if (!held) break;
        patches.delete(String(payload.call_id));
        const raw = outputText(payload.output);
        const parsed = parseJson(raw);
        const exit = isObject(parsed?.metadata) ? parsed.metadata.exit_code : undefined;
        const diffs = diffsFromPatchText(held.patch);
        emit(finishTool(startTool({ id: payload.call_id, name: 'apply_patch', input: diffs.map((d) => d.path).join(', '), ts: held.ts }), {
          ok: exit == null || exit === 0, output: isObject(parsed) && typeof parsed.output === 'string' ? parsed.output : raw, diffs, ts,
        }));
        break;
      }
      case 'web_search_call':
        emitWebSearch(undefined, payload.action?.query ?? payload.action?.queries?.[0], ts);
        break;
      default: break;
    }
  };

  return {
    feed(line) {
      const event = parseJson(line);
      if (!isObject(event) || !isObject(event.payload)) return false;
      const ts = event.timestamp;
      switch (event.type) {
        case 'event_msg': onEventMsg(event.payload, ts); return true;
        case 'response_item': onResponseItem(event.payload, ts); return true;
        case 'turn_context':
          if (typeof event.payload.model === 'string') model = event.payload.model;
          return true;
        default: return false; // session_meta, world_state, token_usage_record, ...: nothing to draw
      }
    },
    end() {
      // Calls still without a result when the stream stops: say so instead of spinning forever.
      for (const tool of tools.values()) emit({ ...tool, status: 'error', output: NO_RESULT });
      for (const [id, held] of patches) {
        const diffs = diffsFromPatchText(held.patch);
        emit({ ...startTool({ id, name: 'apply_patch', input: diffs.map((d) => d.path).join(', '), ts: held.ts }), status: 'error', output: NO_RESULT, ...(diffs.length ? { diffs } : {}) });
      }
      tools.clear();
      patches.clear();
    },
  };
}
