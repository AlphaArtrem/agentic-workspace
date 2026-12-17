// Installs the aw-vm-guard hook (scripts/aw-vm-guard-hook.mjs) into every supported
// app and migrates the legacy claude-vm-block.sh / codex-vm-block.sh registrations.
//
// Layout: pure merge/remove functions on parsed settings, plus one I/O orchestrator.
// Safety contract: a settings file that held a legacy guard is rewritten once, atomically,
// with the AW guard added in the same write, after the legacy files were backed up.
// Uninstall restores the legacy entries recorded in the backup manifest.
import {
  copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opencodeUserConfigDir, stableNodePath } from './memory/hook-install.mjs';
import { addedSettingsPath } from './skill-overrides.mjs';
import { parseAddedSettingsDoc, recordAddedHook, removeAddedHook } from './health-hook-install.mjs';
import { machineHasTorVm } from './vm-guard-host.mjs';

export const VM_GUARD_MARKER = 'AW_VM_GUARD';
export const VM_GUARD_HOOK_PATH = fileURLToPath(new URL('../aw-vm-guard-hook.mjs', import.meta.url));
export const VM_GUARD_TIMEOUT_SECONDS = 5;
export const VM_GUARD_APPS = Object.freeze(['claude', 'codex', 'antigravity', 'cursor', 'copilot', 'opencode']);
export const ANTIGRAVITY_VM_BUNDLE = 'aw-vm-guard';
export const OPENCODE_VM_PLUGIN_DIR = 'aw-vm-guard';

export const CLAUDE_MATCHER = 'Bash|Read|Edit|Write|MultiEdit|NotebookEdit|Grep|Glob|mcp__computer-use__.*|mcp__remote-devices__computer.*';
export const CODEX_MATCHER = 'Bash|apply_patch|Edit|Write|mcp__.*';
export const CODEX_SESSION_MATCHER = 'startup|resume|clear|compact|fork';
export const CURSOR_MATCHER = 'Shell|Write|Edit|StrReplace|MultiEdit|EditNotebook|Read|Grep|Glob|Delete|ApplyPatch|apply_patch';
export const ANTIGRAVITY_MATCHER = 'run_command|edit_file|write_file|read_file|view_file|grep_search|find_by_name|write_to_file|replace_file_content|multi_replace_file_content|list_dir|view_file_outline|view_code_item|send_command_input';

const LEGACY_SCRIPTS = Object.freeze({ claude: 'claude-vm-block.sh', codex: 'codex-vm-block.sh' });
const BACKUP_FILES = Object.freeze([
  ['.claude/hooks/claude-vm-block.sh', 'claude-vm-block.sh'],
  ['.codex/hooks/codex-vm-block.sh', 'codex-vm-block.sh'],
  ['.claude/settings.json', 'claude-settings.json'],
  ['.codex/hooks.json', 'codex-hooks.json'],
]);

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const shQuote = (v) => `'${String(v).replaceAll("'", `'"'"'`)}'`;
const psQuote = (v) => String(v).replaceAll("'", "''");
const resolveHookPath = (p) => (/^[A-Za-z]:[\\/]/.test(String(p)) ? String(p) : resolve(String(p)));
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- commands ----

const BLOCK_REASON = 'aw-vm-guard: the guard could not run; blocked to be safe';
const DENY_JSON = Object.freeze({
  cursor: JSON.stringify({ permission: 'deny', user_message: BLOCK_REASON, agent_message: BLOCK_REASON }),
  copilot: JSON.stringify({ permissionDecision: 'deny', permissionDecisionReason: BLOCK_REASON }),
  opencode: JSON.stringify({ decision: 'deny', reason: BLOCK_REASON }),
  antigravity: JSON.stringify({ decision: 'deny', reason: BLOCK_REASON }),
});

