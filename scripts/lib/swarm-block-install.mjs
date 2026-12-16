// Pure settings edits that install the native-swarm block (scripts/swarm-block-hook.mjs).
//
// Ownership: a hook is ours when its command carries AW_SWARM_BLOCK_HOOK. It is a different marker
// from the skill-nudge and vm-guard ones, and the command never contains `--harness`, so neither of
// those installers treats it as theirs. Every other hook is kept; merge is idempotent; removal drops
// containers it leaves empty.
//
// Shapes per app: Claude and Codex `hooks.PreToolUse[{matcher,hooks}]`; Cursor and Copilot CLI the flat
// `hooks.preToolUse[]`; Antigravity its own bundle `aw-swarm-block.PreToolUse[{matcher,hooks}]`;
// OpenCode a plugin directory (the plugin checks in-process, no hook process).
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stableNodePath } from './memory/hook-install.mjs';
import {
  ALLOW_NATIVE_ENV,
  ALLOW_NATIVE_FILE,
  ALLOWED_ROLES,
  OPENCODE_SPAWN_TOOL,
  SWARM_BLOCK_MARKER,
  SWARM_MATCHERS,
  swarmReason,
} from './swarm-block.mjs';

export const SWARM_BLOCK_HOOK_PATH = fileURLToPath(new URL('../swarm-block-hook.mjs', import.meta.url));
export const SWARM_BLOCK_TIMEOUT_SECONDS = 5;
export const ANTIGRAVITY_BLOCK_BUNDLE = 'aw-swarm-block';
export const OPENCODE_BLOCK_PLUGIN_DIR = 'aw-swarm-block';
export const NESTED_EVENT = 'PreToolUse';
export const FLAT_EVENT = 'preToolUse';

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const shQuote = (value) => `'${String(value).replaceAll("'", `'"'"'`)}'`;
const psQuote = (value) => String(value).replaceAll("'", "''");
const resolveHookPath = (path) => (/^[A-Za-z]:[\\/]/.test(String(path)) ? String(path) : resolve(String(path)));
const ALLOW_JSON = '{"decision":"allow"}';

export function isSwarmBlockCommand(command) {
  return typeof command === 'string' && command.includes(SWARM_BLOCK_MARKER);
}
const isOurs = (hook) => isSwarmBlockCommand(hook?.command)
  || isSwarmBlockCommand(hook?.bash)
  || isSwarmBlockCommand(hook?.powershell)
  || isSwarmBlockCommand(hook?.commandWindows);

// ---- commands ----
// Fail open: a missing script or node runtime allows the call. The hook's own exit code 2 (a Codex deny)
// must survive the wrapper, and any other non-zero exit is turned into an allow.

function posixCommand(app, path, runtime) {
  const run = `${shQuote(runtime)} ${shQuote(path)} --app ${app}`;
  if (app === 'antigravity') {
    const allow = `{ printf '%s\\n' '${ALLOW_JSON}'; exit 0; }`;
    return `[ -f ${shQuote(path)} ] && [ -x ${shQuote(runtime)} ] || ${allow}; ${run} || ${allow} # ${SWARM_BLOCK_MARKER}`;
  }
  return `[ -f ${shQuote(path)} ] && [ -x ${shQuote(runtime)} ] || exit 0; ${run}; [ $? -eq 2 ] && exit 2; exit 0 # ${SWARM_BLOCK_MARKER}`;
}

// `$input |` forwards the hook's stdin to node (a bare `& node` gets none).
function powershellCommand(app, path, runtime) {
  return `if ((Test-Path -LiteralPath '${psQuote(path)}' -PathType Leaf) -and (Test-Path -LiteralPath '${psQuote(runtime)}' -PathType Leaf)) { $input | & '${psQuote(runtime)}' '${psQuote(path)}' --app ${app}; if ($LASTEXITCODE -eq 2) { exit 2 } }; exit 0 # ${SWARM_BLOCK_MARKER}`;
}

