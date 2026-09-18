// Agent transcript parsing for the automatic session-close hook.
//
// Reads a harness transcript (JSONL) and extracts what a session did: the
// shell commands it ran, the files it edited, the scripts it created, and the
// commands that failed and never later succeeded. Two line shapes are
// understood:
//
// - Claude Code: `{ type: "assistant" | "user", message: { content: [...] } }`
//   with `tool_use` blocks (`id`, `name`, `input`) and `tool_result` blocks
//   (`tool_use_id`, `is_error`, `content`), plus `toolUseResult` on user lines.
// - Codex rollouts: `{ type: "response_item", payload: {...} }` with
//   `function_call` (`exec_command` / `shell`) and `function_call_output`, and
//   `custom_tool_call` for `apply_patch`.
//
// Neither format is a stable public interface, so unknown lines are skipped
// and a transcript that yields nothing is not an error. Pure: no file access.
import { open } from 'node:fs/promises';
import { isAbsolute, relative } from 'node:path';

// Transcripts can be large; callers read at most this many trailing bytes.
export const TRANSCRIPT_TAIL_BYTES = 16 * 1024 * 1024;

// Reads at most the last TRANSCRIPT_TAIL_BYTES of a transcript, dropping a
// partial first line.
export async function readTranscriptTail(path, size) {
  const start = Math.max(0, size - TRANSCRIPT_TAIL_BYTES);
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(size - start);
    await handle.read(buffer, 0, buffer.length, start);
    const text = buffer.toString('utf8');
    return start === 0 ? text : text.slice(text.indexOf('\n') + 1);
  } finally {
    await handle.close();
  }
}

export const TRANSCRIPT_LIMITS = Object.freeze({
  commands: 50,
  files: 50,
  failures: 5,
  scripts: 10,
  command: 300,
  error: 200,
});

const SHELL_TOOLS = new Set(['Bash', 'exec_command', 'shell', 'local_shell', 'container.exec']);
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const SCRIPT_DIRS = /^(?:scripts|bin|tools)\//;

// Commands whose non-zero exit is routine (no match, file absent, differs),
// so a failure says nothing durable about the project.
const ROUTINE_COMMANDS = new Set([
  'cat', 'cd', 'cmp', 'command', 'diff', 'echo', 'false', 'find', 'grep', 'head', 'ls', 'pgrep',
  'pwd', 'rg', 'stat', 'tail', 'test', 'type', 'wc', 'which', '[',
]);

// Tool errors that come from the harness or the user rather than the command:
// permission refusals, interrupts, and hook blocks (including our own guard).
const NON_COMMAND_ERRORS = /doesn't want to proceed|did not want to proceed|user rejected|was rejected|interrupted by user|\[Request interrupted|hook error|blocked by|permission denied by|aw-memory guard/i;

function oneLine(text, limit) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > limit ? `${value.slice(0, limit - 3)}...` : value;
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((item) => (typeof item === 'string' ? item : item?.text ?? '')).join('\n');
  }
  return '';
}

// First informative line of tool output, skipping exit-code and timing lines.
function errorLine(output) {
  const line = String(output ?? '').split(/\r?\n/)
    .map((item) => item.trim())
    .find((item) => item !== ''
      && !/^(?:error: )?exit code:? \d+$/i.test(item)
      && !/^(?:chunk id|wall time|process exited with code|original token count|output):?/i.test(item));
  return line ? oneLine(line, TRANSCRIPT_LIMITS.error) : '';
}

function firstWord(command) {
  return command.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, '').split(/\s+/)[0] ?? '';
}

// Paths inside the root become root-relative; others stay absolute.
function projectPath(path, root) {
  if (typeof path !== 'string' || path.trim() === '') return null;
  if (!root || !isAbsolute(path)) return path.replace(/\\/g, '/');
  const inside = relative(root, path).replace(/\\/g, '/');
  return inside !== '' && !inside.startsWith('../') && !isAbsolute(inside) ? inside : path;
}

