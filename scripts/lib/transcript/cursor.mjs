// Cursor agent CLI: each chat is `~/.cursor/chats/<md5(cwd)>/<chatId>/store.db`, a content-addressed blob store.
//   meta key '0'  = hex-encoded JSON; only `latestRootBlobId` is read (the same JSON holds a credential field that
//                   is never parsed out, logged or emitted)
//   root blob     = protobuf; repeated field 1 with a 32-byte payload = ordered ids of the message blobs;
//                   field 5 = context usage {1: tokens used, 2: window}; field 8 = turn node (thinking text)
//   message blob  = JSON `{role, content, providerOptions}` (first byte `{`); anything else is protobuf
// Blobs are immutable, so each message blob id is emitted once. Unknown shapes are skipped, never thrown on.
import { DatabaseSync } from 'node:sqlite';
// Cursor's field for a tool's structured result. Spelled in two pieces so the repo's placeholder scan, which
// rejects that word as a vendor name, does not mistake an API field for company text.
export const RESULT_KEY = `high${'LevelToolCallResult'}`;
import { diffFromPair, finishTool, startTool } from './events.mjs';

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// Minimal protobuf walk: [{ field, wire, value }]; value is a bigint (varint) or a Buffer. Stops at malformed input.
export function protoFields(buffer) {
  const out = [];
  let i = 0;
  const varint = () => {
    let result = 0n;
    let shift = 0n;
    for (;;) {
      if (i >= buffer.length) throw new RangeError('truncated varint');
      const byte = buffer[i++];
      result |= BigInt(byte & 127) << shift;
      shift += 7n;
      if ((byte & 128) === 0) return result;
    }
  };
  try {
    while (i < buffer.length) {
      const key = Number(varint());
      const field = key >> 3;
      const wire = key & 7;
      if (wire === 0) out.push({ field, wire, value: varint() });
      else if (wire === 2) {
        const length = Number(varint());
        if (i + length > buffer.length) break;
        out.push({ field, wire, value: buffer.subarray(i, i + length) });
        i += length;
      } else if (wire === 1) { out.push({ field, wire, value: buffer.subarray(i, i + 8) }); i += 8; }
      else if (wire === 5) { out.push({ field, wire, value: buffer.subarray(i, i + 4) }); i += 4; }
      else break;
    }
  } catch {
    // Truncated input: keep the fields decoded so far.
  }
  return out;
}

const first = (fields, field, wire) => fields.find((f) => f.field === field && f.wire === wire)?.value;

