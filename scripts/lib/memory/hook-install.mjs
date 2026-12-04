// Installs, removes, and reports the harness and git hooks that run
// `aw-memory hook <event>` (see hooks.mjs).
//
// Targets:
// - `claude`: merges SessionStart, UserPromptSubmit, PreToolUse (Bash, edits,
//   and the Read, Grep, and Glob reads the docs-access check needs), Stop,
//   SessionEnd, and PreCompact entries into `<root>/.claude/settings.json`.
// - `codex`: merges SessionStart, UserPromptSubmit, PreToolUse, and Stop entries into
//   `<root>/.codex/hooks.json` (Codex caps SessionEnd at 3 seconds, so Stop
//   does the capture). The gated user install uses $CODEX_HOME/hooks.json and
//   also adds PreCompact, PostToolUse, and SubagentStart. Codex reviews both hook sources.
// - `git`: a `post-commit` hook that imports each commit as a candidate.
// - `pre-commit`: a git `pre-commit` hook that guards the staged paths.
//
// Ownership: an entry is ours when its command mentions `AW_MEMORY_BIN` and
// runs `hook <event>`. JSON merges keep every other key, group, and hook in
// place and only add, update, or (on uninstall) remove our own entries. A file
// is rewritten only when its parsed content changes, so a re-run is
// byte-stable. Invalid JSON is never overwritten; it is reported as skipped.
// Git hooks go to `git rev-parse --git-path hooks`, which honours
// `core.hooksPath`. An existing hook that is not ours is renamed to
// `<name>.aw-chained` and run first by ours; uninstall renames it back.
//
// Commands call node on `${AW_MEMORY_BIN:-<absolute path>}`: the absolute path
// of this workspace's `scripts/aw-memory.mjs` at install time, overridable per
// machine with the AW_MEMORY_BIN environment variable. When the file is
// missing the hook exits 0, so a moved workspace never breaks the harness;
// `aw-memory hooks status` reports it.
//
// Install also writes `.aw/bin/aw-memory`, a small shim with the same
// resolution, so agents can run memory commands in this project without an
// `aw-memory` on PATH (pilot bug B10). The session-start hook names it by
// absolute path (memoryCommand). It is machine-specific: the scaffold
// excludes `.aw/bin/` in .git/info/exclude.
import { execFile as execFileCallback } from 'node:child_process';
import { chmod, copyFile, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);

export const HOOK_TARGETS = Object.freeze(['claude', 'codex', 'git', 'pre-commit']);
export const DEFAULT_HOOK_TARGETS = Object.freeze(['claude', 'git']);
export const CLAUDE_SETTINGS_PATH = '.claude/settings.json';
export const CODEX_HOOKS_PATH = '.codex/hooks.json';
export const CHAINED_SUFFIX = '.aw-chained';
export const GIT_HOOK_MARKER = '# aw-memory managed hook';
export const SHIM_PATH = '.aw/bin/aw-memory';
const SHIM_MARKER = '# aw-memory command shim';
const CODEX_USER_HOOK_MARKER = '# AW_CODEX_USER_MEMORY_HOOK';

// Default CLI path: this workspace's scripts/aw-memory.mjs.
export const DEFAULT_MEMORY_BIN = fileURLToPath(new URL('../../aw-memory.mjs', import.meta.url));

