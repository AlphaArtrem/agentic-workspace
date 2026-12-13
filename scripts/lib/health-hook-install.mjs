// Pure settings edits for the S4 hook-health SessionStart hook across
// Claude Code, Codex, and Antigravity, plus helpers for tracking AW-owned
// hook entries in aw-added-settings.json without clobbering skillOverrides.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stableNodePath } from './memory/hook-install.mjs';

export const HEALTH_EVENT = 'SessionStart';
export const HEALTH_MARKER = 'AW_HEALTH_HOOK';
export const HEALTH_TIMEOUT_SECONDS = 5;
export const HEALTH_HOOK_PATH = fileURLToPath(new URL('../aw-health-hook.mjs', import.meta.url));
export const ANTIGRAVITY_HEALTH_BUNDLE = 'aw-health';

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const shQuote = (value) => `'${String(value).replaceAll("'", `'"'"'`)}'`;
const psQuote = (value) => String(value).replaceAll("'", "''");
const resolveHookPath = (path) => (/^[A-Za-z]:[\\/]/.test(String(path)) ? String(path) : resolve(String(path)));

export function healthCommand(path = HEALTH_HOOK_PATH) {
  const escaped = String(path).replace(/[\\"$`}]/g, (char) => `\\${char}`);
  return `f="\${${HEALTH_MARKER}:-${escaped}}"; [ -f "$f" ] || exit 0; exec node "$f"`;
}

export function codexHealthEntry(path = HEALTH_HOOK_PATH, { runtime = stableNodePath() } = {}) {
  const resolvedPath = resolveHookPath(path);
  const unixPath = shQuote(resolvedPath);
  const unixRuntime = shQuote(runtime);
  const winPath = psQuote(resolvedPath);
  const winRuntime = psQuote(runtime);
  return {
    type: 'command',
    command: `[ -f ${unixPath} ] && [ -x ${unixRuntime} ] || exit 0; ${unixRuntime} ${unixPath} --codex || exit 0 # ${HEALTH_MARKER}`,
    commandWindows: `if ((Test-Path -LiteralPath '${winPath}' -PathType Leaf) -and (Test-Path -LiteralPath '${winRuntime}' -PathType Leaf)) { & '${winRuntime}' '${winPath}' --codex }; exit 0 # ${HEALTH_MARKER}`,
    timeout: HEALTH_TIMEOUT_SECONDS,
  };
}

export function antigravityHealthCommand(path = HEALTH_HOOK_PATH, { platform = process.platform, runtime = stableNodePath({ platform }) } = {}) {
  const resolvedPath = resolveHookPath(path);
  if (platform === 'win32') {
    const winRuntime = String(runtime).replace(/["%]/g, '');
    const winPath = resolvedPath.replace(/["%]/g, '');
    return `if exist "${winRuntime}" (if exist "${winPath}" ("${winRuntime}" "${winPath}" --antigravity || echo {}) else echo {}) else (echo {}) & rem ${HEALTH_MARKER}`;
  }
  const unixPath = shQuote(resolvedPath);
  const unixRuntime = shQuote(runtime);
  return `[ -f ${unixPath} ] && [ -x ${unixRuntime} ] || { printf '{}\\n'; exit 0; }; ${unixRuntime} ${unixPath} --antigravity || { printf '{}\\n'; exit 0; } # ${HEALTH_MARKER}`;
}

export function isHealthHookCommand(command) {
  return typeof command === 'string' && command.includes(HEALTH_MARKER);
}

const isOurs = (hook) => isHealthHookCommand(hook?.command);

function eventGroups(settings) {
  if (settings.hooks === undefined) return [];
  if (!isPlainObject(settings.hooks)) {
    throw new TypeError('"hooks" is not an object');
  }
  const groups = settings.hooks[HEALTH_EVENT];
  if (groups === undefined) return [];
  if (!Array.isArray(groups)) throw new TypeError(`"hooks.${HEALTH_EVENT}" is not an array`);
  return groups;
}

function mergeSessionStartEntry(settings, wanted) {
  const next = structuredClone(settings);
  const groups = eventGroups(next);
  const owner = groups.find((group) => Array.isArray(group?.hooks) && group.hooks.some(isOurs));
  if (owner) {
    owner.hooks = owner.hooks.map((hook) => (isOurs(hook) ? { ...hook, ...wanted } : hook));
  } else {
    groups.push({ hooks: [wanted] });
  }
  next.hooks ??= {};
  next.hooks[HEALTH_EVENT] = groups;
  return next;
}

function removeSessionStartEntry(settings) {
  const next = structuredClone(settings);
  let groups;
  try {
    groups = eventGroups(next);
  } catch {
    return next;
  }
  const kept = groups.flatMap((group) => {
    if (!Array.isArray(group?.hooks)) return [group];
    const hooks = group.hooks.filter((hook) => !isOurs(hook));
    if (hooks.length === group.hooks.length) return [group];
    return hooks.length > 0 ? [{ ...group, hooks }] : [];
  });
  if (kept.length > 0) next.hooks[HEALTH_EVENT] = kept;
  else if (next.hooks) delete next.hooks[HEALTH_EVENT];
  if (next.hooks && Object.keys(next.hooks).length === 0) delete next.hooks;
  return next;
}

export function healthHookInstalled(settings) {
  try {
    return eventGroups(settings).some((group) => Array.isArray(group?.hooks) && group.hooks.some(isOurs));
  } catch {
    return false;
  }
}

export function mergeHealthHook(settings, command = healthCommand()) {
  if (!isPlainObject(settings)) throw new TypeError('settings is not an object');
  return mergeSessionStartEntry(settings, { type: 'command', command, timeout: HEALTH_TIMEOUT_SECONDS });
}

export function removeHealthHook(settings) {
  if (!isPlainObject(settings)) return settings;
  return removeSessionStartEntry(settings);
}

export function codexHealthHookInstalled(settings) {
  return healthHookInstalled(settings);
}

export function mergeCodexHealthHook(settings, entry = codexHealthEntry()) {
  if (!isPlainObject(settings)) throw new TypeError('settings is not an object');
  const wanted = {
    type: 'command',
    command: entry.command,
    ...(entry.commandWindows ? { commandWindows: entry.commandWindows } : {}),
    timeout: entry.timeout ?? HEALTH_TIMEOUT_SECONDS,
  };
  return mergeSessionStartEntry(settings, wanted);
}

export function removeCodexHealthHook(settings) {
  return removeHealthHook(settings);
}

export function antigravityHealthHookInstalled(settings) {
  try {
    if (!isPlainObject(settings)) return false;
    const bundle = settings[ANTIGRAVITY_HEALTH_BUNDLE];
    if (!isPlainObject(bundle)) return false;
    const list = bundle[HEALTH_EVENT];
    if (!Array.isArray(list)) return false;
    return list.some((entry) => (
      isOurs(entry)
      || (Array.isArray(entry?.hooks) && entry.hooks.some(isOurs))
    ));
  } catch {
    return false;
  }
}

export function mergeAntigravityHealthHook(settings, command = antigravityHealthCommand()) {
  if (!isPlainObject(settings)) throw new TypeError('settings is not an object');
  const next = structuredClone(settings);
  const existing = next[ANTIGRAVITY_HEALTH_BUNDLE];
  if (existing !== undefined && !isPlainObject(existing)) {
    throw new TypeError(`"${ANTIGRAVITY_HEALTH_BUNDLE}" is not an object`);
  }
  if (existing?.[HEALTH_EVENT] !== undefined && !Array.isArray(existing[HEALTH_EVENT])) {
    throw new TypeError(`"${ANTIGRAVITY_HEALTH_BUNDLE}.${HEALTH_EVENT}" is not an array`);
  }
  const wanted = { type: 'command', command, timeout: HEALTH_TIMEOUT_SECONDS };
  next[ANTIGRAVITY_HEALTH_BUNDLE] = {
    ...(existing ?? {}),
    [HEALTH_EVENT]: [wanted],
  };
  return next;
}

export function removeAntigravityHealthHook(settings) {
  if (!isPlainObject(settings)) return settings;
  const next = structuredClone(settings);
  const existing = next[ANTIGRAVITY_HEALTH_BUNDLE];
  if (!isPlainObject(existing)) return next;
  delete next[ANTIGRAVITY_HEALTH_BUNDLE];
  return next;
}

// ---- aw-added-settings.json helpers (preserves skillOverrides & other keys) ----

export function parseAddedSettingsDoc(text, path) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`${path} is not valid JSON (${error.message})`);
  }
  if (
    !isPlainObject(parsed)
    || (parsed.skillOverrides !== undefined && !isPlainObject(parsed.skillOverrides))
    || (parsed.hooks !== undefined && !isPlainObject(parsed.hooks))
    || (parsed.modelSettings !== undefined && !isPlainObject(parsed.modelSettings))
  ) {
    throw new Error(`${path} has an unexpected shape`);
  }
  return parsed;
}

export function recordAddedHook(addedObj, targetKey, entry) {
  const next = isPlainObject(addedObj) ? structuredClone(addedObj) : {};
  const hooks = isPlainObject(next.hooks) ? { ...next.hooks } : {};
  hooks[targetKey] = {
    event: entry.event,
    marker: entry.marker,
    command: entry.command,
  };
  next.hooks = hooks;
  return next;
}

export function removeAddedHook(addedObj, targetKey) {
  if (!isPlainObject(addedObj)) return {};
  const next = structuredClone(addedObj);
  if (!isPlainObject(next.hooks)) return next;
  delete next.hooks[targetKey];
  if (Object.keys(next.hooks).length === 0) delete next.hooks;
  return next;
}