// `*** Add File: p`, `*** Update File: p`, `*** Delete File: p`, `*** Move to: p`.
export function patchPaths(patch) {
  const paths = [];
  for (const match of String(patch ?? '').matchAll(/^\*\*\* (Add|Update|Delete) File: (.+)$|^\*\*\* Move to: (.+)$/gm)) {
    paths.push({ path: (match[2] ?? match[3]).trim(), added: match[1] === 'Add' });
  }
  return paths;
}

// Codex shell calls take `cmd` (string) or `command` (argv, often
// `["bash", "-lc", "<script>"]`).
function codexCommand(argumentsText) {
  let args;
  try {
    args = typeof argumentsText === 'string' ? JSON.parse(argumentsText) : argumentsText;
  } catch {
    return '';
  }
  if (typeof args?.cmd === 'string') return args.cmd;
  if (Array.isArray(args?.command)) {
    const argv = args.command.map(String);
    if (argv.length === 3 && /(?:^|\/)(?:ba|z)?sh$/.test(argv[0]) && /^-l?c$/.test(argv[1])) return argv[2];
    return argv.join(' ');
  }
  return typeof args?.command === 'string' ? args.command : '';
}

function codexExitCode(output) {
  const text = typeof output === 'string' ? output : textOf(output?.content ?? output?.output ?? '');
  const match = text.match(/Process exited with code (\d+)|Exit code:? (\d+)/i);
  if (match) return Number(match[1] ?? match[2]);
  try {
    const parsed = JSON.parse(text);
    if (Number.isInteger(parsed?.metadata?.exit_code)) return parsed.metadata.exit_code;
  } catch {
    // Plain output without a JSON envelope: no exit code to read.
  }
  return null;
}

function codexOutputText(output) {
  const text = typeof output === 'string' ? output : textOf(output?.content ?? '');
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed?.output === 'string') return parsed.output;
  } catch {
    // Not JSON; the text is the output.
  }
  return text;
}

function createState(root) {
  return { root, calls: new Map(), commands: [], files: [], scripts: [], runs: [], lines: 0, skipped: 0 };
}

function recordShellCall(state, id, command) {
  if (typeof command !== 'string' || command.trim() === '') return;
  state.calls.set(id, { kind: 'shell', command: command.trim() });
  state.commands.push(command.trim());
}

function recordEdit(state, path, { added = false } = {}) {
  const normalized = projectPath(path, state.root);
  if (!normalized) return;
  state.files.push(normalized);
  if (added && SCRIPT_DIRS.test(normalized)) state.scripts.push(normalized);
}

function recordShellResult(state, id, { failed, output }) {
  const call = state.calls.get(id);
  if (!call || call.kind !== 'shell') return;
  state.runs.push({ command: call.command, failed, error: failed ? errorLine(output) : '', output: failed ? String(output ?? '') : '' });
}

function handleClaudeLine(state, line) {
  if (line.isSidechain) return;
  const content = line.message?.content;
  if (!Array.isArray(content)) return;

  if (line.type === 'assistant') {
    for (const block of content) {
      if (block?.type !== 'tool_use') continue;
      if (block.name === 'Bash') recordShellCall(state, block.id, block.input?.command);
      else if (EDIT_TOOLS.has(block.name)) {
        state.calls.set(block.id, { kind: 'edit', name: block.name, path: block.input?.file_path ?? block.input?.notebook_path });
      }
    }
    return;
  }

  if (line.type !== 'user') return;
  for (const block of content) {
    if (block?.type !== 'tool_result') continue;
    const call = state.calls.get(block.tool_use_id);
    if (!call) continue;
    if (call.kind === 'shell') {
      recordShellResult(state, block.tool_use_id, { failed: block.is_error === true, output: textOf(block.content) });
    } else if (block.is_error !== true) {
      const created = call.name === 'Write' && (line.toolUseResult?.type === 'create' || /created successfully/i.test(textOf(block.content)));
      recordEdit(state, call.path, { added: created });
    }
  }
}