// The guard decision is the exit code: 0 allow, 2 deny, anything else (missing script, no node,
// crash, exit 127) is turned into a deny, because a non-blocking failure would allow the call.
// The runtime is the baked stable node path when executable, else `node` from PATH.
// POSIX: no `exec`, so the wrapper can see the exit code; stdin flows straight to the hook.
// The static notice fails open: it is context, not a guard.
// Windows: Claude runs hooks through Git Bash (sh wrapper), Cursor and Antigravity through cmd.exe,
// Codex and Copilot through PowerShell.
export function vmGuardCommand(harness, path = VM_GUARD_HOOK_PATH, { platform = process.platform, notice = false, runtime } = {}) {
  const resolved = resolveHookPath(path);
  const node = runtime ?? stableNodePath({ platform });
  // Claude differs on Windows: native Claude Code requires Git Bash and runs `command` strings
  // through it, so cmd.exe's `if exist` would fail there (and onFailure: block would then block every
  // call). Claude therefore gets the POSIX sh wrapper with forward-slash paths. Cursor and Antigravity
  // use cmd.exe (as mnema does); Codex and Copilot use PowerShell.
  const gitBash = platform === 'win32' && harness === 'claude';
  if (platform === 'win32' && !gitBash) {
    return harness === 'codex' || harness === 'copilot'
      ? powershellCommand(harness, resolved, { notice, runtime: node })
      : cmdCommand(harness, resolved, { notice, runtime: node });
  }
  const shPath = (value) => (gitBash ? String(value).replaceAll('\\', '/') : value);
  const tail = `--harness ${harness}${notice ? ' notice' : ''}`;
  const json = DENY_JSON[harness] ? `printf '%s\\n' '${DENY_JSON[harness]}'; ` : '';
  // The script path is baked in; there is deliberately no environment override at hook run time.
  const pick = `f=${shQuote(shPath(resolved))}; n=${shQuote(shPath(node))}; [ -x "$n" ] || n=$(command -v node 2>/dev/null)`;
  if (notice) {
    return `${pick}; { [ -f "$f" ] && [ -n "$n" ]; } || exit 0; "$n" "$f" ${tail}; exit 0 # ${VM_GUARD_MARKER}`;
  }
  const block = `blk() { ${json}echo "${BLOCK_REASON} ($1)" >&2; exit 2; }`;
  return `${pick}; ${block}; [ -f "$f" ] || blk "aw-vm-guard missing: $f"; [ -n "$n" ] || blk "node not found"; "$n" "$f" ${tail}; rc=$?; [ "$rc" -eq 0 ] || [ "$rc" -eq 2 ] || blk "exit $rc"; exit "$rc" # ${VM_GUARD_MARKER}`;
}