// Harness hook entries: event, matcher (null for none), hook event, timeout (s).
const CLAUDE_ENTRIES = Object.freeze([
  ['SessionStart', 'startup|resume|clear|compact', 'session-start', 10],
  ['UserPromptSubmit', null, 'user-prompt-submit', 10],
  ['PreToolUse', 'Bash|Edit|Write|MultiEdit|NotebookEdit|Read|Grep|Glob', 'pre-tool-use', 10],
  ['Stop', null, 'stop', 30],
  ['SessionEnd', null, 'session-end', 30],
  ['PreCompact', 'manual|auto', 'pre-compact', 30],
  ['SubagentStart', null, 'subagent-start', 10],
]);
const CODEX_ENTRIES = Object.freeze([
  ['SessionStart', 'startup|resume|clear|compact', 'session-start', 10],
  ['UserPromptSubmit', null, 'user-prompt-submit', 10],
  ['PreToolUse', 'Bash|apply_patch|Edit|Write', 'pre-tool-use', 10],
  ['Stop', null, 'stop', 30],
]);
const CODEX_USER_ENTRIES = Object.freeze([
  ['SessionStart', 'startup|resume|clear|compact|fork', 'session-start', 10],
  ...CODEX_ENTRIES.slice(1),
  ['PreCompact', 'manual|auto', 'pre-compact', 30],
  ['PostToolUse', 'Bash|apply_patch', 'post-tool-use', 10],
  ['SubagentStart', null, 'subagent-start', 10],
]);
const GIT_HOOKS = Object.freeze({ git: 'post-commit', 'pre-commit': 'pre-commit' });

function diagnostic(code, path, message) {
  return { code, path, message };
}

// `"${AW_MEMORY_BIN:-<bin>}"` as one double-quoted shell word. Inside the
// quotes `\`, `"`, `$`, backquote, and `}` (which would end the expansion) are
// escaped with a backslash.
export function binShellWord(bin = DEFAULT_MEMORY_BIN) {
  return `"\${AW_MEMORY_BIN:-${String(bin).replace(/[\\"$`}]/g, (char) => `\\${char}`)}}"`;
}

const BIN_PATTERN = /\$\{AW_MEMORY_BIN:-((?:[^}"\\]|\\.)*)\}/;

// The fallback path inside a command or script we wrote, unescaped.
function fallbackBin(text) {
  const match = String(text).match(BIN_PATTERN);
  return match ? match[1].replace(/\\(.)/g, '$1') : null;
}

// The command a harness runs for one hook event. `bin` is baked in as the
// fallback; AW_MEMORY_BIN wins when set.
export function hookCommand(event, bin = DEFAULT_MEMORY_BIN, { gate = false } = {}) {
  return `${gate ? `${USER_GATE}; ` : ''}f=${binShellWord(bin)}; [ -f "$f" ] || exit 0; exec node "$f" hook ${event}`;
}

// User-level hooks run for every project, so a cheap shell gate comes first:
// node starts only when the session's git root (else its start dir) has
// `.aw/memory`, or, in a linked worktree, when the main checkout has it
// (`.aw/` is untracked, so a worktree usually has none of its own; the hooks
// then read the main checkout's memory and never write it from the worktree).
export const USER_GATE = 'd="${CLAUDE_PROJECT_DIR:-$PWD}"; r=$(git -C "$d" rev-parse --show-toplevel 2>/dev/null || printf \'%s\' "$d"); c=$(git -C "$d" rev-parse --path-format=absolute --git-common-dir 2>/dev/null); [ -d "$r/.aw/memory" ] || [ -d "${c%/.git}/.aw/memory" ] || exit 0';

// The user-level Claude settings file; AW_USER_SETTINGS overrides it (tests).
export function userSettingsPath(env = process.env) {
  return env.AW_USER_SETTINGS || join(homedir(), '.claude', 'settings.json');
}

function codexUserSettingsPath() {
  return join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'hooks.json');
}

export function isAwHookCommand(command) {
  return typeof command === 'string' && command.includes('AW_MEMORY_BIN') && /\bhook [a-z-]+\b/.test(command);
}

// The path a hook command falls back to, or null when it is not ours.
export function hookCommandBin(command) {
  return isAwHookCommand(command) ? fallbackBin(command) : null;
}

// ---------------------------------------------------------------------------
// Options

export function normalizeHookTargets(value) {
  if (value === undefined || value === null) return { ok: true, targets: [...DEFAULT_HOOK_TARGETS] };
  const list = (Array.isArray(value) ? value : String(value).split(',')).map((item) => String(item).trim()).filter(Boolean);
  const named = list.filter((item) => item !== 'none');
  const unknown = named.filter((item) => !HOOK_TARGETS.includes(item));
  if (list.length === 0 || unknown.length > 0 || (list.includes('none') && named.length > 0)) {
    return { ok: false, diagnostics: [diagnostic('hooks.target', 'hooks', `must be none or a list of: ${HOOK_TARGETS.join(', ')}`)] };
  }
  return { ok: true, targets: HOOK_TARGETS.filter((target) => named.includes(target)) };
}

// ---------------------------------------------------------------------------
// JSON settings (Claude Code settings.json, Codex hooks.json)

async function readJsonObject(path) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { exists: false, value: {} };
    throw error;
  }
  try {
    const value = JSON.parse(text);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return { exists: true, invalid: 'not a JSON object' };
    return { exists: true, value };
  } catch (error) {
    return { exists: true, invalid: `invalid JSON (${error.message})` };
  }
}

