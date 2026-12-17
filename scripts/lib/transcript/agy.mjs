// Antigravity (`agy`): `brain/<id>/.system_generated/logs/transcript_full.jsonl`, one JSON object per step:
//   USER_INPUT, PLANNER_RESPONSE (thinking, content, tool_calls, token counts), GENERIC (a tool result),
//   SYSTEM_MESSAGE, ERROR_MESSAGE, CHECKPOINT (context compaction; ignored).
// Tool calls carry no id: the result of call i of a planner step N is the GENERIC step N + 1 + i, so calls are
// matched to results by step order (with a first-in-first-out fallback when the indexes do not line up).
import { maskThenClip, finishTool, oneLine, startTool } from './events.mjs';

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// Every args value is itself a JSON-encoded string ("\"/tmp/a\"", "3000"): decode each, keep the raw text otherwise.
export function parseArgs(args) {
  if (!isObject(args)) return {};
  const out = {};
  for (const [key, value] of Object.entries(args)) {
    if (typeof value !== 'string') { out[key] = value; continue; }
    try { out[key] = JSON.parse(value); } catch { out[key] = value; }
  }
  // The shared summariser looks for `path`; agy spells it `Path`.
  if (out.path === undefined && typeof out.Path === 'string') out.path = out.Path;
  return out;
}

const tsOf = (line) => { const ms = Date.parse(line.created_at); return Number.isFinite(ms) ? ms : null; };

// "<USER_REQUEST>\n...\n</USER_REQUEST>\n<ADDITIONAL_METADATA>..." -> the request text.
function userText(content) {
  const match = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/.exec(String(content ?? ''));
  return match ? match[1] : String(content ?? '').trim();
}

// "Created At: ..\nCompleted At: ..\n<result>" -> the result.
const resultText = (content) => String(content ?? '').replace(/^Created At:[^\n]*\n(Completed At:[^\n]*\n)?/, '');

export function createAgyAdapter(emit) {
  const handled = new Set(); // step_index values already emitted; a re-fed line is ignored
  const byStep = new Map(); // result step_index -> running tool event
  const queue = []; // running tools in call order, for the fallback match
  const usageBySteps = new Map(); // planner step_index -> token counts
  let model = null;

  const emitUsage = () => {
    const total = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
    for (const u of usageBySteps.values()) {
      total.inputTokens += u.input;
      total.outputTokens += u.output;
      total.cacheReadTokens += u.cacheRead;
    }
    emit({ kind: 'usage', ...total, ...(model ? { model } : {}) });
  };

  // Per the spec, `input_tokens` and `cache_read_tokens` are separate counters (total = input + output, cache read
  // reported alongside), so input is NOT reduced or increased by cache reads.
  const onPlanner = (line, ts) => {
    if (typeof line.thinking === 'string') {
      const text = line.thinking.trim();
      emit({ kind: 'thinking', ts, ...(text ? { text } : { hidden: true }) });
    }
    if (typeof line.content === 'string' && line.content.trim() !== '') emit({ kind: 'assistant', text: line.content, ts });
    (Array.isArray(line.tool_calls) ? line.tool_calls : []).forEach((call, index) => {
      if (!isObject(call)) return;
      const resultStep = Number(line.step_index) + 1 + index;
      const tool = startTool({ id: `agy-${resultStep}`, name: call.name, input: parseArgs(call.args), ts });
      byStep.set(resultStep, tool);
      queue.push(tool);
      emit(tool);
    });
    if (Number.isFinite(line.input_tokens) || Number.isFinite(line.output_tokens)) {
      usageBySteps.set(line.step_index, { input: Number(line.input_tokens) || 0, output: Number(line.output_tokens) || 0, cacheRead: Number(line.cache_read_tokens) || 0 });
      model = line.model ?? model;
      emitUsage();
    }
  };

  const onResult = (line, ts) => {
    let tool = byStep.get(Number(line.step_index));
    if (!tool) tool = queue[0];
    if (!tool) return; // a result with no known call: nothing to attach it to
    byStep.delete(Number(line.step_index));
    queue.splice(queue.indexOf(tool), 1);
    const failed = line.status === 'ERROR' || typeof line.error === 'string';
    emit(finishTool(tool, { ok: !failed, output: failed ? (line.error ?? resultText(line.content)) : resultText(line.content), ts }));
  };

  return {
    feed(raw) {
      let line;
      try { line = JSON.parse(raw); } catch { return; } // partial or malformed lines are ignored
      if (!isObject(line) || !Number.isInteger(line.step_index)) return;
      const key = `${line.type}:${line.step_index}`;
      if (handled.has(key)) return;
      handled.add(key);
      const ts = tsOf(line);
      switch (line.type) {
        case 'USER_INPUT': {
          const text = userText(line.content);
          if (text !== '') emit({ kind: 'user', text, ts });
          break;
        }
        case 'PLANNER_RESPONSE': onPlanner(line, ts); break;
        case 'GENERIC': onResult(line, ts); break;
        case 'SYSTEM_MESSAGE': if (line.content) emit({ kind: 'note', text: oneLine(line.content, 200), level: 'info', ts }); break;
        case 'ERROR_MESSAGE': emit({ kind: 'error', text: maskThenClip(line.error ?? line.content ?? 'Error', 2000), ts }); break;
        default: break; // CHECKPOINT and unknown types
      }
    },
    end() {
      byStep.clear();
      queue.length = 0;
    },
  };
}
