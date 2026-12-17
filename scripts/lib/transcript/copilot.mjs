// GitHub Copilot CLI: `~/.copilot/session-state/<id>/events.jsonl` gets one `{type, data, id, timestamp}` event
// per line as the session runs. A tool is announced in `assistant.message.toolRequests`, runs between
// `tool.execution_start` and `tool.execution_complete` (paired by `toolCallId`; parallel calls may complete out
// of order), and every model call writes a `session.usage_record`. Copilot keeps no plan limits locally, so no
// limits event is ever emitted. Layout verified against copilot 1.0.127 (see scripts/test-fixtures/transcripts/copilot).
import { maskThenClip, diffFromPair, finishTool, startTool } from './events.mjs';

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const NO_RESULT = 'No result was recorded before the run ended.';
const HUNK = /^@@ /m;

// Where a unified diff of several files switches to the next one.
function splitDiff(text) {
  return String(text).split(/^(?=diff --git )/m).filter((part) => HUNK.test(part));
}

function diffsFor(data, args) {
  const detailed = typeof data.result?.detailedContent === 'string' ? data.result.detailedContent.replace(/^\n+/, '') : '';
  const edits = Array.isArray(data.fileEdits) ? data.fileEdits.filter((edit) => isObject(edit) && typeof edit.path === 'string') : [];
  if (HUNK.test(detailed)) {
    const parts = splitDiff(detailed);
    return parts.map((patch, index) => {
      const header = /^diff --git a\/(\S+)/.exec(patch);
      const path = parts.length === edits.length ? edits[index].path : edits[0]?.path && parts.length === 1 ? edits[0].path : header ? `/${header[1]}` : args?.path ?? '';
      return { path, patch: patch.trim() };
    });
  }
  // No diff text reported: fall back to the edit arguments.
  if (!isObject(args)) return [];
  if (typeof args.new_str === 'string') return [diffFromPair(args.path, args.old_str, args.new_str)];
  if (typeof args.file_text === 'string') return [diffFromPair(args.path, '', args.file_text)];
  return [];
}

// "<shellId: 1 completed with exit code 0>" trails shell output; the exit code is reported separately.
function stripShellTrailer(text) {
  const stripped = text.replace(/\n?<shellId: [^>]*>\s*$/, '');
  return stripped.trim() === '' ? text : stripped;
}

