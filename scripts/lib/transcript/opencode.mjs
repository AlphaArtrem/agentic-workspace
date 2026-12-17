// OpenCode 2.5.x keeps sessions in a SQLite database (`~/.local/share/opencode/opencode.db`, WAL mode) using an
// event-sourced layout: `session_message` (one row per user/assistant/idle/synthetic message, ordered by `seq`) and
// `session_part` (reasoning/text/tool parts of an assistant message, keyed by (message_id, ordinal)). Rows are
// UPDATED IN PLACE while a message streams, so a poll re-reads by `time_updated` and uses a per-row signature to
// emit only what changed. Only these two tables are read; credential/account tables are never touched.
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { finishTool, startTool } from './events.mjs';

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const signatureOf = (row) => `${row.time_updated}:${createHash('md5').update(String(row.data)).digest('hex')}`;
// Other OpenCode versions may lack these tables or columns; that is permanent, unlike a busy database.
const SCHEMA_MISSING = /no such (table|column)/i;

function parseData(text) {
  try {
    const value = JSON.parse(text);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

const contentText = (content) => (Array.isArray(content)
  ? content.map((block) => (isObject(block) && typeof block.text === 'string' ? block.text : '')).filter(Boolean).join('\n')
  : '');

// One tool part -> a running event, or the finished event when it is already terminal.
export function toolEvent(part) {
  const state = isObject(part.state) ? part.state : {};
  const time = isObject(part.time) ? part.time : {};
  const base = startTool({ id: part.id ?? part.call_id, name: part.name, input: state.input, ts: time.created ?? null });
  if (state.status !== 'completed' && state.status !== 'error') return base;
  const metadata = isObject(state.metadata) ? state.metadata : {};
  const diffs = (Array.isArray(metadata.files) ? metadata.files : [])
    .filter((file) => isObject(file) && typeof file.patch === 'string' && file.patch !== '')
    .map((file) => ({ path: String(file.file ?? ''), patch: file.patch }));
  const exitCode = Number.isInteger(metadata.exit) ? metadata.exit : undefined;
  const failed = state.status === 'error' || (exitCode !== undefined && exitCode !== 0);
  return finishTool(base, {
    ok: !failed,
    output: state.status === 'error' ? (state.error?.message ?? 'Tool failed') : contentText(state.content),
    exitCode,
    durationMs: Number.isFinite(time.completed) && Number.isFinite(time.ran) ? time.completed - time.ran : undefined,
    diffs, ts: time.completed ?? null,
  });
}

export function createOpencodeSource({ dbPath, sessionId, emit }) {
  let db = null;
  let stopped = false;
  let cursor = 0; // newest time_updated seen; rows at exactly the cursor are re-read and filtered by signature
  const seen = new Map(); // row key -> signature already emitted
  const usageByMessage = new Map(); // assistant message id -> { tokens, model }

  const open = () => {
    if (db) return db;
    db = new DatabaseSync(dbPath, { readOnly: true });
    db.exec('PRAGMA busy_timeout = 50');
    return db;
  };

  // True when the row changed since it was last handled; records the new signature.
  const isNew = (key, row) => {
    const signature = signatureOf(row);
    if (seen.get(key) === signature) return false;
    seen.set(key, signature);
    return true;
  };

  const emitUsage = () => {
    const total = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 };
    let model = null;
    for (const entry of usageByMessage.values()) {
      total.inputTokens += Number(entry.tokens.input) || 0;
      total.outputTokens += Number(entry.tokens.output) || 0;
      total.reasoningTokens += Number(entry.tokens.reasoning) || 0;
      total.cacheReadTokens += Number(entry.tokens.cache?.read) || 0;
      total.cacheWriteTokens += Number(entry.tokens.cache?.write) || 0;
      model = entry.model ?? model;
    }
    // Cost is deliberately not reported: plan-billed providers show 0 and the dashboard does not show spend.
    emit({ kind: 'usage', ...total, ...(model ? { model } : {}) });
  };

  const emitPart = (row, message, isLast) => {
    const data = parseData(row.data);
    if (!data) return;
    const ts = row.time_created ?? null;
    if (data.type === 'tool') {
      if (isNew(`p:${row.message_id}:${row.ordinal}`, row)) emit(toolEvent({ ...data, id: data.id ?? row.call_id }));
      return;
    }
    // Text and reasoning grow while streaming: emit once, when the part can no longer change (a later part exists
    // or the message is complete).
    const key = `p:${row.message_id}:${row.ordinal}`;
    if (seen.has(key) || (isLast && !message.time?.completed)) return;
    seen.set(key, signatureOf(row));
    if (data.type === 'text') {
      if (String(data.text ?? '').trim() !== '') emit({ kind: 'assistant', text: data.text, ts });
    } else if (data.type === 'reasoning') {
      const text = String(data.text ?? '').trim();
      emit({ kind: 'thinking', ts, ...(text ? { text } : { hidden: true }) });
    }
  };

  const emitAssistant = (row, message) => {
    const parts = db.prepare('SELECT message_id, ordinal, call_id, time_created, time_updated, data FROM session_part WHERE message_id = ? ORDER BY ordinal').all(row.id);
    parts.forEach((part, index) => emitPart(part, message, index === parts.length - 1));
    if (isObject(message.tokens) && isNew(`u:${row.id}`, { time_updated: row.time_updated, data: JSON.stringify(message.tokens) })) {
      usageByMessage.set(row.id, { tokens: message.tokens, model: message.model?.id });
      emitUsage();
    }
    if (isObject(message.error) && isNew(`e:${row.id}`, { time_updated: 0, data: message.error.message })) {
      emit({ kind: 'error', text: String(message.error.message ?? message.error.type ?? 'Assistant error'), ts: message.time?.completed ?? null });
    }
  };

  const emitMessage = (row) => {
    const message = parseData(row.data);
    if (!message) return;
    const ts = message.time?.created ?? row.time_created ?? null;
    switch (row.type) {
      case 'user':
        if (isNew(`m:${row.id}`, row) && String(message.text ?? '').trim() !== '') emit({ kind: 'user', text: message.text, ts });
        break;
      case 'assistant':
        emitAssistant(row, message);
        break;
      case 'synthetic':
        if (isNew(`m:${row.id}`, row)) emit({ kind: 'note', text: `Subagent result: ${message.description ?? message.metadata?.agent ?? 'finished'}`, level: 'info', ts });
        break;
      case 'idle':
        if (isNew(`m:${row.id}`, row) && isObject(message.error)) emit({ kind: 'error', text: String(message.error.message ?? 'Run failed'), ts });
        break;
      default: break;
    }
  };

  // Messages whose own row or any part changed since the cursor, in seq order.
  const changedMessages = (conn) => {
    const ids = new Set();
    for (const row of conn.prepare('SELECT id FROM session_message WHERE session_id = ? AND time_updated >= ?').all(sessionId, cursor)) ids.add(row.id);
    for (const row of conn.prepare('SELECT DISTINCT message_id AS id FROM session_part WHERE session_id = ? AND time_updated >= ?').all(sessionId, cursor)) ids.add(row.id);
    const rows = [];
    const fetch = conn.prepare('SELECT id, type, seq, time_created, time_updated, data FROM session_message WHERE id = ?');
    for (const id of ids) { const row = fetch.get(id); if (row) rows.push(row); }
    return rows.sort((a, b) => a.seq - b.seq);
  };

  const newestUpdate = (conn) => {
    const messages = conn.prepare('SELECT MAX(time_updated) AS t FROM session_message WHERE session_id = ?').get(sessionId);
    const parts = conn.prepare('SELECT MAX(time_updated) AS t FROM session_part WHERE session_id = ?').get(sessionId);
    return Math.max(Number(messages?.t) || 0, Number(parts?.t) || 0);
  };

  return {
    poll() {
      if (stopped) return;
      try {
        const conn = open();
        // Read the high-water mark first: a row updated after it is picked up (again) by the next poll.
        const newest = newestUpdate(conn);
        const rows = changedMessages(conn);
        for (const row of rows) emitMessage(row);
        // Advance only after a whole successful pass, so a failure retries the same rows.
        cursor = Math.max(cursor, newest);
      } catch (error) {
        if (SCHEMA_MISSING.test(String(error?.message))) {
          stopped = true;
          emit({ kind: 'note', level: 'warn', text: 'This OpenCode version stores sessions in a layout the dashboard cannot read.' });
        }
        // Anything else (SQLITE_BUSY, a file mid-rotation) is transient: keep the cursor and try again next poll.
      }
    },
    close() {
      stopped = true;
      try { db?.close(); } catch { /* already closed */ }
      db = null;
    },
  };
}