function handleCodexLine(state, payload) {
  if (payload.type === 'function_call' && SHELL_TOOLS.has(payload.name)) {
    recordShellCall(state, payload.call_id, codexCommand(payload.arguments));
  } else if (payload.type === 'function_call_output') {
    const exitCode = codexExitCode(payload.output);
    recordShellResult(state, payload.call_id, { failed: exitCode !== null && exitCode !== 0, output: codexOutputText(payload.output) });
  } else if (payload.type === 'custom_tool_call' && payload.name === 'apply_patch') {
    state.calls.set(payload.call_id, { kind: 'patch', paths: patchPaths(payload.input) });
  } else if (payload.type === 'custom_tool_call_output') {
    const call = state.calls.get(payload.call_id);
    const exitCode = codexExitCode(payload.output);
    if (call?.kind === 'patch' && (exitCode === null || exitCode === 0)) {
      call.paths.forEach((entry) => recordEdit(state, entry.path, { added: entry.added }));
    }
  }
}

// A failure worth a candidate: not routine, not a harness or user refusal,
// with some output beyond the exit code, and never later run successfully.
function lastingFailures(runs) {
  const lastRun = new Map();
  runs.forEach((run) => lastRun.set(run.command, run));
  const failures = [];
  const seen = new Set();
  for (const run of runs) {
    if (!run.failed || seen.has(run.command)) continue;
    seen.add(run.command);
    if (!lastRun.get(run.command).failed) continue;
    if (ROUTINE_COMMANDS.has(firstWord(run.command))) continue;
    if (run.error === '' || NON_COMMAND_ERRORS.test(run.output)) continue;
    failures.push({ command: oneLine(run.command, TRANSCRIPT_LIMITS.command), error: run.error });
  }
  return failures.slice(-TRANSCRIPT_LIMITS.failures);
}

function uniqueTail(values, limit) {
  const unique = [...new Set(values)];
  return unique.slice(Math.max(0, unique.length - limit));
}

// Parses transcript text. `root` makes edited paths root-relative. Returns
// { format, lines, skipped, commands, files, scripts, failures }; lists are
// deduplicated and bounded (most recent kept).
export function parseTranscript(text, { root = null } = {}) {
  const state = createState(root);
  let claude = 0;
  let codex = 0;

  for (const raw of String(text ?? '').split(/\r?\n/)) {
    if (raw.trim() === '') continue;
    state.lines += 1;
    let line;
    try {
      line = JSON.parse(raw);
    } catch {
      state.skipped += 1;
      continue;
    }
    if (line === null || typeof line !== 'object') {
      state.skipped += 1;
    } else if (line.type === 'response_item' && line.payload && typeof line.payload === 'object') {
      codex += 1;
      handleCodexLine(state, line.payload);
    } else if (line.type === 'assistant' || line.type === 'user') {
      claude += 1;
      handleClaudeLine(state, line);
    }
  }

  let format = 'unknown';
  if (claude > 0 || codex > 0) format = claude >= codex ? 'claude' : 'codex';
  return {
    format,
    lines: state.lines,
    skipped: state.skipped,
    commands: uniqueTail(state.commands.map((command) => oneLine(command, 2000)), TRANSCRIPT_LIMITS.commands),
    files: uniqueTail(state.files, TRANSCRIPT_LIMITS.files),
    scripts: uniqueTail(state.scripts, TRANSCRIPT_LIMITS.scripts),
    failures: lastingFailures(state.runs),
  };
}

// Session-close input for a parsed transcript. Failures and new scripts are
// written as a session summary (`## Failed`, `## Artifacts`) so the sessions
// importer's parser turns them into candidates that cite `<ref>:<line>`.
// Commands and edited files are context only: they let those candidates cite
// the commands and changed files they name.
export function sessionCloseInputFromTranscript(parsed) {
  const lines = [];
  if (parsed.failures.length > 0) {
    lines.push('## Failed', ...parsed.failures.map((failure) => `- Command failed during an agent session and was not re-run successfully: \`${failure.command}\` (${failure.error})`), '');
  }
  if (parsed.scripts.length > 0) {
    lines.push('## Artifacts', ...parsed.scripts.map((path) => `- New script added during an agent session: ${path}`), '');
  }
  const input = {};
  if (lines.length > 0) input.summary = lines.join('\n');
  if (parsed.commands.length > 0) input.commands = parsed.commands;
  if (parsed.files.length > 0) input.changed = parsed.files;
  return input;
}