// A raw apply_patch body ("*** Update File: path") as the list of files it touches.
function patchFiles(patch) {
  return [...String(patch).matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((match) => match[1]).join(', ');
}

export function createCopilotAdapter(emit) {
  const tools = new Map(); // toolCallId -> { tool, args, name, startMs }
  const announced = new Map(); // toolCallId -> toolRequests entry (used if a start line is missing)
  const chunks = new Map(); // messageId -> { parts[], count, data, ts } while a split message is incomplete
  const thought = new Set(); // messageIds whose reasoning was already shown
  const usageSeen = new Set();
  const agentParent = new Map(); // agentId -> toolCallId of the task that spawned it
  const totals = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, premiumRequests: 0, nanoAiu: 0 };
  let model = null;

  const parentOf = (event) => (event.agentId ? agentParent.get(event.agentId) : undefined);
  const withParent = (parent) => (parent ? { parent } : {});

  const begin = (event, { id, name, args, title, mcp }) => {
    const parent = parentOf(event);
    const patch = typeof args === 'string' && args.startsWith('*** Begin Patch');
    const command = isObject(args) && typeof args.command === 'string' && args.command.includes('\n') ? args.command : undefined;
    const base = startTool({ id, name: mcp ? `mcp__${mcp.server}__${mcp.tool}` : name, input: patch ? patchFiles(args) : args, ts: event.timestamp, parent, detail: command, mcp });
    const tool = title && !mcp ? { ...base, title } : base;
    tools.set(id, { tool, args, name, startMs: Date.parse(event.timestamp) });
    emit(tool);
    return tools.get(id);
  };

  const onMessage = (event) => {
    const data = event.data;
    const parent = parentOf(event);
    for (const request of Array.isArray(data.toolRequests) ? data.toolRequests : []) {
      if (isObject(request) && request.toolCallId) announced.set(request.toolCallId, request);
    }
    if (typeof data.reasoningText === 'string' && data.reasoningText.trim() !== '' && !thought.has(data.messageId)) {
      thought.add(data.messageId);
      emit({ kind: 'thinking', text: data.reasoningText.trim(), ts: event.timestamp, ...withParent(parent) });
    }
    let content = typeof data.content === 'string' ? data.content : '';
    // A long message can arrive in numbered pieces: show it once, when the last piece is in.
    if (Number.isInteger(data.chunkIndex) && Number.isInteger(data.chunkCount) && data.chunkCount > 1) {
      const key = data.messageId ?? event.id;
      const held = chunks.get(key) ?? { parts: [], count: data.chunkCount, data, ts: event.timestamp };
      held.parts[data.chunkIndex] = content;
      chunks.set(key, held);
      if (held.parts.filter((part) => part !== undefined).length < held.count) return;
      chunks.delete(key);
      content = held.parts.join('');
    }
    if (content.trim() !== '') emit({ kind: 'assistant', text: content, ts: event.timestamp, ...(data.phase ? { phase: data.phase === 'final_answer' ? 'final' : data.phase } : {}), ...withParent(parent) });
  };

  const onStart = (event) => {
    const data = event.data;
    if (!data.toolCallId || tools.has(data.toolCallId)) return;
    const request = announced.get(data.toolCallId) ?? {};
    const server = data.mcpServerName ?? request.mcpServerName;
    const tool = data.mcpToolName ?? request.mcpToolName;
    begin(event, {
      id: data.toolCallId, name: data.toolName ?? request.name, args: data.arguments ?? request.arguments,
      title: data.toolTitle ?? request.toolTitle, ...(server && tool ? { mcp: { server, tool } } : {}),
    });
  };

  const onComplete = (event) => {
    const data = event.data;
    if (!data.toolCallId) return;
    let pending = tools.get(data.toolCallId);
    if (!pending) {
      const request = announced.get(data.toolCallId);
      if (!request) return; // a result for a call that was never seen
      pending = begin(event, { id: data.toolCallId, name: request.name, args: request.arguments, title: request.toolTitle, ...(request.mcpServerName && request.mcpToolName ? { mcp: { server: request.mcpServerName, tool: request.mcpToolName } } : {}) });
    }
    const ok = data.success !== false;
    const raw = ok ? String(data.result?.content ?? '') : String(data.error?.message ?? data.result?.content ?? 'The tool failed.');
    const exitCode = Number.isInteger(data.shellExecution?.exitCode) ? data.shellExecution.exitCode : undefined;
    const endMs = Date.parse(event.timestamp);
    emit(finishTool(pending.tool, {
      ok, output: ok && exitCode !== undefined ? stripShellTrailer(raw) : raw, exitCode,
      durationMs: Number.isFinite(endMs - pending.startMs) ? endMs - pending.startMs : undefined,
      diffs: ok ? diffsFor(data, pending.args) : [], ts: event.timestamp,
    }));
    tools.delete(data.toolCallId);
  };

  const onUsage = (event) => {
    const usage = event.data?.usage;
    if (!isObject(usage)) return;
    const acct = isObject(usage.accounting) ? usage.accounting : {};
    const id = acct.usageId ?? (acct.sequence != null ? `${acct.sourceSessionId ?? ''}:${acct.sequence}` : null);
    if (id != null) {
      if (usageSeen.has(id)) return;
      usageSeen.add(id);
    }
    const num = (value) => (Number.isFinite(value) ? value : 0);
    const cached = num(usage.cacheReadTokens);
    // inputTokens counts cached tokens too; report the fresh part so the two never overlap.
    totals.inputTokens += Math.max(0, num(usage.inputTokens) - cached);
    totals.cacheReadTokens += cached;
    totals.cacheWriteTokens += num(usage.cacheWriteTokens);
    totals.outputTokens += num(usage.outputTokens);
    totals.reasoningTokens += num(usage.reasoningTokens);
    totals.premiumRequests += num(usage.cost);
    totals.nanoAiu += num(usage.copilotUsage?.totalNanoAiu);
    if (typeof usage.model === 'string') model = usage.model;
    emit({ kind: 'usage', ts: event.timestamp, ...totals, ...(model ? { model } : {}) });
  };

  const subagentNote = (event, verb, level) => {
    const data = event.data;
    const name = data.agentDisplayName ?? data.agentName ?? 'agent';
    emit({ kind: 'note', ts: event.timestamp, ...(level ? { level } : {}), text: `Subagent ${name} ${verb}${data.error ? `: ${maskThenClip(data.error?.message ?? data.error, 160)}` : ''}` });
  };

  return {
    feed(line) {
      let event;
      try { event = JSON.parse(line); } catch { return false; }
      if (!isObject(event) || typeof event.type !== 'string') return false;
      const data = isObject(event.data) ? event.data : {};
      const ev = { ...event, data };
      switch (event.type) {
        case 'user.message':
          if (typeof data.content === 'string' && data.content.trim() !== '') emit({ kind: 'user', text: data.content, ts: event.timestamp });
          return true;
        case 'assistant.message': onMessage(ev); return true;
        case 'tool.execution_start': onStart(ev); return true;
        case 'tool.execution_complete': onComplete(ev); return true;
        case 'session.usage_record': onUsage(ev); return true;
        case 'session.error': emit({ kind: 'error', text: String(data.message ?? data.errorType ?? 'Session error'), ts: event.timestamp }); return true;
        case 'session.compaction_start': emit({ kind: 'note', text: 'Compacting the conversation', ts: event.timestamp }); return true;
        case 'session.compaction_complete':
          emit({ kind: 'note', text: `Conversation compacted${Number.isFinite(data.tokensRemoved) ? ` (${data.tokensRemoved} tokens removed)` : ''}`, ts: event.timestamp });
          return true;
        case 'subagent.started':
          if (event.agentId && data.toolCallId) agentParent.set(event.agentId, data.toolCallId);
          subagentNote(ev, 'started');
          return true;
        case 'subagent.completed': subagentNote(ev, 'finished'); return true;
        case 'subagent.failed': subagentNote(ev, 'failed', 'warn'); return true;
        case 'session.shutdown': emit({ kind: 'status', state: 'done', ts: event.timestamp }); return true;
        default: return false; // hook.*, system.message, instruction.update, tool_baseline, turn markers, ...
      }
    },
    end() {
      for (const { parts, data, ts } of chunks.values()) {
        const content = parts.filter((part) => part !== undefined).join('');
        if (content.trim() !== '') emit({ kind: 'assistant', text: content, ts, ...(data.phase ? { phase: data.phase === 'final_answer' ? 'final' : data.phase } : {}) });
      }
      chunks.clear();
      for (const { tool } of tools.values()) emit({ ...tool, status: 'error', output: NO_RESULT });
      tools.clear();
    },
  };
}