function cmdCommand(app, path, runtime) {
  const winRuntime = String(runtime).replace(/["%]/g, '');
  const winPath = String(path).replace(/["%]/g, '');
  const run = `"${winRuntime}" "${winPath}" --app ${app}`;
  if (app !== 'antigravity') return `if exist "${winRuntime}" (if exist "${winPath}" (${run})) & rem ${SWARM_BLOCK_MARKER}`;
  return `if exist "${winRuntime}" (if exist "${winPath}" (${run} || echo ${ALLOW_JSON}) else (echo ${ALLOW_JSON})) else (echo ${ALLOW_JSON}) & rem ${SWARM_BLOCK_MARKER}`;
}

// Claude Code on Windows runs `command` through Git Bash, so it keeps the POSIX form with forward slashes.
export function swarmBlockCommand(app, path = SWARM_BLOCK_HOOK_PATH, { platform = process.platform, runtime = stableNodePath({ platform }) } = {}) {
  const resolved = resolveHookPath(path);
  if (platform !== 'win32') return posixCommand(app, resolved, runtime);
  if (app === 'claude') return posixCommand(app, resolved.replaceAll('\\', '/'), String(runtime).replaceAll('\\', '/'));
  if (app === 'codex' || app === 'copilot') return powershellCommand(app, resolved, runtime);
  return cmdCommand(app, resolved, runtime);
}

// ---- entries ----

function nestedEntry(app, path, opts) {
  const hook = { type: 'command', command: swarmBlockCommand(app, path, opts), timeout: SWARM_BLOCK_TIMEOUT_SECONDS };
  if (app === 'codex') hook.commandWindows = swarmBlockCommand('codex', path, { ...opts, platform: 'win32' });
  return { matcher: SWARM_MATCHERS[app], hook };
}

function flatEntry(app, path, opts) {
  if (app === 'cursor') {
    return { matcher: SWARM_MATCHERS.cursor, command: swarmBlockCommand('cursor', path, opts), timeout: SWARM_BLOCK_TIMEOUT_SECONDS };
  }
  return {
    type: 'command',
    bash: swarmBlockCommand('copilot', path, { ...opts, platform: 'linux' }),
    powershell: swarmBlockCommand('copilot', path, { ...opts, platform: 'win32' }),
    timeoutSec: SWARM_BLOCK_TIMEOUT_SECONDS,
  };
}

function groupsOf(container, event, label) {
  if (container === undefined) return [];
  if (!isPlainObject(container)) throw new TypeError(`"${label}" is not an object`);
  const list = container[event];
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw new TypeError(`"${label}.${event}" is not an array`);
  return list;
}

const hasOurNested = (group) => Array.isArray(group?.hooks) && group.hooks.some(isOurs);

// ---- installed / merge / remove ----

export function swarmBlockInstalled(app, settings) {
  try {
    if (!isPlainObject(settings)) return false;
    if (app === 'antigravity') return groupsOf(settings[ANTIGRAVITY_BLOCK_BUNDLE], NESTED_EVENT, ANTIGRAVITY_BLOCK_BUNDLE).some(hasOurNested);
    if (app === 'cursor' || app === 'copilot') return groupsOf(settings.hooks, FLAT_EVENT, 'hooks').some(isOurs);
    return groupsOf(settings.hooks, NESTED_EVENT, 'hooks').some(hasOurNested);
  } catch {
    // Status must never throw on a file we would refuse to edit.
    return false;
  }
}

function mergeNested(container, entry, label) {
  const groups = groupsOf(container, NESTED_EVENT, label);
  const owner = groups.find(hasOurNested);
  if (owner) {
    owner.matcher = entry.matcher;
    owner.hooks = owner.hooks.map((hook) => (isOurs(hook) ? { ...hook, ...entry.hook } : hook));
  } else {
    groups.push({ matcher: entry.matcher, hooks: [entry.hook] });
  }
  return groups;
}

export function mergeSwarmBlock(app, settings, { path = SWARM_BLOCK_HOOK_PATH, platform = process.platform, runtime = stableNodePath({ platform }) } = {}) {
  if (!isPlainObject(settings)) throw new TypeError('settings is not an object');
  const opts = { platform, runtime };
  const next = structuredClone(settings);
  if (app === 'antigravity') {
    const existing = next[ANTIGRAVITY_BLOCK_BUNDLE];
    if (existing !== undefined && !isPlainObject(existing)) throw new TypeError(`"${ANTIGRAVITY_BLOCK_BUNDLE}" is not an object`);
    const bundle = { ...(existing ?? {}) };
    bundle[NESTED_EVENT] = mergeNested(bundle, nestedEntry('antigravity', path, opts), ANTIGRAVITY_BLOCK_BUNDLE);
    next[ANTIGRAVITY_BLOCK_BUNDLE] = bundle;
    return next;
  }
  if (app === 'cursor' || app === 'copilot') {
    const list = groupsOf(next.hooks, FLAT_EVENT, 'hooks');
    const wanted = flatEntry(app, path, opts);
    const at = list.findIndex(isOurs);
    if (at >= 0) list[at] = { ...list[at], ...wanted };
    else list.push(wanted);
    next.version ??= 1;
    next.hooks ??= {};
    next.hooks[FLAT_EVENT] = list;
    return next;
  }
  const groups = mergeNested(next.hooks, nestedEntry(app, path, opts), 'hooks');
  next.hooks ??= {};
  next.hooks[NESTED_EVENT] = groups;
  return next;
}

function pruneNested(groups) {
  return groups.flatMap((group) => {
    if (!Array.isArray(group?.hooks)) return [group];
    const hooks = group.hooks.filter((hook) => !isOurs(hook));
    if (hooks.length === group.hooks.length) return [group];
    return hooks.length > 0 ? [{ ...group, hooks }] : [];
  });
}

export function removeSwarmBlock(app, settings) {
  if (!isPlainObject(settings)) return settings;
  const next = structuredClone(settings);
  try {
    if (app === 'antigravity') {
      const bundle = next[ANTIGRAVITY_BLOCK_BUNDLE];
      if (!isPlainObject(bundle)) return next;
      const kept = pruneNested(groupsOf(bundle, NESTED_EVENT, ANTIGRAVITY_BLOCK_BUNDLE));
      if (kept.length > 0) bundle[NESTED_EVENT] = kept;
      else delete bundle[NESTED_EVENT];
      if (Object.keys(bundle).length === 0) delete next[ANTIGRAVITY_BLOCK_BUNDLE];
      return next;
    }
    if (!isPlainObject(next.hooks)) return next;
    if (app === 'cursor' || app === 'copilot') {
      const list = groupsOf(next.hooks, FLAT_EVENT, 'hooks');
      const kept = list.filter((hook) => !isOurs(hook));
      if (kept.length === list.length) return next;
      if (kept.length > 0) next.hooks[FLAT_EVENT] = kept;
      else delete next.hooks[FLAT_EVENT];
    } else {
      const kept = pruneNested(groupsOf(next.hooks, NESTED_EVENT, 'hooks'));
      if (kept.length > 0) next.hooks[NESTED_EVENT] = kept;
      else delete next.hooks[NESTED_EVENT];
    }
    if (Object.keys(next.hooks).length === 0) delete next.hooks;
  } catch {
    // Nothing of ours can live in a malformed block; leave it for the user.
  }
  return next;
}

// ---- OpenCode plugin (index.mjs + package.json; same shape hook-health validates) ----

export function renderOpenCodeBlockPlugin() {
  const reason = swarmReason(OPENCODE_SPAWN_TOOL);
  return `// ${SWARM_BLOCK_MARKER}
// Blocks OpenCode's native \`${OPENCODE_SPAWN_TOOL}\` tool (a throw blocks the call, the model sees the message)
// unless it names one of the workspace roles (scout, runner, implementer, advisor), and points to \`aw-memory swarm run\`. Only the spawn tool is checked, so a sub-agent's own tool calls are never blocked.
// Escape hatch: ${ALLOW_NATIVE_ENV}=1 in the environment, or the file ~/${ALLOW_NATIVE_FILE}.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const SPAWN_TOOL = ${JSON.stringify(OPENCODE_SPAWN_TOOL)};
const ALLOWED_ROLES = ${JSON.stringify(ALLOWED_ROLES)};
const REASON = ${JSON.stringify(reason)};
export const swarmBlockMarker = ${JSON.stringify(SWARM_BLOCK_MARKER)};

function allowed() {
  if (/^(1|true|yes)$/i.test(String(process.env.${ALLOW_NATIVE_ENV} ?? '').trim())) return true;
  try {
    return existsSync(join(process.env.AW_HOME || process.env.HOME || homedir(), ${JSON.stringify(ALLOW_NATIVE_FILE)}));
  } catch {
    return false;
  }
}

let define = (d) => d;
try {
  const mod = await import('@opencode/plugin/promise/plugin');
  if (typeof mod?.define === 'function') define = mod.define;
} catch { /* the plain object form is accepted */ }

export default define({
  id: ${JSON.stringify(OPENCODE_BLOCK_PLUGIN_DIR)},
  async setup(ctx) {
    if (typeof ctx?.tool?.hook !== 'function') return;
    ctx.tool.hook('execute.before', async (toolCtx) => {
      if (toolCtx?.tool !== SPAWN_TOOL || allowed()) return;
      const role = String(toolCtx?.input?.agent ?? toolCtx?.args?.agent ?? '').trim().toLowerCase();
      if (!ALLOWED_ROLES.includes(role)) throw new Error(REASON);
    });
  },
});
`;
}

const OPENCODE_PACKAGE_JSON = `${JSON.stringify({ name: 'aw-swarm-block-opencode-plugin', private: true, type: 'module', exports: { '.': './index.mjs', './server': './index.mjs' } }, null, 2)}\n`;

function writeAtomic(path, text) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

export function openCodeBlockPluginInstalled(pluginDir) {
  try {
    return readFileSync(join(pluginDir, 'index.mjs'), 'utf8').includes(SWARM_BLOCK_MARKER) && existsSync(join(pluginDir, 'package.json'));
  } catch {
    return false;
  }
}

// Returns true when files changed.
export function installOpenCodeBlockPlugin(pluginDir) {
  const index = renderOpenCodeBlockPlugin();
  const file = join(pluginDir, 'index.mjs');
  const same = existsSync(file) && readFileSync(file, 'utf8') === index && existsSync(join(pluginDir, 'package.json'));
  if (same) return false;
  mkdirSync(pluginDir, { recursive: true });
  writeAtomic(join(pluginDir, 'package.json'), OPENCODE_PACKAGE_JSON);
  writeAtomic(file, index);
  return true;
}

// Only removes a directory that carries our marker, never one the user made under the same name.
export function removeOpenCodeBlockPlugin(pluginDir) {
  if (!openCodeBlockPluginInstalled(pluginDir)) return false;
  rmSync(pluginDir, { recursive: true, force: true });
  return true;
}

export const openCodeBlockPluginDir = (configDir) => join(configDir, 'plugins', OPENCODE_BLOCK_PLUGIN_DIR);