function hookEntry(event, timeout, bin, gate = false) {
  return { type: 'command', command: hookCommand(event, bin, { gate }), timeout };
}

// Removes our hooks from every group of one event and drops a group only when
// removing ours left it empty.
function withoutOurHooks(groups, ownsCommand) {
  return groups.flatMap((group) => {
    if (!Array.isArray(group?.hooks)) return [group];
    const hooks = group.hooks.filter((hook) => !ownsCommand(hook?.command));
    if (hooks.length === group.hooks.length) return [group];
    return hooks.length > 0 ? [{ ...group, hooks }] : [];
  });
}

// Pure: settings with our entries added or updated. Our hook stays in the
// group it is already in; otherwise a new group is appended after the user's.
export function mergeHookSettings(settings, entries, bin, { gate = false, ownsCommand = isAwHookCommand, buildEntry = hookEntry } = {}) {
  const next = structuredClone(settings);
  if (next.hooks === undefined) next.hooks = {};
  if (next.hooks === null || typeof next.hooks !== 'object' || Array.isArray(next.hooks)) {
    throw new TypeError('"hooks" is not an object');
  }
  for (const [eventName, matcher, event, timeout] of entries) {
    const groups = Array.isArray(next.hooks[eventName]) ? next.hooks[eventName] : [];
    if (next.hooks[eventName] !== undefined && !Array.isArray(next.hooks[eventName])) {
      throw new TypeError(`"hooks.${eventName}" is not an array`);
    }
    const wanted = buildEntry(event, timeout, bin, gate);
    const ownsEvent = (hook) => ownsCommand(hook?.command) && hook.command.includes(`hook ${event}`);
    const owner = groups.find((group) => Array.isArray(group?.hooks) && group.hooks.some(ownsEvent));
    if (owner) {
      owner.hooks = owner.hooks.map((hook) => (ownsEvent(hook) ? { ...hook, ...wanted } : hook));
      // A group we share with user hooks keeps its matcher.
      if (owner.hooks.every((hook) => ownsCommand(hook?.command))) {
        if (matcher === null) delete owner.matcher;
        else owner.matcher = matcher;
      }
    } else {
      groups.push(matcher === null ? { hooks: [wanted] } : { matcher, hooks: [wanted] });
    }
    next.hooks[eventName] = groups;
  }
  return next;
}

// Pure: settings with our entries removed; empty events and `hooks` dropped.
export function removeHookSettings(settings, ownsCommand = isAwHookCommand) {
  const next = structuredClone(settings);
  if (!next.hooks || typeof next.hooks !== 'object' || Array.isArray(next.hooks)) return next;
  for (const [eventName, groups] of Object.entries(next.hooks)) {
    if (!Array.isArray(groups)) continue;
    const kept = withoutOurHooks(groups, ownsCommand);
    if (kept.length === 0) delete next.hooks[eventName];
    else next.hooks[eventName] = kept;
  }
  if (Object.keys(next.hooks).length === 0) delete next.hooks;
  return next;
}

function renderJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

