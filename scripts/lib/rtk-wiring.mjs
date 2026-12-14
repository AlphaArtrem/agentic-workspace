// Pure settings edits and PATH detection for wiring RTK (Rust Token Killer)
// PreToolUse command-output filtering across Claude Code, Codex, Cursor, Copilot, Antigravity, and OpenCode.
import { accessSync, constants as fsConstants, statSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

export const RTK_EVENT = 'PreToolUse';
export const RTK_MARKER = 'AW_RTK_HOOK';
export const RTK_TIMEOUT_SECONDS = 10;
export const ANTIGRAVITY_RTK_BUNDLE = 'aw-rtk';
export const RTK_ADDED_HOOK_KEY = 'aw-rtk';
export const OPENCODE_RTK_CONFIG_FILENAME = 'rtk.json';
export const RTK_TARGETS = Object.freeze(['claude', 'codex', 'cursor', 'copilot', 'antigravity', 'opencode']);

const USER_RTK_HOOK_RE = /(?:^|\s|['"/\\])rtk(?:\.exe)?['"]?\s+hook\b/;

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function assertValidTarget(target) {
  if (!RTK_TARGETS.includes(target)) {
    throw new TypeError(`unknown rtk target: ${target} (expected ${RTK_TARGETS.join(', ')})`);
  }
}

export function findRtkOnPath({ env = process.env, platform = process.platform } = {}) {
  const pathValue = env?.PATH ?? (platform === 'win32' ? env?.Path : '') ?? '';
  if (!pathValue) return null;
  const sep = platform === 'win32' ? ';' : ':';
  const binaryName = platform === 'win32' ? 'rtk.exe' : 'rtk';
  const mode = platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK;

  for (const rawDir of String(pathValue).split(sep)) {
    const dir = rawDir.trim().replace(/^"(.*)"$/, '$1');
    if (!dir) continue;
    const candidate = join(dir, binaryName);
    try {
      accessSync(candidate, mode);
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Continue scanning PATH entries.
    }
  }
  return null;
}

export function isAwRtkHookCommand(command) {
  return typeof command === 'string' && command.includes(RTK_MARKER);
}

export function isAnyRtkHookCommand(command) {
  return typeof command === 'string' && (isAwRtkHookCommand(command) || USER_RTK_HOOK_RE.test(command));
}

export function rtkHookCommand(target, { platform = process.platform } = {}) {
  assertValidTarget(target);
  if (target === 'opencode') {
    throw new TypeError('opencode uses rtk.json via applyOpencodeRtk, not a shell hook command');
  }
  if (platform === 'win32') {
    if (target === 'claude') {
      return `where rtk >nul 2>nul && rtk hook claude || ver >nul & rem ${RTK_MARKER}`;
    }
    if (target === 'codex' || target === 'copilot') {
      return `if (Get-Command rtk -ErrorAction SilentlyContinue) { & rtk hook ${target} }; exit 0 # ${RTK_MARKER}`;
    }
    if (target === 'cursor') {
      return `where rtk >nul 2>nul && rtk hook cursor || echo {"continue":true,"permission":"allow"} & rem ${RTK_MARKER}`;
    }
    return `where rtk >nul 2>nul && rtk hook antigravity || echo {"decision":"allow"} & rem ${RTK_MARKER}`;
  }
  if (target === 'cursor') {
    return `command -v rtk >/dev/null 2>&1 && rtk hook cursor || printf '%s\\n' '{"continue":true,"permission":"allow"}' # ${RTK_MARKER}`;
  }
  if (target === 'copilot') {
    return `command -v rtk >/dev/null 2>&1 && rtk hook copilot || printf '%s\\n' '{}' # ${RTK_MARKER}`;
  }
  if (target === 'antigravity') {
    return `command -v rtk >/dev/null 2>&1 && rtk hook antigravity || printf '%s\\n' '{"decision":"allow"}' # ${RTK_MARKER}`;
  }
  return `command -v rtk >/dev/null 2>&1 && rtk hook ${target} || exit 0 # ${RTK_MARKER}`;
}

export function codexRtkEntry({ platform = process.platform } = {}) {
  void platform;
  return {
    type: 'command',
    command: rtkHookCommand('codex', { platform: 'linux' }),
    commandWindows: rtkHookCommand('codex', { platform: 'win32' }),
    timeout: RTK_TIMEOUT_SECONDS,
  };
}

export function copilotRtkEntry({ platform = process.platform } = {}) {
  void platform;
  return {
    type: 'command',
    bash: rtkHookCommand('copilot', { platform: 'linux' }),
    powershell: rtkHookCommand('copilot', { platform: 'win32' }),
    timeoutSec: RTK_TIMEOUT_SECONDS,
  };
}

function entryCommands(entry) {
  if (!isPlainObject(entry)) return [];
  return [entry.command, entry.bash, entry.powershell].filter((val) => typeof val === 'string' && val !== '');
}

function groupsHaveCommand(groups, predicate) {
  if (!Array.isArray(groups)) return false;
  return groups.some((group) => (
    entryCommands(group).some(predicate)
    || (Array.isArray(group?.hooks) && group.hooks.some((hook) => entryCommands(hook).some(predicate)))
  ));
}

function isExternalRtkCommand(command) {
  return typeof command === 'string' && !isAwRtkHookCommand(command) && isAnyRtkHookCommand(command);
}

function eventGroups(settings, target) {
  if (target === 'antigravity') {
    if (settings[ANTIGRAVITY_RTK_BUNDLE] === undefined) return [];
    if (!isPlainObject(settings[ANTIGRAVITY_RTK_BUNDLE])) {
      throw new TypeError(`"${ANTIGRAVITY_RTK_BUNDLE}" is not an object`);
    }
    const groups = settings[ANTIGRAVITY_RTK_BUNDLE][RTK_EVENT];
    if (groups === undefined) return [];
    if (!Array.isArray(groups)) {
      throw new TypeError(`"${ANTIGRAVITY_RTK_BUNDLE}.${RTK_EVENT}" is not an array`);
    }
    return groups;
  }

  if (settings.hooks === undefined) return [];
  if (!isPlainObject(settings.hooks)) {
    throw new TypeError('"hooks" is not an object');
  }
  const eventName = (target === 'cursor' || target === 'copilot') ? 'preToolUse' : RTK_EVENT;
  const groups = settings.hooks[eventName];
  if (groups === undefined) return [];
  if (!Array.isArray(groups)) {
    throw new TypeError(`"hooks.${eventName}" is not an array`);
  }
  return groups;
}

export function rtkHookInstalled(settings, target) {
  assertValidTarget(target);
  try {
    if (!isPlainObject(settings)) return false;
    if (target === 'opencode') {
      return settings.enabled === true && settings.marker === RTK_MARKER;
    }
    return groupsHaveCommand(eventGroups(settings, target), isAwRtkHookCommand);
  } catch {
    return false;
  }
}

export function hasExternalRtkHook(settings, target, { antigravityPluginHooks = null } = {}) {
  assertValidTarget(target);
  if (target === 'opencode') {
    return isPlainObject(settings) && settings.enabled === true && settings.marker !== RTK_MARKER;
  }
  if (target === 'antigravity') {
    if (isPlainObject(settings)) {
      for (const topVal of Object.values(settings)) {
        if (!isPlainObject(topVal)) continue;
        if (groupsHaveCommand(topVal[RTK_EVENT], isExternalRtkCommand)) return true;
      }
    }
    if (isPlainObject(antigravityPluginHooks)) {
      if (groupsHaveCommand(antigravityPluginHooks[RTK_EVENT], isExternalRtkCommand)) return true;
      for (const topVal of Object.values(antigravityPluginHooks)) {
        if (!isPlainObject(topVal)) continue;
        if (groupsHaveCommand(topVal[RTK_EVENT], isExternalRtkCommand)) return true;
      }
    }
    return false;
  }

  const eventName = (target === 'cursor' || target === 'copilot') ? 'preToolUse' : RTK_EVENT;
  if (!isPlainObject(settings) || !isPlainObject(settings.hooks)) return false;
  return groupsHaveCommand(settings.hooks[eventName], isExternalRtkCommand);
}

export function mergeRtkHook(settings, target, { platform = process.platform, antigravityPluginHooks = null } = {}) {
  assertValidTarget(target);
  if (!isPlainObject(settings)) throw new TypeError('settings is not an object');
  // Validate container shape up front before checking external hooks.
  eventGroups(settings, target);

  if (!rtkHookInstalled(settings, target) && hasExternalRtkHook(settings, target, { antigravityPluginHooks })) {
    return { settings, changed: false, skippedReason: 'user-rtk-present' };
  }

  const next = structuredClone(settings);
  const groups = eventGroups(next, target);
  const eventName = (target === 'cursor' || target === 'copilot') ? 'preToolUse' : RTK_EVENT;
  const matcher = target === 'antigravity' ? 'run_command' : (target === 'cursor' ? 'Shell' : 'Bash');
  const wantedHook = target === 'codex'
    ? codexRtkEntry({ platform })
    : { type: 'command', command: rtkHookCommand(target, { platform }), timeout: RTK_TIMEOUT_SECONDS };
  const wantedCursorEntry = {
    command: rtkHookCommand('cursor', { platform }),
    matcher,
    timeout: RTK_TIMEOUT_SECONDS,
  };

  const ownerIndex = groups.findIndex((group) => (
    entryCommands(group).some(isAwRtkHookCommand)
    || (Array.isArray(group?.hooks) && group.hooks.some((hook) => entryCommands(hook).some(isAwRtkHookCommand)))
  ));

  if (target === 'cursor') {
    if (ownerIndex !== -1) {
      const owner = groups[ownerIndex];
      groups[ownerIndex] = Array.isArray(owner?.hooks)
        ? wantedCursorEntry
        : { ...owner, ...wantedCursorEntry };
    } else {
      groups.push(wantedCursorEntry);
    }
    next.version ??= 1;
    next.hooks ??= {};
    next.hooks[eventName] = groups;
  } else if (target === 'copilot') {
    const wantedCopilotEntry = copilotRtkEntry({ platform });
    if (ownerIndex !== -1) {
      const owner = groups[ownerIndex];
      groups[ownerIndex] = Array.isArray(owner?.hooks)
        ? wantedCopilotEntry
        : { ...owner, ...wantedCopilotEntry };
    } else {
      groups.push(wantedCopilotEntry);
    }
    next.version ??= 1;
    next.hooks ??= {};
    next.hooks[eventName] = groups;
  } else {
    if (ownerIndex !== -1) {
      const owner = groups[ownerIndex];
      if (Array.isArray(owner?.hooks)) {
        owner.matcher = matcher;
        owner.hooks = owner.hooks.map((hook) => (isAwRtkHookCommand(hook?.command) ? { ...hook, ...wantedHook } : hook));
      } else {
        groups[ownerIndex] = { matcher, hooks: [wantedHook] };
      }
    } else {
      groups.push({ matcher, hooks: [wantedHook] });
    }

    if (target === 'antigravity') {
      next[ANTIGRAVITY_RTK_BUNDLE] ??= {};
      next[ANTIGRAVITY_RTK_BUNDLE][RTK_EVENT] = groups;
    } else {
      next.hooks ??= {};
      next.hooks[RTK_EVENT] = groups;
    }
  }

  const changed = JSON.stringify(next) !== JSON.stringify(settings);
  return { settings: changed ? next : settings, changed, skippedReason: null };
}

export function removeRtkHook(settings, target, { addedHooks = null } = {}) {
  assertValidTarget(target);
  if (!isPlainObject(settings)) return settings;

  const next = structuredClone(settings);
  const eventName = (target === 'cursor' || target === 'copilot') ? 'preToolUse' : RTK_EVENT;
  let groups;
  try {
    groups = eventGroups(next, target);
  } catch {
    return next;
  }

  const recordedCommand = isPlainObject(addedHooks?.[RTK_ADDED_HOOK_KEY])
    && typeof addedHooks[RTK_ADDED_HOOK_KEY].command === 'string'
    && addedHooks[RTK_ADDED_HOOK_KEY].command !== ''
    ? addedHooks[RTK_ADDED_HOOK_KEY].command
    : null;
  const isOurs = (command) => isAwRtkHookCommand(command) || (recordedCommand !== null && command === recordedCommand);
  const entryMatchesOurs = (entry) => entryCommands(entry).some(isOurs);

  const kept = groups.flatMap((group) => {
    if (!isPlainObject(group)) return [group];
    if (entryMatchesOurs(group)) return [];
    if (!Array.isArray(group.hooks)) return [group];
    const hooks = group.hooks.filter((hook) => !entryMatchesOurs(hook));
    if (hooks.length === group.hooks.length) return [group];
    return hooks.length > 0 ? [{ ...group, hooks }] : [];
  });

  if (target === 'antigravity') {
    const bundle = next[ANTIGRAVITY_RTK_BUNDLE];
    if (isPlainObject(bundle)) {
      if (kept.length > 0) bundle[RTK_EVENT] = kept;
      else delete bundle[RTK_EVENT];
      if (Object.keys(bundle).length === 0) delete next[ANTIGRAVITY_RTK_BUNDLE];
    }
  } else if (isPlainObject(next.hooks)) {
    if (kept.length > 0) next.hooks[eventName] = kept;
    else delete next.hooks[eventName];
    if (Object.keys(next.hooks).length === 0) delete next.hooks;
  }

  return next;
}

export function opencodeRtkConfigPath(pluginDir) {
  return join(pluginDir, OPENCODE_RTK_CONFIG_FILENAME);
}

function stripJsonc(text) {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 1;
      while (i + 1 < text.length && text[i + 1] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i + 1 < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i += 1;
      continue;
    }
    out += ch;
  }
  let cleaned = '';
  inString = false;
  escaped = false;
  for (let j = 0; j < out.length; j += 1) {
    const ch = out[j];
    if (inString) {
      cleaned += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let k = j + 1;
      while (k < out.length && /\s/.test(out[k])) k += 1;
      if (out[k] === '}' || out[k] === ']') continue;
    }
    cleaned += ch;
  }
  return cleaned;
}

async function readJson(filePath, { jsonc = false } = {}) {
  let text = null;
  try {
    text = await readFile(filePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { exists: false, text: null, data: null };
    throw error;
  }
  try {
    const raw = jsonc ? stripJsonc(text) : text;
    return { exists: true, text, data: JSON.parse(raw) };
  } catch {
    return { exists: true, text, data: null };
  }
}

function pluginListHasRtk(list) {
  if (!Array.isArray(list)) return false;
  return list.some((entry) => {
    if (typeof entry === 'string') return /(?:^|[^a-z])rtk(?:[^a-z]|$)/i.test(entry);
    if (isPlainObject(entry) && typeof entry.name === 'string') return /(?:^|[^a-z])rtk(?:[^a-z]|$)/i.test(entry.name);
    return false;
  });
}

export async function hasExternalOpencodeRtk({ opencodeDir, pluginDir } = {}) {
  const resolvedPluginDir = pluginDir ? resolve(pluginDir) : null;
  const pluginsParent = resolvedPluginDir
    ? dirname(resolvedPluginDir)
    : (opencodeDir ? join(resolve(opencodeDir), 'plugins') : null);
  const resolvedOcDir = opencodeDir
    ? resolve(opencodeDir)
    : (pluginsParent && basename(pluginsParent) === 'plugins' ? dirname(pluginsParent) : null);

  if (pluginsParent) {
    try {
      const entries = await readdir(pluginsParent, { withFileTypes: true });
      const selfName = resolvedPluginDir ? basename(resolvedPluginDir) : null;
      for (const entry of entries) {
        if (selfName && entry.name === selfName) continue;
        if (entry.name.includes('.aw-backup-') || entry.name.includes('.mnema-backup-')) continue;
        if ((entry.isDirectory() || entry.isFile() || entry.isSymbolicLink()) && entry.name.toLowerCase().includes('rtk')) {
          return true;
        }
      }
    } catch {
      // Missing or unreadable plugins dir.
    }
  }

  if (resolvedOcDir) {
    for (const fileName of ['opencode.json', 'opencode.jsonc']) {
      const { data: parsed } = await readJson(join(resolvedOcDir, fileName), { jsonc: true });
      if (isPlainObject(parsed) && (pluginListHasRtk(parsed.plugins) || pluginListHasRtk(parsed.plugin))) {
        return true;
      }
    }
  }

  return false;
}

export async function applyOpencodeRtk({ action = 'install', pluginDir, opencodeDir, addedHooks = null, dryRun = false } = {}) {
  const resolvedPluginDir = resolve(pluginDir);
  const configPath = opencodeRtkConfigPath(resolvedPluginDir);
  const { exists, text: currentText, data: currentObj } = await readJson(configPath);

  if (action === 'uninstall') {
    if (!exists) {
      return { path: configPath, result: 'unchanged', changed: false, installed: false, skippedReason: null };
    }
    const isAwOwned = rtkHookInstalled(currentObj, 'opencode') || Boolean(addedHooks?.[RTK_ADDED_HOOK_KEY]);
    if (!isAwOwned) {
      return { path: configPath, result: 'unchanged', changed: false, installed: false, skippedReason: 'user-rtk-present' };
    }
    if (!dryRun) {
      await rm(configPath, { force: true });
      try {
        if ((await readdir(resolvedPluginDir)).length === 0) {
          await rm(resolvedPluginDir, { recursive: true, force: true });
        }
      } catch {
        // Ignore missing or unreadable pluginDir.
      }
    }
    return { path: configPath, result: 'removed', changed: true, installed: false, skippedReason: null };
  }

  const wanted = `${JSON.stringify({ enabled: true, marker: RTK_MARKER }, null, 2)}\n`;
  if (exists && hasExternalRtkHook(currentObj, 'opencode')) {
    return { path: configPath, result: 'unchanged', changed: false, installed: false, skippedReason: 'user-rtk-present' };
  }
  const alreadyInstalled = rtkHookInstalled(currentObj, 'opencode');
  if (!alreadyInstalled && await hasExternalOpencodeRtk({ opencodeDir, pluginDir: resolvedPluginDir })) {
    return { path: configPath, result: 'unchanged', changed: false, installed: false, skippedReason: 'user-rtk-present' };
  }
  if (currentText === wanted) {
    return { path: configPath, result: 'unchanged', changed: false, installed: true, skippedReason: null };
  }
  if (!dryRun) {
    await mkdir(dirname(configPath), { recursive: true });
    await writeFile(configPath, wanted, 'utf8');
  }
  return {
    path: configPath,
    result: !exists ? 'created' : 'updated',
    changed: true,
    installed: true,
    skippedReason: null,
  };
}
