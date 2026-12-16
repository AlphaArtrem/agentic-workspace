// Pure settings edits for the skill-nudge hook (Claude Code PostToolBatch).
//
// Ownership: a hook is ours when its command mentions AW_SKILLS_NUDGE_HOOK
// (aw-memory's marker, AW_MEMORY_BIN, is different on purpose, so neither
// installer removes the other's hooks). Every other hook and setting is kept;
// merge is idempotent and removal drops containers it leaves empty.
//
// The command runs node on `${AW_SKILLS_NUDGE_HOOK:-<absolute path>}` and exits
// 0 when the file is missing, so a moved workspace never breaks the harness.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stableNodePath } from './memory/hook-install.mjs';

export const NUDGE_EVENT = 'PostToolBatch';
export const NUDGE_MARKER = 'AW_SKILLS_NUDGE_HOOK';
export const NUDGE_TIMEOUT_SECONDS = 5;
export const NUDGE_HOOK_PATH = fileURLToPath(new URL('../skill-nudge-hook.mjs', import.meta.url));
export const ANTIGRAVITY_NUDGE_BUNDLE = 'aw-skill-nudge';
export const ANTIGRAVITY_NUDGE_MATCHER = 'read_file|edit_file|write_file|run_command|invoke_subagent';

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Same escaping as binShellWord in memory/hook-install.mjs: inside double
// quotes, `\`, `"`, `$`, backquote, and `}` get a backslash.
export function nudgeCommand(path = NUDGE_HOOK_PATH) {
  const escaped = String(path).replace(/[\\"$`}]/g, (char) => `\\${char}`);
  return `f="\${${NUDGE_MARKER}:-${escaped}}"; [ -f "$f" ] || exit 0; exec node "$f"`;
}

// Antigravity executes hooks via `sh -c` on POSIX and `cmd /c` on Windows, and
// requires valid JSON (`{}`) on stdout when the script is missing or fails.
// Pin both the Node runtime and the hook path so user-level hooks cannot be
// redirected via PATH or broken by environment variable expansion.
export function antigravityNudgeCommand(path = NUDGE_HOOK_PATH, { platform = process.platform, runtime = stableNodePath({ platform }) } = {}) {
  const resolvedPath = /^[A-Za-z]:[\\/]/.test(String(path)) ? String(path) : resolve(String(path));
  if (platform === 'win32') {
    const winRuntime = String(runtime).replace(/["%]/g, '');
    const winPath = resolvedPath.replace(/["%]/g, '');
    return `if exist "${winRuntime}" (if exist "${winPath}" ("${winRuntime}" "${winPath}" --antigravity || echo {}) else echo {}) else (echo {}) & rem ${NUDGE_MARKER}`;
  }
  const shQuote = (value) => `'${String(value).replaceAll("'", `'"'"'`)}'`;
  const unixPath = shQuote(resolvedPath);
  const unixRuntime = shQuote(runtime);
  return `[ -f ${unixPath} ] && [ -x ${unixRuntime} ] || { printf '{}\\n'; exit 0; }; ${unixRuntime} ${unixPath} --antigravity || { printf '{}\\n'; exit 0; } # ${NUDGE_MARKER}`;
}

export function isNudgeCommand(command) {
  return typeof command === 'string' && command.includes(NUDGE_MARKER);
}

const isOurs = (hook) => isNudgeCommand(hook?.command);

function eventGroups(settings) {
  if (settings.hooks === undefined) return [];
  if (settings.hooks === null || typeof settings.hooks !== 'object' || Array.isArray(settings.hooks)) {
    throw new TypeError('"hooks" is not an object');
  }
  const groups = settings.hooks[NUDGE_EVENT];
  if (groups === undefined) return [];
  if (!Array.isArray(groups)) throw new TypeError(`"hooks.${NUDGE_EVENT}" is not an array`);
  return groups;
}

// True when the settings carry our hook. Malformed hooks count as not installed.
export function nudgeHookInstalled(settings) {
  try {
    return eventGroups(settings).some((group) => Array.isArray(group?.hooks) && group.hooks.some(isOurs));
  } catch {
    // Status must never throw on a settings file we would refuse to edit.
    return false;
  }
}

// Pure: settings with our hook added, or refreshed where it already is.
export function mergeNudgeHook(settings, command = nudgeCommand()) {
  const next = structuredClone(settings);
  const groups = eventGroups(next);
  const wanted = { type: 'command', command, timeout: NUDGE_TIMEOUT_SECONDS };
  const owner = groups.find((group) => Array.isArray(group?.hooks) && group.hooks.some(isOurs));
  if (owner) owner.hooks = owner.hooks.map((hook) => (isOurs(hook) ? { ...hook, ...wanted } : hook));
  else groups.push({ hooks: [wanted] });
  next.hooks ??= {};
  next.hooks[NUDGE_EVENT] = groups;
  return next;
}

// Pure: settings with our hook removed; an emptied group, event, or `hooks` goes too.
export function removeNudgeHook(settings) {
  const next = structuredClone(settings);
  let groups;
  try {
    groups = eventGroups(next);
  } catch {
    // Nothing of ours can live in a malformed block; leave it for the user.
    return next;
  }
  const kept = groups.flatMap((group) => {
    if (!Array.isArray(group?.hooks)) return [group];
    const hooks = group.hooks.filter((hook) => !isOurs(hook));
    if (hooks.length === group.hooks.length) return [group];
    return hooks.length > 0 ? [{ ...group, hooks }] : [];
  });
  if (kept.length > 0) next.hooks[NUDGE_EVENT] = kept;
  else if (next.hooks) delete next.hooks[NUDGE_EVENT];
  if (next.hooks && Object.keys(next.hooks).length === 0) delete next.hooks;
  return next;
}

// ---- Antigravity hooks.json (`"aw-skill-nudge"` top-level bundle) ----

export function antigravityNudgeHookInstalled(settings) {
  try {
    if (!isPlainObject(settings)) return false;
    const bundle = settings[ANTIGRAVITY_NUDGE_BUNDLE];
    if (!isPlainObject(bundle)) return false;
    const postToolOk = Array.isArray(bundle.PostToolUse) && bundle.PostToolUse.some(
      (group) => group?.matcher === ANTIGRAVITY_NUDGE_MATCHER && Array.isArray(group?.hooks) && group.hooks.some(isOurs),
    );
    const postInvokeOk = Array.isArray(bundle.PostInvocation) && bundle.PostInvocation.some(isOurs);
    return postToolOk && postInvokeOk;
  } catch {
    return false;
  }
}

export function mergeAntigravityNudgeHook(settings, command = antigravityNudgeCommand()) {
  if (!isPlainObject(settings)) throw new TypeError('settings is not an object');
  const next = structuredClone(settings);
  const existing = next[ANTIGRAVITY_NUDGE_BUNDLE];
  if (existing !== undefined && !isPlainObject(existing)) {
    throw new TypeError(`"${ANTIGRAVITY_NUDGE_BUNDLE}" is not an object`);
  }
  if (existing?.PostToolUse !== undefined && !Array.isArray(existing.PostToolUse)) {
    throw new TypeError(`"${ANTIGRAVITY_NUDGE_BUNDLE}.PostToolUse" is not an array`);
  }
  if (existing?.PostInvocation !== undefined && !Array.isArray(existing.PostInvocation)) {
    throw new TypeError(`"${ANTIGRAVITY_NUDGE_BUNDLE}.PostInvocation" is not an array`);
  }
  const wanted = { type: 'command', command, timeout: NUDGE_TIMEOUT_SECONDS };
  next[ANTIGRAVITY_NUDGE_BUNDLE] = {
    ...(existing ?? {}),
    PostToolUse: [{ matcher: ANTIGRAVITY_NUDGE_MATCHER, hooks: [wanted] }],
    PostInvocation: [wanted],
  };
  return next;
}

export function removeAntigravityNudgeHook(settings) {
  if (!isPlainObject(settings)) return settings;
  const next = structuredClone(settings);
  const existing = next[ANTIGRAVITY_NUDGE_BUNDLE];
  if (!isPlainObject(existing)) return next;
  delete next[ANTIGRAVITY_NUDGE_BUNDLE];
  return next;
}

// ---- Codex, Cursor and Copilot CLI user hooks (PostToolUse, flag `--harness <name>`) ----
//
// Same marker and ownership rule as above. The command runs the pinned Node runtime on the hook file and
// exits 0 without output when either is missing.

export const CODEX_NUDGE_MATCHER = 'Bash|apply_patch|Edit|Write|Read|Grep|Glob|exec_command|shell';
export const CURSOR_NUDGE_MATCHER = 'Read|Write|StrReplace|MultiEdit|Delete|Shell|Grep|Glob|ApplyPatch|apply_patch';
export const CODEX_NUDGE_EVENT = 'PostToolUse';
export const FLAT_NUDGE_EVENT = 'postToolUse';

const shQuote = (value) => `'${String(value).replaceAll("'", `'"'"'`)}'`;
const psQuote = (value) => String(value).replaceAll("'", "''");
const resolveHookPath = (path) => (/^[A-Za-z]:[\\/]/.test(String(path)) ? String(path) : resolve(String(path)));

function unixHarnessCommand(path, runtime, harness, extra = '') {
  return `[ -f ${shQuote(path)} ] && [ -x ${shQuote(runtime)} ] || exit 0; ${shQuote(runtime)} ${shQuote(path)} --harness ${harness}${extra} || exit 0 # ${NUDGE_MARKER}`;
}

// `$input |` forwards the hook's stdin to node (a bare `& node` gets none), as vm-guard-install does.
function powershellHarnessCommand(path, runtime, harness, extra = '') {
  return `if ((Test-Path -LiteralPath '${psQuote(path)}' -PathType Leaf) -and (Test-Path -LiteralPath '${psQuote(runtime)}' -PathType Leaf)) { $input | & '${psQuote(runtime)}' '${psQuote(path)}' --harness ${harness}${extra} }; exit 0 # ${NUDGE_MARKER}`;
}

export function codexNudgeEntry(path = NUDGE_HOOK_PATH, { runtime = stableNodePath() } = {}) {
  const resolved = resolveHookPath(path);
  return {
    matcher: CODEX_NUDGE_MATCHER,
    hook: {
      type: 'command',
      command: unixHarnessCommand(resolved, runtime, 'codex'),
      commandWindows: powershellHarnessCommand(resolved, runtime, 'codex'),
      timeout: NUDGE_TIMEOUT_SECONDS,
    },
  };
}

// Cursor has one `command` per entry, so pick the shell form by platform (cmd on Windows).
export function cursorNudgeEntry(path = NUDGE_HOOK_PATH, { platform = process.platform, runtime = stableNodePath({ platform }) } = {}) {
  const resolved = resolveHookPath(path);
  if (platform === 'win32') {
    const winRuntime = String(runtime).replace(/["%]/g, '');
    const winPath = resolved.replace(/["%]/g, '');
    return {
      matcher: CURSOR_NUDGE_MATCHER,
      command: `if exist "${winRuntime}" (if exist "${winPath}" ("${winRuntime}" "${winPath}" --harness cursor)) & rem ${NUDGE_MARKER}`,
      timeout: NUDGE_TIMEOUT_SECONDS,
    };
  }
  return { matcher: CURSOR_NUDGE_MATCHER, command: unixHarnessCommand(resolved, runtime, 'cursor'), timeout: NUDGE_TIMEOUT_SECONDS };
}

// Copilot sends no turn id, so a second entry on userPromptSubmitted (`--event prompt`) counts prompts and
// the hook keys each postToolUse task by that count.
export const COPILOT_PROMPT_EVENT = 'userPromptSubmitted';

export function copilotNudgeEntry(path = NUDGE_HOOK_PATH, { runtime = stableNodePath(), event = 'tool' } = {}) {
  const resolved = resolveHookPath(path);
  const extra = event === 'prompt' ? ' --event prompt' : '';
  return {
    type: 'command',
    bash: unixHarnessCommand(resolved, runtime, 'copilot', extra),
    powershell: powershellHarnessCommand(resolved, runtime, 'copilot', extra),
    timeoutSec: NUDGE_TIMEOUT_SECONDS,
  };
}

// Copilot entries carry the command in `bash`/`powershell` instead of `command`.
const isOursFlat = (hook) => isNudgeCommand(hook?.command) || isNudgeCommand(hook?.bash) || isNudgeCommand(hook?.powershell);

function nestedGroups(settings) {
  if (settings.hooks === undefined) return [];
  if (!isPlainObject(settings.hooks)) throw new TypeError('"hooks" is not an object');
  const groups = settings.hooks[CODEX_NUDGE_EVENT];
  if (groups === undefined) return [];
  if (!Array.isArray(groups)) throw new TypeError(`"hooks.${CODEX_NUDGE_EVENT}" is not an array`);
  return groups;
}

function flatList(settings, event = FLAT_NUDGE_EVENT) {
  if (settings.hooks === undefined) return [];
  if (!isPlainObject(settings.hooks)) throw new TypeError('"hooks" is not an object');
  const list = settings.hooks[event];
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw new TypeError(`"hooks.${event}" is not an array`);
  return list;
}

export function codexNudgeHookInstalled(settings) {
  try {
    return isPlainObject(settings) && nestedGroups(settings).some((group) => Array.isArray(group?.hooks) && group.hooks.some(isOurs));
  } catch {
    return false;
  }
}

export function mergeCodexNudgeHook(settings, entry = codexNudgeEntry()) {
  if (!isPlainObject(settings)) throw new TypeError('settings is not an object');
  const next = structuredClone(settings);
  const groups = nestedGroups(next);
  const owner = groups.find((group) => Array.isArray(group?.hooks) && group.hooks.some(isOurs));
  if (owner) {
    owner.matcher = entry.matcher;
    owner.hooks = owner.hooks.map((hook) => (isOurs(hook) ? { ...hook, ...entry.hook } : hook));
  } else {
    groups.push({ matcher: entry.matcher, hooks: [entry.hook] });
  }
  next.hooks ??= {};
  next.hooks[CODEX_NUDGE_EVENT] = groups;
  return next;
}

export function removeCodexNudgeHook(settings) {
  if (!isPlainObject(settings)) return settings;
  const next = structuredClone(settings);
  let groups;
  try {
    groups = nestedGroups(next);
  } catch {
    return next;
  }
  const kept = groups.flatMap((group) => {
    if (!Array.isArray(group?.hooks)) return [group];
    const hooks = group.hooks.filter((hook) => !isOurs(hook));
    if (hooks.length === group.hooks.length) return [group];
    return hooks.length > 0 ? [{ ...group, hooks }] : [];
  });
  if (kept.length > 0) next.hooks[CODEX_NUDGE_EVENT] = kept;
  else if (next.hooks) delete next.hooks[CODEX_NUDGE_EVENT];
  if (next.hooks && Object.keys(next.hooks).length === 0) delete next.hooks;
  return next;
}

export function flatNudgeHookInstalled(settings, event = FLAT_NUDGE_EVENT) {
  try {
    return isPlainObject(settings) && flatList(settings, event).some(isOursFlat);
  } catch {
    return false;
  }
}

function mergeFlatNudge(settings, wanted, event = FLAT_NUDGE_EVENT) {
  if (!isPlainObject(settings)) throw new TypeError('settings is not an object');
  const next = structuredClone(settings);
  const list = flatList(next, event);
  const at = list.findIndex(isOursFlat);
  if (at >= 0) list[at] = { ...list[at], ...wanted };
  else list.push(wanted);
  next.version ??= 1;
  next.hooks ??= {};
  next.hooks[event] = list;
  return next;
}

export function removeFlatNudgeHook(settings, event = FLAT_NUDGE_EVENT) {
  if (!isPlainObject(settings)) return settings;
  const next = structuredClone(settings);
  let list;
  try {
    list = flatList(next, event);
  } catch {
    return next;
  }
  const kept = list.filter((hook) => !isOursFlat(hook));
  if (kept.length === list.length) return next;
  if (kept.length > 0) next.hooks[event] = kept;
  else delete next.hooks[event];
  if (Object.keys(next.hooks).length === 0) delete next.hooks;
  return next;
}

export const mergeCursorNudgeHook = (settings, entry = cursorNudgeEntry()) => mergeFlatNudge(settings, entry);
export const mergeCopilotNudgeHook = (settings, entry = copilotNudgeEntry(), promptEntry = copilotNudgeEntry(NUDGE_HOOK_PATH, { event: 'prompt' })) => (
  mergeFlatNudge(mergeFlatNudge(settings, entry), promptEntry, COPILOT_PROMPT_EVENT)
);
export const removeCursorNudgeHook = removeFlatNudgeHook;
export const removeCopilotNudgeHook = (settings) => removeFlatNudgeHook(removeFlatNudgeHook(settings), COPILOT_PROMPT_EVENT);
export const cursorNudgeHookInstalled = flatNudgeHookInstalled;
export const copilotNudgeHookInstalled = (settings) => (
  flatNudgeHookInstalled(settings) && flatNudgeHookInstalled(settings, COPILOT_PROMPT_EVENT)
);