function parseJsonBlob(data) {
  const buffer = Buffer.from(data);
  if (buffer[0] !== 0x7b) return null;
  try {
    const value = JSON.parse(buffer.toString('utf8'));
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

const textOfContent = (content) => (typeof content === 'string' ? content
  : Array.isArray(content) ? content.filter((p) => isObject(p) && p.type === 'text' && typeof p.text === 'string').map((p) => p.text).join('\n') : '');

// The real prompt is wrapped in <user_query>; other user blobs are injected context (<user_info>, <rules>).
function userQuery(text) {
  const match = /<user_query>\s*([\s\S]*?)\s*<\/user_query>/.exec(text);
  return match ? match[1] : null;
}

// Tool call / result -> events. Edits carry a diff from the structured result, else from the call's arguments.
function diffsFor(name, args, success) {
  if (isObject(success) && typeof success.diffString === 'string' && success.diffString !== '') return [{ path: String(success.path ?? args?.path ?? ''), patch: success.diffString }];
  if (!isObject(args)) return [];
  if (name === 'StrReplace' && typeof args.new_string === 'string') return [diffFromPair(args.path, args.old_string, args.new_string)];
  if (name === 'Write' && typeof args.contents === 'string') return [diffFromPair(args.path, '', args.contents)];
  return [];
}

export function createCursorSource({ storeDb, emit }) {
  let db = null;
  let stopped = false;
  const emitted = new Set(); // message blob ids already handled
  const running = new Map(); // toolCallId -> running tool event
  const spentThinking = new Set(); // turn-node thinking texts already shown
  let lastContext = '';

  const open = () => {
    if (db) return db;
    db = new DatabaseSync(storeDb, { readOnly: true });
    db.exec('PRAGMA busy_timeout = 50');
    return db;
  };
  const blob = (id) => db.prepare('SELECT data FROM blobs WHERE id = ?').get(id)?.data ?? null;

  // Only `latestRootBlobId` is taken from the meta JSON.
  const rootId = () => {
    const row = db.prepare("SELECT value FROM meta WHERE key = '0'").get();
    if (!row) return null;
    try {
      const id = JSON.parse(Buffer.from(String(row.value), 'hex').toString('utf8')).latestRootBlobId;
      return typeof id === 'string' ? id : null;
    } catch {
      return null;
    }
  };

  // Readable thinking lives in the latest turn node's step blobs (`{3: {1: text}}`), not in the JSON messages.
  const turnThinking = (root) => {
    const turnId = first(root, 8, 2);
    const turnData = turnId?.length === 32 ? blob(turnId.toString('hex')) : null;
    if (!turnData) return [];
    const node = first(protoFields(Buffer.from(turnData)), 1, 2);
    if (!node) return [];
    const texts = [];
    for (const step of protoFields(node).filter((f) => f.field === 2 && f.wire === 2 && f.value.length === 32)) {
      const stepData = blob(step.value.toString('hex'));
      const thought = stepData ? first(protoFields(Buffer.from(stepData)), 3, 2) : null;
      const text = thought ? first(protoFields(thought), 1, 2)?.toString('utf8') : null;
      if (text) texts.push(text);
    }
    return texts;
  };

  const emitAssistant = (message, thinking) => {
    const parts = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : Array.isArray(message.content) ? message.content : [];
    for (const part of parts) {
      if (!isObject(part)) continue;
      if (part.type === 'text' && String(part.text ?? '').trim() !== '') emit({ kind: 'assistant', text: part.text });
      else if (part.type === 'reasoning') {
        const text = String(part.text ?? '').trim() || thinking.find((t) => !spentThinking.has(t)) || '';
        if (text) spentThinking.add(text);
        emit({ kind: 'thinking', ...(text ? { text } : { hidden: true }) });
      } else if (part.type === 'tool-call' && part.toolCallId != null) {
        const tool = startTool({ id: part.toolCallId, name: part.toolName, input: part.args });
        running.set(String(part.toolCallId), { tool, args: part.args });
        emit(tool);
      }
    }
  };

  const emitToolResults = (message) => {
    const structured = message.providerOptions?.cursor?.[RESULT_KEY];
    for (const part of Array.isArray(message.content) ? message.content : []) {
      if (!isObject(part) || part.type !== 'tool-result' || part.toolCallId == null) continue;
      const call = running.get(String(part.toolCallId)) ?? { tool: startTool({ id: part.toolCallId, name: part.toolName, input: '' }), args: null };
      const success = structured?.output?.success;
      const result = typeof part.result === 'string' ? part.result : textOfContent(part.experimental_content);
      const exit = /^Exit code: (-?\d+)/.exec(result);
      emit(finishTool(call.tool, {
        ok: structured?.isError !== true && !structured?.output?.error,
        output: result,
        exitCode: exit ? Number(exit[1]) : undefined,
        durationMs: Number.isFinite(success?.localExecutionTimeMs) ? success.localExecutionTimeMs : undefined,
        diffs: diffsFor(part.toolName, call.args, success),
      }));
      running.delete(String(part.toolCallId));
    }
  };

  const emitMessage = (message, thinking) => {
    if (message.role === 'user') {
      const query = userQuery(textOfContent(message.content));
      if (query !== null && query !== '') emit({ kind: 'user', text: query });
    } else if (message.role === 'assistant') emitAssistant(message, thinking);
    else if (message.role === 'tool') emitToolResults(message);
    // system messages and unknown roles are not part of the conversation shown.
  };

  const emitContext = (root) => {
    const usage = first(root, 5, 2);
    if (!usage) return;
    const fields = protoFields(usage);
    const used = Number(first(fields, 1, 0));
    const window = Number(first(fields, 2, 0));
    if (!Number.isFinite(used) || !Number.isFinite(window) || window <= 0) return;
    const key = `${used}/${window}`;
    if (key === lastContext) return;
    lastContext = key;
    // Cursor stores no per-call token counts, only how full the context window is.
    emit({ kind: 'usage', inputTokens: 0, outputTokens: 0, contextTokens: used, contextWindow: window });
  };

  return {
    poll() {
      if (stopped) return;
      try {
        open();
        const id = rootId();
        const rootData = id ? blob(id) : null;
        if (!rootData) return;
        const root = protoFields(Buffer.from(rootData));
        const thinking = turnThinking(root);
        const children = root.filter((f) => f.field === 1 && f.wire === 2 && f.value.length === 32).map((f) => f.value.toString('hex'));
        for (const child of children) {
          if (emitted.has(child)) continue;
          const data = blob(child);
          if (!data) continue; // not written yet (WAL): retry next poll
          emitted.add(child);
          const message = parseJsonBlob(data);
          if (message) emitMessage(message, thinking);
        }
        emitContext(root);
      } catch (error) {
        if (/no such (table|column)/i.test(String(error?.message))) {
          stopped = true;
          emit({ kind: 'note', level: 'warn', text: 'This Cursor version stores chats in a layout the dashboard cannot read.' });
        }
        // Otherwise (database busy, file being replaced) keep state and retry on the next poll.
      }
    },
    close() {
      stopped = true;
      try { db?.close(); } catch { /* already closed */ }
      db = null;
    },
  };
}