// cmd.exe form (Cursor, Antigravity), same shape as mnema's Windows hooks: only a missing
// node or script needs the wrapper, the hook script fails closed on its own errors.
function cmdCommand(harness, path, { notice = false, runtime }) {
  const p = String(path).replace(/["%]/g, '');
  const n = String(runtime).replace(/["%]/g, '');
  const run = `"${n}" "${p}" --harness ${harness}${notice ? ' notice' : ''}`;
  if (notice) return `if exist "${n}" (if exist "${p}" (${run})) & rem ${VM_GUARD_MARKER}`;
  const deny = `echo ${BLOCK_REASON} 1>&2 & ${DENY_JSON[harness] ? `echo ${DENY_JSON[harness]} & ` : ''}exit /b 2`;
  return `if exist "${n}" (if exist "${p}" (${run}) else (${deny})) else (${deny}) & rem ${VM_GUARD_MARKER}`;
}

// PowerShell form (Codex commandWindows, Copilot powershell); `$input |` forwards stdin to node.
function powershellCommand(harness, path, { notice = false, runtime }) {
  const p = psQuote(resolveHookPath(path));
  const node = psQuote(runtime);
  const json = DENY_JSON[harness] ? `Write-Output '${DENY_JSON[harness]}'; ` : '';
  const deny = `{ [Console]::Error.WriteLine('${BLOCK_REASON}'); ${json}exit 2 }`;
  const present = `(Test-Path -LiteralPath '${p}' -PathType Leaf) -and (Test-Path -LiteralPath '${node}' -PathType Leaf)`;
  const run = `$input | & '${node}' '${p}' --harness ${harness}${notice ? ' notice' : ''}`;
  const check = notice
    ? 'exit 0'
    : `if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 2) ${deny}; exit $LASTEXITCODE`;
  return `if (-not (${present})) ${notice ? 'exit 0' : deny}; ${run}; ${check} # ${VM_GUARD_MARKER}`;
}

// Ownership is the guard's own marker or script name only. The `--harness <app>` flag is shared
// with AW's skill-nudge hooks, so matching it would strip their entries on a no-VM install.
export function isVmGuardCommand(command) {
  return typeof command === 'string' && (command.includes(VM_GUARD_MARKER) || command.includes('aw-vm-guard-hook.mjs'));
}
const isOurHook = (h) => isVmGuardCommand(h?.command) || isVmGuardCommand(h?.bash) || isVmGuardCommand(h?.powershell);
export const isLegacyVmGuardCommand = (c) => typeof c === 'string' && (c.includes('claude-vm-block.sh') || c.includes('codex-vm-block.sh') || c.includes('CODEX_VM_BLOCK'));
const isLegacyHook = (h) => isLegacyVmGuardCommand(h?.command);
const isNoticeHook = (h) => /--harness \w+ notice\b/.test(String(h?.command ?? ''));

// ---- Claude / Codex (hooks.EVENT = [{ matcher?, hooks: [...] }]) ----

function groupSpecs(app, path, { platform, runtime }) {
  const opts = { platform, runtime };
  if (app === 'claude') {
    return [
      { event: 'PreToolUse', matcher: CLAUDE_MATCHER, notice: false, hook: { type: 'command', command: vmGuardCommand('claude', path, opts), timeout: VM_GUARD_TIMEOUT_SECONDS, onFailure: 'block' } },
      { event: 'SessionStart', matcher: null, notice: true, hook: { type: 'command', command: vmGuardCommand('claude', path, { ...opts, notice: true }), timeout: VM_GUARD_TIMEOUT_SECONDS } },
    ];
  }
  const codexHook = (notice) => ({
    type: 'command',
    command: vmGuardCommand('codex', path, { ...opts, platform: 'linux', notice }),
    commandWindows: powershellCommand('codex', path, { notice, runtime }),
    timeout: VM_GUARD_TIMEOUT_SECONDS,
  });
  return [
    { event: 'PreToolUse', matcher: CODEX_MATCHER, notice: false, hook: codexHook(false) },
    { event: 'SessionStart', matcher: CODEX_SESSION_MATCHER, notice: true, hook: codexHook(true) },
  ];
}

function hooksObject(settings) {
  if (settings.hooks === undefined) return {};
  if (!isPlainObject(settings.hooks)) throw new TypeError('"hooks" is not an object');
  return settings.hooks;
}

// Drops hooks matching `pred` from every event; empty groups/events are pruned.
// Returns the removed entries so uninstall can put them back.
function stripHooks(settings, pred) {
  const next = structuredClone(settings);
  const removed = [];
  const hooks = hooksObject(next);
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) continue;
    let touched = false;
    const kept = groups.flatMap((group) => {
      if (!Array.isArray(group?.hooks)) return [group];
      const keep = group.hooks.filter((h) => !pred(h));
      if (keep.length === group.hooks.length) return [group];
      touched = true;
      for (const hook of group.hooks.filter(pred)) removed.push({ event, ...(group.matcher !== undefined ? { matcher: group.matcher } : {}), hook });
      return keep.length > 0 ? [{ ...group, hooks: keep }] : [];
    });
    if (!touched) continue;
    if (kept.length > 0) hooks[event] = kept;
    else delete hooks[event];
  }
  if (next.hooks !== undefined && Object.keys(hooks).length === 0) delete next.hooks;
  return { settings: next, removed };
}

function addHooks(settings, entries) {
  const next = structuredClone(settings);
  next.hooks ??= {};
  for (const { event, matcher, hook, notice } of entries) {
    const groups = next.hooks[event] ?? [];
    if (!Array.isArray(groups)) throw new TypeError(`"hooks.${event}" is not an array`);
    const owner = groups.find((g) => Array.isArray(g?.hooks) && g.hooks.some((h) => isOurHook(h) && isNoticeHook(h) === Boolean(notice)));
    if (owner) {
      owner.hooks = owner.hooks.map((h) => (isOurHook(h) && isNoticeHook(h) === Boolean(notice) ? { ...h, ...hook } : h));
      if (owner.hooks.length === 1 && matcher !== null) owner.matcher = matcher;
    } else {
      groups.push({ ...(matcher !== null ? { matcher } : {}), hooks: [hook] });
    }
    next.hooks[event] = groups;
  }
  return next;
}

export function mergeVmGuardGroups(app, settings, { hookPath = VM_GUARD_HOOK_PATH, platform = process.platform, runtime = stableNodePath({ platform }), stripLegacy = true } = {}) {
  if (!isPlainObject(settings)) throw new TypeError('settings is not an object');
  const stripped = stripLegacy ? stripHooks(settings, isLegacyHook) : { settings, removed: [] };
  const merged = addHooks(stripped.settings, groupSpecs(app, hookPath, { platform, runtime }));
  // Never write a file that lost its legacy guard without gaining ours.
  if (!vmGuardInstalled(merged)) throw new Error('internal error: aw-vm-guard entry missing after merge');
  return { settings: merged, removed: stripped.removed };
}

export function vmGuardInstalled(settings) {
  try {
    const hooks = hooksObject(settings);
    const has = (event) => Array.isArray(hooks[event]) && hooks[event].some((g) => Array.isArray(g?.hooks) && g.hooks.some(isOurHook));
    return has('PreToolUse');
  } catch {
    return false;
  }
}

export function removeVmGuardGroups(settings) {
  return stripHooks(settings, isOurHook);
}

function restoreLegacyGroups(settings, removed) {
  const next = structuredClone(settings);
  if (removed.length > 0) next.hooks ??= {};
  for (const { event, matcher, hook } of removed) {
    const groups = Array.isArray(next.hooks[event]) ? next.hooks[event] : [];
    if (!groups.some((g) => Array.isArray(g?.hooks) && g.hooks.some((h) => sameJson(h, hook)))) {
      groups.push({ ...(matcher !== undefined ? { matcher } : {}), hooks: [hook] });
    }
    next.hooks[event] = groups;
  }
  return next;
}

// ---- Antigravity (bundle key with event lists) ----

export function mergeVmGuardAntigravity(settings, { hookPath = VM_GUARD_HOOK_PATH, platform = process.platform, runtime = stableNodePath({ platform }) } = {}) {
  if (!isPlainObject(settings)) throw new TypeError('settings is not an object');
  const handler = { type: 'command', command: vmGuardCommand('antigravity', hookPath, { platform, runtime }), timeout: VM_GUARD_TIMEOUT_SECONDS };
  return { ...structuredClone(settings), [ANTIGRAVITY_VM_BUNDLE]: { PreToolUse: [{ matcher: ANTIGRAVITY_MATCHER, hooks: [handler] }] } };
}

export function removeVmGuardAntigravity(settings) {
  const next = structuredClone(settings);
  delete next[ANTIGRAVITY_VM_BUNDLE];
  return next;
}

export const vmGuardAntigravityInstalled = (settings) => isPlainObject(settings) && isPlainObject(settings[ANTIGRAVITY_VM_BUNDLE]);

// ---- Cursor / Copilot (flat per-event lists under hooks) ----

function mergeFlat(settings, event, wanted) {
  if (!isPlainObject(settings)) throw new TypeError('settings is not an object');
  const next = structuredClone(settings);
  next.version ??= 1;
  next.hooks ??= {};
  if (!isPlainObject(next.hooks)) throw new TypeError('"hooks" is not an object');
  const list = next.hooks[event] ?? [];
  if (!Array.isArray(list)) throw new TypeError(`"hooks.${event}" is not an array`);
  const at = list.findIndex(isOurHook);
  if (at >= 0) list[at] = { ...list[at], ...wanted };
  else list.push(wanted);
  next.hooks[event] = list;
  return next;
}

function removeFlat(settings) {
  const next = structuredClone(settings);
  if (!isPlainObject(next.hooks)) return next;
  for (const [event, list] of Object.entries(next.hooks)) {
    if (!Array.isArray(list)) continue;
    const kept = list.filter((h) => !isOurHook(h));
    if (kept.length === list.length) continue;
    if (kept.length > 0) next.hooks[event] = kept;
    else delete next.hooks[event];
  }
  if (Object.keys(next.hooks).length === 0) delete next.hooks;
  return next;
}

const flatInstalled = (settings) => isPlainObject(settings?.hooks) && Array.isArray(settings.hooks.preToolUse) && settings.hooks.preToolUse.some(isOurHook);

export function mergeVmGuardCursor(settings, { hookPath = VM_GUARD_HOOK_PATH, platform = process.platform, runtime = stableNodePath({ platform }) } = {}) {
  return mergeFlat(settings, 'preToolUse', {
    command: vmGuardCommand('cursor', hookPath, { platform, runtime }),
    timeout: VM_GUARD_TIMEOUT_SECONDS,
    matcher: CURSOR_MATCHER,
  });
}

export function mergeVmGuardCopilot(settings, { hookPath = VM_GUARD_HOOK_PATH, platform = process.platform, runtime = stableNodePath({ platform }) } = {}) {
  return mergeFlat(settings, 'preToolUse', {
    type: 'command',
    bash: vmGuardCommand('copilot', hookPath, { platform: 'linux', runtime }),
    powershell: powershellCommand('copilot', hookPath, { runtime }),
    timeoutSec: VM_GUARD_TIMEOUT_SECONDS,
  });
}

export const removeVmGuardCursor = removeFlat;
export const removeVmGuardCopilot = removeFlat;
export const vmGuardCursorInstalled = flatInstalled;
export const vmGuardCopilotInstalled = flatInstalled;

// ---- OpenCode plugin ----

export function renderOpenCodePlugin({ hookPath = VM_GUARD_HOOK_PATH, runtime = stableNodePath() } = {}) {
  return `// ${VM_GUARD_MARKER}
// Calls the aw-vm-guard hook before every tool call and shell command; a deny (or any
// failure to run the guard) throws, which blocks the call.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const NODE_BIN = ${JSON.stringify(runtime)};
const HOOK_PATH = ${JSON.stringify(resolveHookPath(hookPath))};
export const vmGuardMarker = ${JSON.stringify(VM_GUARD_MARKER)};

function guard(payload) {
  const script = HOOK_PATH;
  if (!existsSync(script)) throw new Error(\`aw-vm-guard missing: \${script}\`);
  const node = existsSync(NODE_BIN) ? NODE_BIN : 'node';
  const run = spawnSync(node, [script, '--harness', 'opencode'], {
    input: JSON.stringify(payload), encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL',
  });
  if (run.error || run.status === null) throw new Error(\`aw-vm-guard failed: \${run.error?.message ?? 'no exit status'}\`);
  let verdict = {};
  try { verdict = JSON.parse(String(run.stdout || '{}').trim().split('\\n').pop() || '{}'); } catch { /* handled by status below */ }
  if (verdict.decision === 'deny' || run.status !== 0) {
    throw new Error(verdict.reason || \`aw-vm-guard denied the call (exit \${run.status})\`);
  }
}

let define = (d) => d;
try {
  const mod = await import('@opencode/plugin/promise/plugin');
  if (typeof mod?.define === 'function') define = mod.define;
} catch { /* the plain object form is accepted */ }

export default define({
  id: 'aw-vm-guard',
  async setup(ctx) {
    if (typeof ctx?.tool?.hook === 'function') {
      ctx.tool.hook('execute.before', async (toolCtx) => {
        guard({ tool: toolCtx?.tool, args: toolCtx?.input, cwd: toolCtx?.location?.directory ?? toolCtx?.cwd });
      });
    }
    if (typeof ctx?.shell?.hook === 'function') {
      ctx.shell.hook('create.before', async (shellCtx) => {
        guard({ tool: 'Bash', args: { command: shellCtx?.command }, cwd: shellCtx?.cwd });
      });
    }
  },
});
`;
}

const OPENCODE_PACKAGE_JSON = `${JSON.stringify({ name: 'aw-vm-guard-opencode-plugin', private: true, type: 'module', exports: { '.': './index.mjs', './server': './index.mjs' } }, null, 2)}\n`;

// ---- file helpers ----

function readJsonObject(path) {
  if (!existsSync(path)) return null;
  let value;
  try {
    value = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`${path} is not valid JSON (${error.message})`);
  }
  if (!isPlainObject(value)) throw new Error(`${path} is not a JSON object`);
  return value;
}

// Temp file in the same directory + rename: readers see the old or the new file, never a mix.
function writeAtomic(path, text) {
  const target = existsSync(path) ? realpathSync(path) : path;
  mkdirSync(dirname(target), { recursive: true });
  const tmp = `${target}.aw-tmp-${process.pid}`;
  try {
    writeFileSync(tmp, text);
    renameSync(tmp, target);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}
const writeJson = (path, obj) => writeAtomic(path, `${JSON.stringify(obj, null, 2)}\n`);

function absFrom(value, fallback) {
  return value ? resolve(value) : fallback;
}

// Same overrides as install-aw-unix.sh: CODEX_HOME, GEMINI_CONFIG_DIR, OpenCode config dir / XDG.
function appPaths(home, env = process.env) {
  const codexDir = absFrom(env.CODEX_HOME, join(home, '.codex'));
  const geminiConfig = absFrom(env.GEMINI_CONFIG_DIR, join(home, '.gemini', 'config'));
  const customOpencode = ['AW_OPENCODE_CONFIG_DIR', 'OPENCODE_CONFIG_DIR'].some((k) => env[k]);
  const opencodeDir = !customOpencode && env.XDG_CONFIG_HOME && env.HOME && resolve(env.HOME) === home
    ? join(resolve(env.XDG_CONFIG_HOME), 'opencode')
    : opencodeUserConfigDir(env, home);
  return {
    claude: { dir: join(home, '.claude'), file: join(home, '.claude', 'settings.json') },
    codex: { dir: codexDir, file: join(codexDir, 'hooks.json') },
    antigravity: { dir: env.GEMINI_CONFIG_DIR ? geminiConfig : join(home, '.gemini'), file: join(geminiConfig, 'hooks.json') },
    cursor: { dir: join(home, '.cursor'), file: join(home, '.cursor', 'hooks.json') },
    copilot: { dir: join(home, '.copilot'), file: join(home, '.copilot', 'hooks', 'aw-hooks.json') },
    opencode: { dir: opencodeDir, file: join(opencodeDir, 'plugins', OPENCODE_VM_PLUGIN_DIR, 'index.mjs') },
  };
}

const defaultBackupRoot = (home) => join(home, '.cache', 'aw-vm-guard-backups');
const stamp = (now) => new Date(now).toISOString().replace(/[:.]/g, '-');

function createBackupDir(backupRoot, now) {
  mkdirSync(backupRoot, { recursive: true });
  for (let i = 0; ; i += 1) {
    const dir = join(backupRoot, i === 0 ? stamp(now) : `${stamp(now)}-${i}`);
    try {
      mkdirSync(dir);
      return dir;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
}

function backupLegacyFiles({ home, now, backupRoot, removed }) {
  const dir = createBackupDir(backupRoot, now);
  const files = [];
  for (const [rel, name] of BACKUP_FILES) {
    const source = join(home, rel);
    if (!existsSync(source)) continue;
    copyFileSync(source, join(dir, name));
    files.push({ source, backup: join(dir, name) });
  }
  const manifest = {
    version: 1,
    createdAt: new Date(now).toISOString(),
    home,
    files,
    removed,
    note: 'Legacy tor-vm guard registrations replaced by aw-vm-guard. The .sh scripts were left in place.',
  };
  writeJson(join(dir, 'manifest.json'), manifest);
  return dir;
}

function pendingManifests(backupRoot) {
  if (!existsSync(backupRoot)) return [];
  return readdirSync(backupRoot).sort().flatMap((name) => {
    const path = join(backupRoot, name, 'manifest.json');
    if (!existsSync(path)) return [];
    try {
      const manifest = JSON.parse(readFileSync(path, 'utf8'));
      return isPlainObject(manifest) && !manifest.restoredAt ? [{ path, manifest }] : [];
    } catch {
      return [];
    }
  });
}

// ---- Claude tracking in aw-added-settings.json ----

function trackClaude(settingsPath, specs, add) {
  const file = addedSettingsPath(settingsPath);
  const before = existsSync(file) ? parseAddedSettingsDoc(readFileSync(file, 'utf8'), file) : null;
  let doc = before ?? {};
  for (const { event, notice, hook } of specs) {
    const key = notice ? 'aw-vm-guard-notice' : 'aw-vm-guard';
    doc = add ? recordAddedHook(doc, key, { event, marker: VM_GUARD_MARKER, command: hook.command }) : removeAddedHook(doc, key);
  }
  if (before === null && !add) return;
  if (!sameJson(before, doc)) writeJson(file, doc);
}

// ---- orchestrators ----

function resolveOptions(options) {
  const home = resolve(options.home ?? homedir());
  const platform = options.platform ?? process.platform;
  return {
    home,
    platform,
    hookPath: options.hookPath ?? VM_GUARD_HOOK_PATH,
    now: options.now ?? new Date(),
    backupRoot: options.backupRoot ?? defaultBackupRoot(home),
    apps: options.apps ?? VM_GUARD_APPS,
    runtime: options.runtime ?? stableNodePath({ platform }),
    env: options.env ?? process.env,
    // Test seam: whether this machine has a tor-vm (default: detect from the real filesystem).
    hasVm: options.hasVm,
    restoreLegacy: options.restoreLegacy ?? true,
  };
}

function planInstall(app, file, current, o) {
  const opts = { hookPath: o.hookPath, platform: o.platform, runtime: o.runtime };
  const base = current ?? {};
  switch (app) {
    case 'claude':
    case 'codex': return mergeVmGuardGroups(app, base, opts);
    case 'antigravity': return { settings: mergeVmGuardAntigravity(base, opts), removed: [] };
    case 'cursor': return { settings: mergeVmGuardCursor(base, opts), removed: [] };
    default: return { settings: mergeVmGuardCopilot(base, opts), removed: [] };
  }
}

function installOpenCode(file, o) {
  const dir = dirname(file);
  const index = renderOpenCodePlugin({ hookPath: o.hookPath, runtime: o.runtime });
  const same = existsSync(file) && readFileSync(file, 'utf8') === index && existsSync(join(dir, 'package.json'));
  if (same) return 'unchanged';
  mkdirSync(dir, { recursive: true });
  writeAtomic(join(dir, 'package.json'), OPENCODE_PACKAGE_JSON);
  writeAtomic(file, index);
  return 'installed';
}

export function installVmGuard(options = {}) {
  const o = resolveOptions(options);
  // The guard belongs to the machine that runs the VM. Elsewhere its hook would only ever block
  // (the script path is baked per machine), so register nothing and remove what an earlier
  // install left. Legacy per-app guards are not ours to restore or touch here.
  const hasVm = o.hasVm ?? machineHasTorVm({ home: o.home, env: o.env });
  if (!hasVm) {
    const { apps } = uninstallVmGuard({ ...options, restoreLegacy: false, hasVm: true });
    return {
      apps,
      backupDir: null,
      warnings: [],
      notice: 'no tor-vm on this machine; aw-vm-guard is not installed (AW_VM_GUARD=on forces it)',
    };
  }
  const paths = appPaths(o.home, o.env);
  const summary = {};
  const plans = [];
  for (const app of o.apps) {
    const { dir, file } = paths[app];
    if (!existsSync(dir)) {
      summary[app] = { app, status: 'skipped', path: file, reason: 'config dir not found' };
      continue;
    }
    if (app === 'opencode') {
      try {
        summary[app] = { app, status: installOpenCode(file, o), path: file };
      } catch (error) {
        summary[app] = { app, status: 'error', path: file, reason: error.message };
      }
      continue;
    }
    try {
      const current = readJsonObject(file);
      const { settings, removed } = planInstall(app, file, current, o);
      plans.push({ app, file, current, settings, removed });
    } catch (error) {
      summary[app] = { app, status: 'error', path: file, reason: error.message };
    }
  }

  // Back up everything legacy before the first write, then write each file once.
  const removed = {};
  for (const plan of plans) if (plan.removed.length > 0) removed[plan.app] = plan.removed;
  let backupDir = null;
  if (Object.keys(removed).length > 0) {
    try {
      backupDir = backupLegacyFiles({ home: o.home, now: o.now, backupRoot: o.backupRoot, removed });
    } catch (error) {
      // No backup, no legacy removal: leave the legacy files exactly as they are.
      for (const plan of plans.filter((p) => p.removed.length > 0)) {
        summary[plan.app] = { app: plan.app, status: 'error', path: plan.file, reason: `backup failed: ${error.message}` };
      }
      plans.splice(0, plans.length, ...plans.filter((p) => p.removed.length === 0));
    }
  }
  for (const plan of plans) {
    try {
      const changed = plan.current === null || !sameJson(plan.current, plan.settings);
      if (changed) writeJson(plan.file, plan.settings);
      if (plan.app === 'claude') trackClaude(plan.file, groupSpecs('claude', o.hookPath, o), true);
      summary[plan.app] = {
        app: plan.app, status: changed ? 'installed' : 'unchanged', path: plan.file,
        ...(plan.removed.length > 0 ? { legacyRemoved: plan.removed.length } : {}),
      };
    } catch (error) {
      summary[plan.app] = { app: plan.app, status: 'error', path: plan.file, reason: error.message };
    }
  }
  const warnings = [];
  if (!Object.values(summary).some((a) => a.status === 'installed' || a.status === 'unchanged')) {
    warnings.push('no supported app config directory found or writable; aw-vm-guard was not installed anywhere');
  }
  return { apps: summary, backupDir, warnings };
}

export function uninstallVmGuard(options = {}) {
  const o = resolveOptions(options);
  const paths = appPaths(o.home, o.env);
  const manifests = o.restoreLegacy ? pendingManifests(o.backupRoot) : [];
  const summary = {};
  const warnings = [];
  for (const app of o.apps) {
    const { file } = paths[app];
    try {
      if (app === 'opencode') {
        const dir = dirname(file);
        const had = existsSync(dir);
        rmSync(dir, { recursive: true, force: true });
        summary[app] = { app, status: had ? 'removed' : 'unchanged', path: file };
        continue;
      }
      const current = readJsonObject(file);
      if (current === null) {
        summary[app] = { app, status: 'unchanged', path: file };
        continue;
      }
      let next;
      let restored = 0;
      if (app === 'claude' || app === 'codex') {
        const stripped = removeVmGuardGroups(current);
        const legacy = manifests.flatMap(({ manifest }) => manifest.removed?.[app] ?? []);
        next = restoreLegacyGroups(stripped.settings, legacy);
        restored = legacy.length;
        if (o.restoreLegacy && stripped.removed.length > 0 && restored === 0 && !hasLegacyGroups(next)) {
          warnings.push(`${app}: no legacy tor-vm guard backup found; ${app} has no tor-vm guard after uninstall`);
        }
        if (app === 'claude') trackClaude(file, groupSpecs('claude', o.hookPath, o), false);
      } else if (app === 'antigravity') {
        next = removeVmGuardAntigravity(current);
      } else {
        next = removeFlat(current);
      }
      const changed = !sameJson(current, next);
      if (changed) writeJson(file, next);
      summary[app] = { app, status: changed ? 'removed' : 'unchanged', path: file, ...(restored > 0 ? { legacyRestored: restored } : {}) };
    } catch (error) {
      summary[app] = { app, status: 'error', path: file, reason: error.message };
    }
  }
  // Mark manifests restored only when the legacy entries went back in.
  for (const { path, manifest } of manifests) {
    const apps = Object.keys(manifest.removed ?? {});
    if (apps.length > 0 && apps.every((a) => summary[a]?.status !== 'error' && o.apps.includes(a))) {
      writeJson(path, { ...manifest, restoredAt: new Date(o.now).toISOString() });
    }
  }
  return { apps: summary, warnings };
}

function hasLegacyGroups(settings) {
  return Object.values(settings.hooks ?? {}).some((groups) => Array.isArray(groups) && groups.some((g) => Array.isArray(g?.hooks) && g.hooks.some(isLegacyHook)));
}

export function vmGuardStatus(options = {}) {
  const o = resolveOptions(options);
  const paths = appPaths(o.home, o.env);
  const out = {};
  for (const app of o.apps) {
    const { dir, file } = paths[app];
    if (!existsSync(dir)) {
      out[app] = { app, installed: false, path: file, detail: 'config dir not found' };
      continue;
    }
    try {
      if (app === 'opencode') {
        out[app] = { app, installed: existsSync(file) && readFileSync(file, 'utf8').includes(VM_GUARD_MARKER), path: file };
        continue;
      }
      const doc = readJsonObject(file) ?? {};
      const installed = app === 'claude' || app === 'codex' ? vmGuardInstalled(doc)
        : app === 'antigravity' ? vmGuardAntigravityInstalled(doc) : flatInstalled(doc);
      out[app] = { app, installed, path: file, ...((app === 'claude' || app === 'codex') && hasLegacyGroups(doc) ? { legacyPresent: true } : {}) };
    } catch (error) {
      out[app] = { app, installed: false, path: file, detail: error.message };
    }
  }
  return out;
}

// ---- CLI ----

function runCli(argv) {
  const [command, ...rest] = argv;
  let home;
  let json = false;
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i] === '--json') json = true;
    else if (rest[i] === '--home') home = rest[++i];
    else throw new Error(`unknown argument: ${rest[i]}`);
  }
  if (rest.includes('--home') && !home) throw new Error('--home needs a directory');
  const fns = { install: installVmGuard, uninstall: uninstallVmGuard, status: vmGuardStatus };
  if (!fns[command]) throw new Error('usage: vm-guard-install.mjs install|uninstall|status [--home DIR] [--json]');
  const result = fns[command]({ home });
  const apps = result.apps ?? result;
  if (json) console.log(JSON.stringify(result, null, 2));
  else {
    for (const a of Object.values(apps)) {
      console.log(`aw-vm-guard ${a.app}: ${a.status ?? (a.installed ? 'installed' : 'not installed')}${a.reason || a.detail ? ` (${a.reason ?? a.detail})` : ''}`);
    }
    if (result.notice) console.log(`aw-vm-guard: ${result.notice}`);
    if (result.backupDir) console.log(`legacy backup: ${result.backupDir}`);
    for (const w of result.warnings ?? []) console.log(`warning: ${w}`);
  }
  return Object.values(apps).some((a) => a.status === 'error') ? 1 : 0;
}

if (process.argv[1] && basename(process.argv[1]) === 'vm-guard-install.mjs' && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = runCli(process.argv.slice(2));
  } catch (error) {
    console.error(`aw-vm-guard install: ${error.message}`);
    process.exitCode = 1;
  }
}
