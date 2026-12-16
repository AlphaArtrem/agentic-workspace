// One worker's live transcript. The orchestrator feeds it the worker's stdout/stderr and calls poll() on a
// timer; the session turns whatever the app exposes (its stdout stream, or the session file or database it
// writes) into normalised events on an event log, and says so plainly when it can only show raw output.
//
//   claude    stdout stream-json (live)                    codex     rollout file found by the thread id on stdout
//   copilot   events.jsonl of a pre-assigned session id    opencode  its SQLite database, session id on stdout
//   cursor    chat store.db found by workspace + start     agy       brain transcript, conversation id on stdout
//   other     raw output lines
import { homedir } from 'node:os';
import { createAgyAdapter } from './agy.mjs';
import { createClaudeAdapter } from './claude.mjs';
import { createCodexAdapter } from './codex.mjs';
import { createCopilotAdapter } from './copilot.mjs';
import { createCursorSource } from './cursor.mjs';
import { copilotEventsPath, locateAgyTranscript, locateCodexRollout, locateCursorChat, opencodeDbPath } from './locate.mjs';
import { createOpencodeSource } from './opencode.mjs';
import { oneLine } from './events.mjs';
import { createFileTail } from './tail.mjs';

const MAX_LINE = 4 * 1024 * 1024;
const jsonOrNull = (line) => {
  if (!/^\s*[{[]/.test(line)) return null;
  try { return JSON.parse(line); } catch { return null; }
};

// A driver reacts to stdout JSON lines (`stdoutJson`), looks for the native session (`poll`), and closes up
// (`end`). Each gets `emit` and the context.
function claudeDriver({ emit }) {
  const adapter = createClaudeAdapter(emit);
  let envelope = null;
  return {
    stdoutJson(event, line) {
      if (event.type === 'result') envelope = line; // the run's final summary, in the shape `--output-format json` prints
      return adapter.feed(line);
    },
    poll() {},
    end() { adapter.end(); },
    envelope: () => envelope,
  };
}

// Tails a JSON-lines file once it is located, feeding each line to `adapter`.
function fileTailDriver({ adapter, locate, onStdout, envelope }) {
  let tail = null;
  let file = null;
  const pump = () => {
    if (!tail) {
      file = locate();
      if (!file) return;
      tail = createFileTail(file);
    }
    for (const line of tail.read()) adapter.feed(line);
  };
  return {
    located: () => file,
    envelope: () => envelope?.() ?? null,
    stdoutJson: (event, line) => onStdout?.(event, line),
    poll: pump,
    end() {
      pump();
      if (tail) for (const line of tail.flush()) adapter.feed(line);
      adapter.end();
    },
  };
}

function codexDriver({ emit, home, env }) {
  const adapter = createCodexAdapter(emit);
  let threadId = null;
  const driver = fileTailDriver({
    adapter,
    locate: () => (threadId ? locateCodexRollout(home, threadId, env) : null),
    onStdout(event) {
      if (event.type === 'thread.started') threadId = event.thread_id ?? threadId;
      else if (event.type === 'turn.failed' || event.type === 'error') emit({ kind: 'error', text: String(event.error?.message ?? event.message ?? 'The run failed.') });
      else if (event.type === 'item.completed' && event.item?.type === 'agent_message' && typeof event.item.text === 'string' && !driver.located()) emit({ kind: 'assistant', text: event.item.text });
    },
  });
  return driver;
}

function copilotDriver({ emit, home, sessionId }) {
  return fileTailDriver({ adapter: createCopilotAdapter(emit), locate: () => copilotEventsPath(home, sessionId) });
}

function agyDriver({ emit, home }) {
  let conversationId = null;
  let envelope = null;
  return fileTailDriver({
    adapter: createAgyAdapter(emit),
    locate: () => (conversationId ? locateAgyTranscript(home, conversationId) : null),
    onStdout(event) {
      if (event.event === 'init') conversationId = event.conversation_id ?? conversationId;
      else if (event.event === 'result' && event.result && typeof event.result === 'object') envelope = JSON.stringify(event.result);
    },
    envelope: () => envelope,
  });
}

// SQLite-backed apps: poll() reads what changed since the last call.
function opencodeDriver({ emit, home, env }) {
  let source = null;
  let sessionId = null;
  const open = () => {
    if (source || !sessionId) return;
    const dbPath = opencodeDbPath(home, env);
    if (dbPath) source = createOpencodeSource({ dbPath, sessionId, emit });
  };
  return {
    stdoutJson(event) { if (typeof event.sessionID === 'string') sessionId ??= event.sessionID; },
    poll() { open(); source?.poll(); },
    end() { open(); source?.poll(); source?.close(); },
  };
}

function cursorDriver({ emit, home, cwd, startedAtMs }) {
  let source = null;
  const open = () => {
    if (source) return;
    const chat = locateCursorChat(home, cwd, startedAtMs);
    if (chat) source = createCursorSource({ storeDb: chat.store, emit });
  };
  return {
    stdoutJson() {},
    poll() { open(); source?.poll(); },
    end() { open(); source?.poll(); source?.close(); },
  };
}

const DRIVERS = { claude: claudeDriver, codex: codexDriver, copilot: copilotDriver, agy: agyDriver, opencode: opencodeDriver, cursor: cursorDriver };

export function createTranscriptSession({ harness, cwd, startedAtMs = Date.now(), prompt, sessionId, log, home = homedir(), env = process.env }) {
  let sawStatus = false;
  let failedPoll = false;
  let lastLimits = null;
  const emit = (event) => {
    if (event?.kind === 'status') sawStatus = true;
    if (event?.kind === 'limits' && Array.isArray(event.windows)) lastLimits = event;
    return log.emit(event);
  };
  const make = DRIVERS[harness];
  const driver = make ? make({ emit, home, env, cwd, startedAtMs, sessionId }) : null;
  const raw = { lines: [], stdoutRest: '' };
  const flushRaw = () => {
    if (raw.lines.length === 0) return;
    emit({ kind: 'assistant', raw: true, text: raw.lines.join('\n') });
    raw.lines = [];
  };
  if (prompt) emit({ kind: 'user', text: prompt, ts: new Date(startedAtMs).toISOString(), brief: true });
  emit({ kind: 'status', state: 'running' });
  sawStatus = false; // the opening status does not count as the run having finished

  const onLine = (line) => {
    if (line.trim() === '') return;
    const parsed = jsonOrNull(line);
    if (driver && parsed && !Array.isArray(parsed)) {
      try {
        driver.stdoutJson(parsed, line);
        return;
      } catch (error) {
        emit({ kind: 'note', level: 'warn', text: `Could not read an output line: ${oneLine(error.message, 120)}` });
        return;
      }
    }
    raw.lines.push(line);
    if (raw.lines.length >= 200) flushRaw();
  };

  const poll = () => {
    try {
      driver?.poll();
      failedPoll = false;
    } catch (error) {
      if (!failedPoll) emit({ kind: 'note', level: 'warn', text: `Live transcript source unavailable: ${oneLine(error.message, 120)}` });
      failedPoll = true;
    }
    flushRaw();
  };

  return {
    stdout(text) {
      raw.stdoutRest += text;
      const lines = raw.stdoutRest.split('\n');
      raw.stdoutRest = lines.pop() ?? '';
      if (raw.stdoutRest.length > MAX_LINE) { lines.push(raw.stdoutRest); raw.stdoutRest = ''; }
      for (const line of lines) onLine(line);
    },
    stderr(text) {
      const tail = oneLine(String(text).trim().split('\n').filter(Boolean).slice(-1)[0] ?? '', 240);
      if (tail) emit({ kind: 'note', level: 'warn', text: tail });
    },
    poll,
    // The run's final summary as the app's plain JSON output prints it (claude, agy), or null. Read from the
    // live stream so a long run whose captured stdout hit its size cap still has its verdict and usage.
    envelope: () => driver?.envelope?.() ?? null,
    // The newest plan-limit reading the app reported during the run: { windows, plan?, source } or null.
    limits: () => lastLimits,
    finish({ exitCode = null, error = null } = {}) {
      if (raw.stdoutRest.trim() !== '') { onLine(raw.stdoutRest); raw.stdoutRest = ''; }
      try { driver?.end(); } catch (caught) { emit({ kind: 'note', level: 'warn', text: `Transcript closing failed: ${oneLine(caught.message, 120)}` }); }
      flushRaw();
      if (error) emit({ kind: 'error', text: oneLine(error, 240) });
      if (!sawStatus) emit({ kind: 'status', state: exitCode === 0 && !error ? 'done' : 'failed', ...(exitCode != null ? { text: `exit ${exitCode}` } : {}) });
    },
  };
}
