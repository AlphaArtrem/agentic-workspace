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