async function applyJsonTarget(root, target, relativePath, entries, { action, bin, dryRun }) {
  const path = join(root, relativePath);
  const current = await readJsonObject(path);
  if (current.invalid) {
    return { target, path: relativePath, result: 'skipped', reason: `${current.invalid}; fix it or add the hooks by hand` };
  }
  if (action === 'uninstall' && !current.exists) return { target, path: relativePath, result: 'unchanged', reason: 'not installed' };

  let next;
  try {
    next = action === 'install' ? mergeHookSettings(current.value, entries, bin) : removeHookSettings(current.value);
  } catch (error) {
    return { target, path: relativePath, result: 'skipped', reason: `${error.message}; fix it or add the hooks by hand` };
  }
  if (JSON.stringify(next) === JSON.stringify(current.value)) {
    return { target, path: relativePath, result: 'unchanged', reason: action === 'install' ? 'hooks already installed' : 'no aw-memory hooks' };
  }
  let result;
  if (action === 'install') result = current.exists ? 'updated' : 'created';
  else result = 'removed';
  const events = entries.map(([eventName]) => eventName).join(', ');
  if (!dryRun) {
    if (action === 'uninstall' && target === 'claude' && Object.keys(next).length === 0) {
      await rm(path);
    } else {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, renderJson(next), 'utf8');
    }
  }
  return { target, path: relativePath, result, reason: action === 'install' ? `aw-memory hooks for ${events}; other settings and hooks kept` : 'aw-memory hooks removed; other settings and hooks kept' };
}

// True when the user-level settings file carries our hooks.
export async function userHooksInstalled(settingsPath = userSettingsPath()) {
  const current = await readJsonObject(settingsPath);
  if (current.invalid || !current.exists) return false;
  const groups = current.value.hooks && typeof current.value.hooks === 'object' ? Object.values(current.value.hooks) : [];
  return groups.some((list) => Array.isArray(list) && list.some((group) => Array.isArray(group?.hooks) && group.hooks.some((hook) => isAwHookCommand(hook?.command))));
}

// User-wide Codex trust applies even in untrusted projects. Pin both paths
// so a project cannot redirect the hook via PATH or AW_MEMORY_BIN.
const shQuote = (path) => `'${path.replaceAll("'", `'"'"'`)}'`;
const psQuote = (path) => `'${path.replaceAll("'", "''")}'`;

function codexUserHookEntry(event, timeout, bin) {
  const runtime = process.execPath;
  const unixBin = shQuote(bin);
  const unixRuntime = shQuote(runtime);
  const windowsBin = psQuote(bin);
  const windowsRuntime = psQuote(runtime);
  return {
    type: 'command',
    command: `[ -f ${unixBin} ] && [ -x ${unixRuntime} ] || exit 0; ${unixRuntime} ${unixBin} hook ${event} --codex-user || exit 0 ${CODEX_USER_HOOK_MARKER}`,
    commandWindows: `if ((Test-Path -LiteralPath ${windowsBin} -PathType Leaf) -and (Test-Path -LiteralPath ${windowsRuntime} -PathType Leaf)) { & ${windowsRuntime} ${windowsBin} hook ${event} --codex-user }; exit 0 ${CODEX_USER_HOOK_MARKER}`,
    timeout,
  };
}

function isCodexUserHookCommand(command) {
  return typeof command === 'string' && command.endsWith(CODEX_USER_HOOK_MARKER);
}

// Installs or removes the gated hooks in a user-level harness settings file.
// A timestamped backup is taken before any change; an unchanged file is not
// touched. Returns { ok, action, dry_run, bin, changes }.
export async function applyUserHooks({ action = 'install', target = 'claude', settingsPath, bin = DEFAULT_MEMORY_BIN, dryRun = false } = {}) {
  const codex = target === 'codex';
  const path = resolve(settingsPath ?? (codex ? codexUserSettingsPath() : userSettingsPath()));
  const base = { target, path };
  const done = (change) => ({ ok: true, action, dry_run: dryRun, bin, changes: [{ ...base, ...change }] });
  const current = await readJsonObject(path);
  const repair = codex ? 'correct the configuration before reinstalling' : 'fix it or add the hooks by hand';
  if (current.invalid) return done({ result: 'skipped', reason: `${current.invalid}; ${repair}` });
  if (action === 'uninstall' && !current.exists) return done({ result: 'unchanged', reason: 'not installed' });
  let next;
  try {
    const entries = codex ? CODEX_USER_ENTRIES : CLAUDE_ENTRIES;
    const ownsCommand = codex ? isCodexUserHookCommand : isAwHookCommand;
    const buildEntry = codex ? codexUserHookEntry : hookEntry;
    next = action === 'install'
      ? mergeHookSettings(current.value, entries, codex ? resolve(bin) : bin, { gate: true, ownsCommand, buildEntry })
      : removeHookSettings(current.value, ownsCommand);
  } catch (error) {
    return done({ result: 'skipped', reason: `${error.message}; ${repair}` });
  }
  if (JSON.stringify(next) === JSON.stringify(current.value)) {
    return done({ result: 'unchanged', reason: action === 'install' ? 'hooks already installed' : 'no aw-memory hooks' });
  }
  let backup;
  if (!dryRun) {
    if (current.exists) {
      backup = `${path}.aw-backup-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      await copyFile(path, backup);
    }
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, renderJson(next), 'utf8');
  }
  const result = action === 'install' ? (current.exists ? 'updated' : 'created') : 'removed';
  let reason = action === 'install' ? 'gated aw-memory hooks for every project; other settings and hooks kept' : 'aw-memory hooks removed; other settings and hooks kept';
  if (codex && action === 'install') reason += '; Codex reviews new or changed definitions in /hooks';
  return done({ result, ...(backup ? { backup } : {}), reason });
}

async function jsonTargetStatus(root, target, relativePath, entries) {
  const current = await readJsonObject(join(root, relativePath));
  if (current.invalid) return { target, path: relativePath, installed: false, detail: current.invalid };
  const groups = current.value.hooks && typeof current.value.hooks === 'object' ? current.value.hooks : {};
  const events = [];
  const bins = new Set();
  for (const [eventName, , event] of entries) {
    const hooks = (Array.isArray(groups[eventName]) ? groups[eventName] : []).flatMap((group) => (Array.isArray(group?.hooks) ? group.hooks : []));
    const ours = hooks.find((hook) => isAwHookCommand(hook?.command) && hook.command.includes(`hook ${event}`));
    if (ours) {
      events.push(eventName);
      bins.add(hookCommandBin(ours.command));
    }
  }
  return {
    target,
    path: relativePath,
    installed: events.length === entries.length,
    events,
    missing: entries.map(([eventName]) => eventName).filter((name) => !events.includes(name)),
    bins: [...bins].filter(Boolean),
  };
}

// ---------------------------------------------------------------------------
// Git hooks

// Absolute hooks directory (honours core.hooksPath and worktrees), or null
// when the root is not a git work tree or git is missing.
export async function gitHooksDir(root) {
  try {
    const { stdout } = await execFile('git', ['rev-parse', '--git-path', 'hooks'], { cwd: root });
    const path = stdout.trim();
    return isAbsolute(path) ? path : resolve(root, path);
  } catch (error) {
    if (error.code === 'ENOENT' || typeof error.code === 'number') return null;
    throw error;
  }
}

// The git hook script. It runs a chained pre-existing hook first and keeps
// its exit status, then runs aw-memory; a missing node or CLI fails open.
export function renderGitHook(name, bin = DEFAULT_MEMORY_BIN) {
  const blocking = name === 'pre-commit';
  return [
    '#!/bin/sh',
    `${GIT_HOOK_MARKER} (${name}). Installed by \`aw-memory hooks install\`; remove with \`aw-memory hooks uninstall\`.`,
    `# A hook that existed before is kept as ${name}${CHAINED_SUFFIX} and runs first.`,
    'hook_dir=$(dirname "$0")',
    'status=0',
    `if [ -x "$hook_dir/${name}${CHAINED_SUFFIX}" ]; then`,
    `  "$hook_dir/${name}${CHAINED_SUFFIX}" "$@" || status=$?`,
    'fi',
    ...(blocking ? ['[ "$status" -eq 0 ] || exit "$status"'] : []),
    `f=${binShellWord(bin)}`,
    'if [ -f "$f" ] && command -v node >/dev/null 2>&1; then',
    blocking
      ? `  node "$f" hook ${name} </dev/null || exit $?`
      : `  node "$f" hook ${name} </dev/null >/dev/null 2>&1 || true`,
    'fi',
    'exit "$status"',
    '',
  ].join('\n');
}

async function fileKind(path) {
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink()) return 'symlink';
    return info.isFile() ? 'file' : 'other';
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function readIfFile(path) {
  return (await fileKind(path)) === 'file' ? readFile(path, 'utf8') : null;
}

function displayPath(root, path) {
  const inside = relative(root, path).replace(/\\/g, '/');
  return inside.startsWith('../') || isAbsolute(inside) ? path : inside;
}

async function writeExecutable(path, contents) {
  await writeFile(path, contents, 'utf8');
  await chmod(path, 0o755);
}

async function installGitHook(root, dir, target, name, { bin, dryRun }) {
  const path = join(dir, name);
  const chained = `${path}${CHAINED_SUFFIX}`;
  const shown = displayPath(root, path);
  const wanted = renderGitHook(name, bin);
  const kind = await fileKind(path);

  if (kind === null) {
    if (!dryRun) {
      await mkdir(dir, { recursive: true });
      await writeExecutable(path, wanted);
    }
    return { target, path: shown, result: 'created', reason: `${name} hook` };
  }
  if (kind !== 'file') {
    return { target, path: shown, result: 'skipped', reason: `existing ${name} is a ${kind}; chain aw-memory into it by hand` };
  }
  const existing = await readFile(path, 'utf8');
  if (existing.includes(GIT_HOOK_MARKER)) {
    if (existing === wanted) return { target, path: shown, result: 'unchanged', reason: 'hook already installed' };
    if (!dryRun) await writeExecutable(path, wanted);
    return { target, path: shown, result: 'updated', reason: `${name} hook refreshed` };
  }
  if (await fileKind(chained) !== null) {
    return { target, path: shown, result: 'skipped', reason: `${name}${CHAINED_SUFFIX} already exists; resolve it by hand` };
  }
  if (!dryRun) {
    await rename(path, chained);
    await writeExecutable(path, wanted);
  }
  return { target, path: shown, result: 'chained', reason: `existing ${name} kept as ${name}${CHAINED_SUFFIX} and run first` };
}

async function uninstallGitHook(root, dir, target, name, { dryRun }) {
  const path = join(dir, name);
  const chained = `${path}${CHAINED_SUFFIX}`;
  const shown = displayPath(root, path);
  const existing = await readIfFile(path);
  if (existing === null || !existing.includes(GIT_HOOK_MARKER)) {
    return { target, path: shown, result: 'unchanged', reason: 'no aw-memory hook' };
  }
  const hasChained = await fileKind(chained) === 'file';
  if (!dryRun) {
    await rm(path);
    if (hasChained) await rename(chained, path);
  }
  return { target, path: shown, result: 'removed', reason: hasChained ? `original ${name} restored` : `${name} hook removed` };
}

async function gitHookStatus(root, dir, target, name) {
  const path = join(dir, name);
  const existing = await readIfFile(path);
  const installed = existing !== null && existing.includes(GIT_HOOK_MARKER);
  const bin = installed ? fallbackBin(existing) : null;
  return {
    target,
    path: displayPath(root, path),
    installed,
    chained: installed && await fileKind(`${path}${CHAINED_SUFFIX}`) === 'file',
    bins: bin ? [bin] : [],
    detail: existing !== null && !installed ? `a ${name} hook that is not aw-memory's exists` : undefined,
  };
}

// ---------------------------------------------------------------------------
// Command shim

export function renderShim(bin = DEFAULT_MEMORY_BIN) {
  return [
    '#!/bin/sh',
    `${SHIM_MARKER}. Installed by \`aw-memory hooks install\`; removed by \`aw-memory hooks uninstall\`.`,
    '# It names this machine\'s agentic workspace, so keep it out of version control.',
    `f=${binShellWord(bin)}`,
    'if [ ! -f "$f" ]; then',
    '  echo "aw-memory: $f not found; set AW_MEMORY_BIN or run aw-memory hooks install again" >&2',
    '  exit 1',
    'fi',
    'exec node "$f" "$@"',
    '',
  ].join('\n');
}

async function applyShim(root, { action, bin, dryRun }) {
  const path = join(root, SHIM_PATH);
  const existing = await readIfFile(path);
  if (action === 'uninstall') {
    if (existing === null || !existing.includes(SHIM_MARKER)) return { path: SHIM_PATH, result: 'unchanged', reason: 'no aw-memory shim' };
    if (!dryRun) await rm(path);
    return { path: SHIM_PATH, result: 'removed', reason: 'command shim removed' };
  }
  const wanted = renderShim(bin);
  if (existing === wanted) return { path: SHIM_PATH, result: 'unchanged', reason: 'command shim already installed' };
  if (existing !== null && !existing.includes(SHIM_MARKER)) return { path: SHIM_PATH, result: 'skipped', reason: 'a file that is not aw-memory\'s shim exists there' };
  if (!dryRun) {
    await mkdir(dirname(path), { recursive: true });
    await writeExecutable(path, wanted);
  }
  return { path: SHIM_PATH, result: existing === null ? 'created' : 'updated', reason: 'runs aw-memory for this project without a PATH entry' };
}

// Writes the project shim when missing or stale; leaves a foreign file alone.
export async function ensureShim(root, { bin = DEFAULT_MEMORY_BIN } = {}) {
  return applyShim(resolve(root), { action: 'install', bin, dryRun: false });
}

// How an agent runs aw-memory in this project: the absolute path of the
// installed shim, else node on this workspace's CLI.
export async function memoryCommand(root, { bin = DEFAULT_MEMORY_BIN, preferShim = true } = {}) {
  if (!preferShim) {
    return process.platform === 'win32'
      ? `& ${psQuote(process.execPath)} ${psQuote(bin)}`
      : `${shQuote(process.execPath)} ${shQuote(bin)}`;
  }
  const shim = join(resolve(root), SHIM_PATH);
  if (await fileKind(shim) === 'file' && (await readFile(shim, 'utf8')).includes(SHIM_MARKER)) return /\s/.test(shim) ? `"${shim}"` : shim;
  return `node ${/\s/.test(bin) ? `"${bin}"` : bin}`;
}

// ---------------------------------------------------------------------------
// Entry points

const JSON_TARGETS = Object.freeze({
  claude: [CLAUDE_SETTINGS_PATH, CLAUDE_ENTRIES],
  codex: [CODEX_HOOKS_PATH, CODEX_ENTRIES],
});

// Installs or removes hooks for `targets`. Returns { ok, changes } where each
// change is { target, path, result, reason } and result is created, updated,
// chained, removed, unchanged, or skipped. `dryRun` reports without writing.
export async function applyHooks(root, { action = 'install', targets = DEFAULT_HOOK_TARGETS, bin = DEFAULT_MEMORY_BIN, dryRun = false, userSettings = userSettingsPath() } = {}) {
  const projectRoot = resolve(root);
  const changes = [];
  let hooksDir;
  for (const target of targets) {
    if (JSON_TARGETS[target]) {
      const [path, entries] = JSON_TARGETS[target];
      if (action === 'install' && target === 'claude' && await userHooksInstalled(userSettings)) {
        changes.push({ target, path, result: 'skipped', reason: 'user-level hooks cover this project' });
        continue;
      }
      changes.push(await applyJsonTarget(projectRoot, target, path, entries, { action, bin, dryRun }));
      continue;
    }
    if (hooksDir === undefined) hooksDir = await gitHooksDir(projectRoot);
    const name = GIT_HOOKS[target];
    if (hooksDir === null) {
      changes.push({ target, path: name, result: 'skipped', reason: 'not a git work tree (or git is not installed)' });
    } else if (action === 'install') {
      changes.push(await installGitHook(projectRoot, hooksDir, target, name, { bin, dryRun }));
    } else {
      changes.push(await uninstallGitHook(projectRoot, hooksDir, target, name, { dryRun }));
    }
  }
  // The shim comes with any install, and goes when the harness hooks that
  // name it (claude, codex) are removed.
  let shim = null;
  if (action === 'install' && targets.length > 0) shim = await applyShim(projectRoot, { action, bin, dryRun });
  if (action === 'uninstall' && targets.some((target) => JSON_TARGETS[target])) shim = await applyShim(projectRoot, { action, bin, dryRun });
  return { ok: true, action, dry_run: dryRun, bin, changes, ...(shim ? { shim } : {}) };
}

async function binExists(path) {
  return path !== null && await fileKind(path) === 'file';
}

// Reports every target (installed or not), the CLI path each one calls, and
// whether that path exists. Read-only.
export async function hookStatus(root, { env = process.env } = {}) {
  const projectRoot = resolve(root);
  const targets = [];
  for (const target of HOOK_TARGETS) {
    if (JSON_TARGETS[target]) {
      const [path, entries] = JSON_TARGETS[target];
      targets.push(await jsonTargetStatus(projectRoot, target, path, entries));
      continue;
    }
    const dir = await gitHooksDir(projectRoot);
    targets.push(dir === null
      ? { target, path: GIT_HOOKS[target], installed: false, detail: 'not a git work tree', bins: [] }
      : await gitHookStatus(projectRoot, dir, target, GIT_HOOKS[target]));
  }
  const override = env.AW_MEMORY_BIN || null;
  for (const entry of targets) {
    const effective = override ?? entry.bins[0] ?? null;
    entry.bin = effective;
    entry.bin_exists = effective === null ? null : await binExists(effective);
  }
  return { ok: true, override, default_bin: DEFAULT_MEMORY_BIN, targets };
}

// ---------------------------------------------------------------------------
// Rendering

export function renderHookChanges(result, { heading = '## Harness Hooks', codexUser = false } = {}) {
  const lines = [heading, ''];
  if (result.changes.length === 0) lines.push('- none requested (--hooks none)');
  for (const change of result.changes) {
    const verb = result.dry_run && !['unchanged', 'skipped'].includes(change.result) ? `would be ${change.result}` : change.result;
    lines.push(`- ${change.target}: \`${change.path}\` ${verb}: ${change.reason}`);
  }
  if (result.shim) {
    const verb = result.dry_run && !['unchanged', 'skipped'].includes(result.shim.result) ? `would be ${result.shim.result}` : result.shim.result;
    lines.push(`- shim: \`${result.shim.path}\` ${verb}: ${result.shim.reason}`);
  }
  if (result.changes.some((change) => change.result !== 'skipped' && change.result !== 'removed') && result.action === 'install') {
    const runtimeNote = codexUser
      ? `Codex user hooks use the installed Node runtime and \`${result.bin}\`.`
      : `Hooks run \`node \${AW_MEMORY_BIN:-${result.bin}}\`; set AW_MEMORY_BIN where the workspace lives elsewhere.`;
    lines.push('', runtimeNote);
  }
  lines.push('');
  return lines.join('\n');
}

export function renderHookStatus(status) {
  const lines = ['# Project Memory Hooks', ''];
  for (const entry of status.targets) {
    let state = entry.installed ? 'installed' : 'not installed';
    if (!entry.installed && entry.events?.length > 0) state = `partly installed (missing ${entry.missing.join(', ')})`;
    if (entry.chained) state += ', chained to the previous hook';
    const bin = entry.installed || entry.events?.length > 0
      ? `; CLI ${entry.bin}${entry.bin_exists ? '' : ' (MISSING: hooks do nothing until AW_MEMORY_BIN or a reinstall fixes it)'}`
      : '';
    lines.push(`- ${entry.target}: \`${entry.path}\` ${state}${bin}${entry.detail ? `; ${entry.detail}` : ''}`);
  }
  lines.push('', status.override ? `AW_MEMORY_BIN is set: ${status.override}.` : 'AW_MEMORY_BIN is not set; hooks use the path baked in at install time.', '');
  return lines.join('\n');
}
