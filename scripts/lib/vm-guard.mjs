// Canonical cross-app tor-vm guard. Replaces claude-vm-block.sh and codex-vm-block.sh.
// A tripwire, not a wall: text and path inspection cannot see variables, globs or script files.
// The guard denies a strict superset of the legacy scripts and fails closed on internal errors.
// Protected paths are denied on the normalised string BEFORE any filesystem call, so the
// protected folders are never stat'ed when the string already names them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CMD_PREFIXES = new Set(['{', 'builtin', 'command']);

export const VM_GUARD_NOTICE =
  "tor-vm is off limits. Never access, start, stop, pause, control, screenshot, watch, read or analyse the user's tor-vm VM unless the user explicitly allows it in the current session. That covers UTM and utmctl, any .utm bundle, UTM's container, vpn-guard.sh start-vm, computer-use access to UTM, the folders shared with the VM (~/Desktop/workspace/tor_vm/shared, ~/Desktop/workspace/tor_vm/vm-docs, /Users/Shared/torvm-handoff) and the vault user's home. If aw-vm-guard blocks a call, stop and tell the user; never work around it. Editing the tor_vm project's own docs and scripts outside those folders is allowed.";

export const FAIL_CLOSED_REASON = 'aw-vm-guard: could not inspect the call';

// Matched against lowercased text with "/" separators (see normalizeSep).
const ZONE_RE =
  /tor[_-]vm\/shared(\/|$|[^a-z_-])|tor[_-]vm\/vm-docs|torvm-handoff|com\.utmapp|\.utm(\/|$|["' ])|\/users\/vault/;
const LIFECYCLE_RE = /utmctl|(^|[^a-z_])utm([^a-z_.]|$)|utm\.app|start-vm|vm-ssh/;
const COMPUTER_USE_RE = /(^|[^a-z])utm([^a-z]|$)|com\.utmapp|tor[_-]vm/;
const TARGET_APP_RE = /utm|chatgpt|codex|antigravity/;
const SUSPICIOUS_RE = /tor[_-]?vm|utm|vault|handoff/i;

const PATH_REASON = 'the path is a VM file or shared folder';
const CMD_PATH_REASON = 'the command names a VM file or shared folder';
const LIFECYCLE_REASON = 'the command controls UTM or the VM';

const SHELL_TOOLS = new Set([
  'bash', 'shell', 'run_command', 'run_shell_command', 'exec_command', 'local_shell', 'terminal',
]);
const FILE_TOOLS = new Set([
  'read', 'edit', 'write', 'multiedit', 'notebookedit', 'grep', 'glob', 'read_file', 'view_file',
  'edit_file', 'write_file', 'write_to_file', 'replace_file_content', 'multi_replace_file_content',
  'strreplace', 'delete', 'applypatch', 'apply_patch', 'grep_search', 'find_by_name', 'list_dir',
]);
// Search/list tools whose root must not be the tor_vm project. find_by_name and list_dir read
// the whole tree or folder, so they use the same check as Grep.
const SEARCH_KINDS = { grep: 'grep', grep_search: 'grep', glob: 'glob', find_by_name: 'find', list_dir: 'list' };
const PATH_KEYS = new Set([
  'file_path', 'filepath', 'path', 'paths', 'notebook_path', 'directorypath', 'includes', 'target_file', 'targetfile',
  'absolutepath', 'glob', 'root', 'roots', 'directory', 'dir', 'searchpath', 'searchdirectory',
  'targetdirectory', 'cwd', 'workdir', 'include', 'files', 'filename', 'file', 'uri', 'old_path',
  'new_path', 'source', 'destination',
]);
const COMMAND_KEYS = new Set(['command', 'cmd', 'commandline', 'script']);
const CWD_KEYS = new Set(['cwd', 'workdir', 'working_directory', 'workingdirectory']);

const block = (why) =>
  `Blocked by aw-vm-guard: ${why}. The user has not allowed agents to access the tor-vm VM, UTM or the VM's shared folders. Do not retry or work around this; tell the user.`;
const DENY = (why) => ({ deny: true, reason: block(why) });
const ALLOW = () => ({ deny: false, reason: null });
const failClosed = () => ({ deny: true, reason: FAIL_CLOSED_REASON });

// "\\?\C:\a\b" and "C:\a\b" -> "C:/a/b"; repeated slashes collapse.
function normalizeSep(value) {
  return String(value)
    .replace(/\0/g, '')
    .replace(/^\\\\[?.]\\/, '')
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/');
}

function absolutize(raw, { cwd, home, platform }) {
  let s = normalizeSep(raw.trim().replace(/^file:\/\//i, ''));
  const h = normalizeSep(home || os.homedir());
  s = s.replace(/^~(?=\/|$)/, h).replace(/^\$\{?HOME\}?(?=\/|$)/, h);
  // ~name is a sibling of the home directory (~vault -> /Users/vault).
  const user = /^~([^/~]+)(?=\/|$)/.exec(s);
  if (user) {
    const parent = h.replace(/\/[^/]*\/?$/, '') || '';
    s = `${parent}/${user[1]}${s.slice(user[0].length)}`;
  }
  const pm = platform === 'win32' ? path.win32 : path.posix;
  const base = cwd || process.cwd();
  return normalizeSep(pm.resolve(platform === 'win32' ? base : normalizeSep(base), s));
}

// Resolve symlinks of the deepest existing ancestor; the missing leaf is re-appended.
function realpathCandidate(abs) {
  let current = abs;
  const leaf = [];
  for (let i = 0; i < 64; i += 1) {
    try {
      const real = fs.realpathSync(current);
      return normalizeSep(leaf.length ? path.join(real, ...leaf) : real);
    } catch (error) {
      if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
        const parent = path.dirname(current);
        if (parent === current) return null;
        leaf.unshift(path.basename(current));
        current = parent;
        continue;
      }
      // EACCES and friends: only a suspicious-looking string is worth a fail-closed deny.
      if (SUSPICIOUS_RE.test(abs)) throw error;
      return null;
    }
  }
  return null;
}

export function protectedPathReason(target, { cwd, home, platform = process.platform } = {}) {
  if (typeof target !== 'string' || !target.trim()) return null;
  const opts = { cwd, home, platform };
  if (ZONE_RE.test(normalizeSep(target).toLowerCase())) return PATH_REASON;
  const abs = absolutize(target, opts);
  if (ZONE_RE.test(abs.toLowerCase())) return PATH_REASON;
  if (platform !== process.platform || target.length > 1024) return null;
  try {
    const real = realpathCandidate(abs);
    if (real && ZONE_RE.test(real.toLowerCase())) return PATH_REASON;
  } catch {
    return PATH_REASON; // suspicious string and the filesystem would not answer
  }
  return null;
}

// True when the path is the tor_vm project directory itself: a recursive read of it reaches the
// protected folders inside. Known gap: a parent of the project (the workspace folder) is allowed.
const PROJECT_ROOT_RE = /tor[_-]vm\/?$/;
function isProjectRoot(target, o) {
  if (typeof target !== 'string' || !target) return false;
  const abs = absolutize(target, o);
  if (PROJECT_ROOT_RE.test(abs.toLowerCase())) return true;
  if (o.platform !== process.platform) return false;
  try {
    const real = realpathCandidate(abs);
    return Boolean(real && PROJECT_ROOT_RE.test(real.toLowerCase()));
  } catch {
    return false;
  }
}

// Legacy-compatible scan of arbitrary text (used by the Codex whole-stdin scan).
export function legacyTokenReason(text) {
  const lower = String(text).toLowerCase();
  for (const t of [lower, normalizeSep(lower)]) {
    if (ZONE_RE.test(t)) return CMD_PATH_REASON;
    if (LIFECYCLE_RE.test(t)) return LIFECYCLE_REASON;
  }
  return null;
}

// ---- shell lexing ---------------------------------------------------------

// Quote-aware split into statements of words. Operators ; & | ( ) ` newline end a statement.
function lexShell(cmd) {
  const statements = [];
  let words = [];
  let cur = '';
  let has = false;
  let quote = null;
  const endWord = () => { if (has) words.push(cur); cur = ''; has = false; };
  const endStatement = () => { endWord(); if (words.length) statements.push(words); words = []; };
  for (let i = 0; i < cmd.length; i += 1) {
    const c = cmd[i];
    if (quote === "'") { if (c === "'") quote = null; else cur += c; continue; }
    if (quote === '"') {
      if (c === '"') quote = null;
      else if (c === '\\' && /["\\$`]/.test(cmd[i + 1] || '')) { cur += cmd[i + 1]; i += 1; }
      else cur += c;
      continue;
    }
    if (c === "'" || c === '"') { quote = c; has = true; continue; }
    if (c === '\\') { if (i + 1 < cmd.length) { cur += cmd[i + 1]; has = true; i += 1; } continue; }
    if (';&|()`\n'.includes(c)) { endStatement(); continue; }
    if (c === '<' || c === '>' || c === ' ' || c === '\t' || c === '\r') { endWord(); continue; }
    cur += c;
    has = true;
  }
  endStatement();
  return statements;
}

// Inner text of $(...) and `...`, found regardless of quoting (they run inside double quotes).
function extractSubstitutions(cmd) {
  const subs = [];
  for (let i = 0; i < cmd.length; i += 1) {
    if (cmd[i] === '$' && cmd[i + 1] === '(') {
      let depth = 1;
      let j = i + 2;
      for (; j < cmd.length && depth > 0; j += 1) {
        if (cmd[j] === '(') depth += 1;
        else if (cmd[j] === ')') depth -= 1;
      }
      subs.push(cmd.slice(i + 2, depth === 0 ? j - 1 : j));
    } else if (cmd[i] === '`') {
      const end = cmd.indexOf('`', i + 1);
      subs.push(cmd.slice(i + 1, end === -1 ? cmd.length : end));
      if (end === -1) break;
      i = end;
    }
  }
  return subs;
}

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
const KILLERS = new Set(['pkill', 'killall', 'kill']);

// Returns the payload strings an interpreter word at words[i] would execute.
function interpreterPayloads(words, i) {
  const base = path.posix.basename(normalizeSep(words[i]).toLowerCase()).replace(/\.exe$/, '');
  const rest = words.slice(i + 1);
  const after = (flagTest) => {
    const out = [];
    rest.forEach((w, k) => { if (flagTest(w) && rest[k + 1] !== undefined) out.push(rest[k + 1]); });
    return out;
  };
  if (base === 'eval') return rest.length ? [rest.join(' ')] : [];
  if (SHELLS.has(base)) return after((w) => /^-[a-z]*c$/.test(w));
  if (/^python[\d.]*$/.test(base)) return after((w) => w === '-c');
  if (['node', 'nodejs', 'bun', 'deno'].includes(base)) return after((w) => ['-e', '--eval', '-p', '--print'].includes(w));
  if (base === 'ruby') return after((w) => w === '-e');
  if (base === 'perl') return after((w) => w === '-e' || w === '-E');
  if (base === 'osascript') return after((w) => w === '-e');
  if (base === 'cmd') return after((w) => /^\/[ck]$/i.test(w));
  if (base === 'pwsh' || base === 'powershell') {
    const out = after((w) => /^-(c|command)$/i.test(w));
    for (const enc of after((w) => /^-(ec|encodedcommand)$/i.test(w))) {
      out.push(Buffer.from(enc, 'base64').toString('utf16le'));
    }
    return out;
  }
  return [];
}

function wordCandidates(word) {
  const w = word.replace(/^[<>]+/, '');
  if (!w) return [];
  if (w.startsWith('-') && !w.includes('=')) return [];
  const out = [w];
  const eq = w.indexOf('=');
  if (eq !== -1 && eq < w.length - 1) out.push(w.slice(eq + 1));
  return out;
}

const PATCH_HEADER_RES = [
  /^\*\*\*\s*(?:Add|Update|Delete)\s+File:\s*(.+?)\s*$/gim,
  /^\*\*\*\s*Move to:\s*(.+?)\s*$/gim,
  /^(?:\+\+\+|---)\s+(?:[ab]\/)?(\S+)/gm,
];
function patchHeaderPaths(text) {
  const out = [];
  for (const re of PATCH_HEADER_RES) for (const m of String(text).matchAll(re)) out.push(m[1]);
  return out;
}

const RECURSIVE_REASON = 'a recursive search or listing of the tor_vm project would read its protected folders';
const ALWAYS_RECURSIVE = new Set(['rg', 'ag', 'ack', 'find', 'tree', 'du']);
// Pattern-first tools: the first non-flag word is the pattern, not a root.
const PATTERN_FIRST = new Set(['rg', 'ag', 'ack', 'grep', 'egrep', 'fgrep']);

// Flags that consume the next word. -E takes a value in rg/ag/ack (encoding) but not in grep.
const VALUE_FLAGS = new Set(['-A', '-B', '-C', '-m', '-g', '-t', '-T', '--glob', '--type', '--max-count', '--context', '--after-context', '--before-context']);
const PATTERN_FLAGS = new Set(['-e', '--regexp']);
const PATTERN_FILE_FLAGS = new Set(['-f', '--file']);

// Splits grep/rg-style args into roots and the indexes of words that are patterns, not paths.
function parseSearchArgs(name, args) {
  const positional = [];
  const patternIdx = new Set();
  let patternGiven = args.includes('--files');
  let only = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (!only && a === '--') { only = true; continue; }
    if (!only && a.startsWith('-') && a.length > 1) {
      if (PATTERN_FLAGS.has(a)) { patternGiven = true; patternIdx.add(i + 1); i += 1; }
      else if (PATTERN_FILE_FLAGS.has(a)) { patternGiven = true; i += 1; }
      else if (/^--(regexp|file)=/.test(a)) patternGiven = true;
      else if (VALUE_FLAGS.has(a) || (a === '-E' && name !== 'grep' && name !== 'egrep' && name !== 'fgrep')) i += 1;
      continue;
    }
    positional.push(i);
  }
  if (!patternGiven && positional.length) patternIdx.add(positional[0]);
  const roots = positional.filter((i) => !patternIdx.has(i)).map((i) => args[i]);
  return { roots, patternIdx };
}

function recursiveRootsHitProject(name, args, ctx) {
  let recursive = ALWAYS_RECURSIVE.has(name);
  if (['grep', 'egrep', 'fgrep'].includes(name)) {
    recursive = args.some((a) => /^(--recursive|--dereference-recursive|-[a-zA-Z]*[rR][a-zA-Z]*)$/.test(a));
  }
  if (name === 'ls') recursive = args.some((a) => a === '--recursive' || /^-[a-zA-Z]*R[a-zA-Z]*$/.test(a));
  if (!recursive) return false;
  const roots = PATTERN_FIRST.has(name)
    ? parseSearchArgs(name, args).roots
    : args.filter((a) => !a.startsWith('-'));
  const implicitCwd = roots.length === 0 || (name === 'find' && args[0]?.startsWith('-'));
  if (implicitCwd && isProjectRoot(ctx.cwd, ctx)) return true;
  return roots.some((r) => isProjectRoot(r, ctx));
}

// Indexes of words that are text, not paths (echo/printf arguments, grep/rg patterns). Explicit
// zone strings in them are still caught by the raw scan; only bare relative words are spared.
function nonPathWords(name, words, head) {
  const skip = new Set();
  if (head === -1) return skip;
  if (name === 'echo' || name === 'printf') {
    for (let i = head + 1; i < words.length; i += 1) skip.add(i);
  } else if (PATTERN_FIRST.has(name)) {
    const { patternIdx } = parseSearchArgs(name, words.slice(head + 1));
    for (const i of patternIdx) skip.add(head + 1 + i);
  }
  return skip;
}

function inspectCommand(cmd, o) {
  const lower = cmd.toLowerCase();
  const raw = legacyTokenReason(lower);
  if (raw) return raw;
  if (lower.includes('osascript') && TARGET_APP_RE.test(lower)) return 'the command scripts UTM, ChatGPT, Codex or Antigravity';

  for (const header of patchHeaderPaths(cmd)) {
    if (protectedPathReason(header, o)) return CMD_PATH_REASON;
  }
  for (const sub of extractSubstitutions(cmd)) {
    const why = inspectCommand(sub, o);
    if (why) return why;
  }

  // kill $(pgrep -f codex): the target hides inside a substitution, so judge the whole line.
  if (/(^|[^a-z_])(pkill|killall|kill)([^a-z_]|$)/.test(lower) && /\$\(|`/.test(cmd) && TARGET_APP_RE.test(lower)) {
    return 'the command would kill UTM, ChatGPT, Codex or Antigravity';
  }

  let cwd = o.cwd;
  for (const words of lexShell(cmd)) {
    const ctx = { cwd, home: o.home, platform: o.platform };

    for (let i = 0; i < words.length; i += 1) {
      const base = path.posix.basename(normalizeSep(words[i]).toLowerCase());
      if (KILLERS.has(base) && TARGET_APP_RE.test(words.slice(i + 1).join(' ').toLowerCase())) {
        return 'the command would kill UTM, ChatGPT, Codex or Antigravity';
      }
      for (const payload of interpreterPayloads(words, i)) {
        if (o.depth >= 3) return 'the command nests interpreters too deeply to inspect';
        const why = inspectCommand(payload, { ...o, cwd, depth: o.depth + 1 });
        if (why) return why;
      }
    }

    // Skip env assignments and the prefixes `{`, `builtin` and `command`, so `{ cd x; ...` and
    // `builtin cd x` still update the tracked directory.
    const head = words.findIndex((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) && !CMD_PREFIXES.has(w));
    const name = head === -1 ? '' : path.posix.basename(words[head]);
    const notPaths = nonPathWords(name, words, head);
    // `git -C dir`, `make -C dir`, `env -C dir`: relative paths after it resolve against dir too.
    const dashC = head === -1 ? -1 : words.indexOf('-C', head + 1);
    const contexts = dashC !== -1 && words[dashC + 1] ? [ctx, { ...ctx, cwd: absolutize(words[dashC + 1], ctx) }] : [ctx];
    for (let i = 0; i < words.length; i += 1) {
      if (notPaths.has(i)) continue;
      for (const cand of wordCandidates(words[i])) {
        for (const c of contexts) if (protectedPathReason(cand, c)) return CMD_PATH_REASON;
      }
    }

    if (head !== -1 && recursiveRootsHitProject(name, words.slice(head + 1), ctx)) return RECURSIVE_REASON;
    if (name === 'cd' || name === 'pushd') {
      const target = words.slice(head + 1).find((w) => !w.startsWith('-') || w === '-');
      if (!target) cwd = o.home;
      else if (target !== '-') cwd = absolutize(target, ctx);
    }
  }
  return null;
}

function commandOptions(opts = {}) {
  return {
    cwd: opts.cwd || process.cwd(),
    home: opts.home || os.homedir(),
    platform: opts.platform || process.platform,
    depth: opts.depth || 0,
  };
}

export function checkCommand(command, opts = {}) {
  try {
    const why = inspectCommand(String(command ?? ''), commandOptions(opts));
    return why ? DENY(why) : ALLOW();
  } catch {
    return failClosed();
  }
}

// ---- tool calls -----------------------------------------------------------

function shellQuote(parts) {
  return parts.map((p) => `'${String(p).replace(/'/g, `'\\''`)}'`).join(' ');
}

function walk(value, visit, depth = 0) {
  if (depth > 6 || value === null || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    visit(key, child);
    walk(child, visit, depth + 1);
  }
}

function strings(value) {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  return [];
}

function parseInput(toolInput) {
  if (typeof toolInput !== 'string') return toolInput ?? {};
  const t = toolInput.trim();
  if (t.startsWith('{')) {
    try { return JSON.parse(t); } catch { /* plain text input */ }
  }
  return toolInput;
}

function inspectShellTool(input, o) {
  const commands = [];
  let cwd = o.cwd;
  if (typeof input === 'string') commands.push(input);
  else if (Array.isArray(input)) commands.push(shellQuote(input));
  else {
    walk({ _: input }, (key, value) => {
      const k = key.toLowerCase();
      if (COMMAND_KEYS.has(k)) {
        if (typeof value === 'string') commands.push(value);
        else if (Array.isArray(value)) commands.push(shellQuote(value));
      }
    });
    for (const k of Object.keys(input)) {
      if (CWD_KEYS.has(k.toLowerCase()) && typeof input[k] === 'string' && input[k]) {
        if (protectedPathReason(input[k], o)) return PATH_REASON;
        cwd = absolutize(input[k], o);
      }
    }
  }
  if (protectedPathReason(o.cwd, o)) return PATH_REASON;
  for (const c of commands) {
    const res = checkCommand(c, { ...o, cwd });
    if (res.deny) return res;
  }
  return null;
}

// Grep always recurses; Glob recurses only with "**". The root is the search path (or cwd), or the
// literal prefix of an absolute pattern.
function searchRootsHitProject(input, kind, o) {
  if (!input || typeof input !== 'object') return false;
  const low = Object.fromEntries(Object.entries(input).map(([k, v]) => [k.toLowerCase(), v]));
  const rootKey = ['path', 'searchpath', 'searchdirectory', 'directorypath'].find((k) => typeof low[k] === 'string' && low[k]);
  const searchPath = rootKey ? low[rootKey] : o.cwd;
  if (kind !== 'glob') return isProjectRoot(searchPath, o);
  const pattern = typeof low.pattern === 'string' ? low.pattern : '';
  if (!pattern.includes('**')) return false;
  const full = /^(~|\/|[a-z]:[\\/])/i.test(pattern) ? pattern : `${searchPath}/${pattern}`;
  const prefix = normalizeSep(full).split(/[*?[{]/)[0].replace(/\/[^/]*$/, '');
  return isProjectRoot(prefix, o);
}

function inspectFileTool(input, o, searchTool = null, globStyle = false) {
  const targets = [];
  const patchTexts = [];
  if (typeof input === 'string') patchTexts.push(input);
  walk({ _: input }, (key, value) => {
    const k = key.toLowerCase();
    if (PATH_KEYS.has(k)) targets.push(...strings(value));
    for (const s of strings(value)) if (s.includes('***') || s.includes('+++ ')) patchTexts.push(s);
  });
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const lowered = Object.fromEntries(Object.entries(input).map(([k, v]) => [k.toLowerCase(), v]));
    // Glob/Grep: a relative pattern is rooted at the search path.
    // "pattern" is a path only for glob-style tools; for Grep it is a regex.
    if (globStyle && typeof lowered.pattern === 'string') {
      targets.push(lowered.pattern);
      const root = lowered.path ?? lowered.searchdirectory;
      if (typeof root === 'string') targets.push(path.posix.join(root, lowered.pattern));
    }
  }
  for (const t of targets) if (protectedPathReason(t, o)) return PATH_REASON;
  if (searchTool && searchRootsHitProject(input, searchTool, o)) return RECURSIVE_REASON;
  for (const text of patchTexts) {
    for (const p of patchHeaderPaths(text)) if (protectedPathReason(p, o)) return PATH_REASON;
  }
  return null;
}

function inspectToolCall(toolName, rawInput, o) {
  const name = String(toolName ?? '');
  const lname = name.toLowerCase();
  const input = parseInput(rawInput);

  if (/^mcp__computer-use__/i.test(name) || /^mcp__remote-devices__computer/i.test(name)) {
    const serial = JSON.stringify(input ?? {}).toLowerCase();
    return COMPUTER_USE_RE.test(serial) ? 'computer use would reach UTM or the VM' : null;
  }
  if (SHELL_TOOLS.has(lname)) {
    return inspectShellTool(input, o);
  }
  if (FILE_TOOLS.has(lname)) {
    const searchKind = SEARCH_KINDS[lname] ?? null;
    const r = inspectFileTool(input, o, searchKind, searchKind === 'glob' || lname === 'find_by_name');
    if (r) return r;
    // apply_patch is sometimes a shell-style ["apply_patch", "<patch>"] command.
    return input && typeof input === 'object' && 'command' in input ? inspectShellTool(input, o) : null;
  }
  // Unknown tool: shell-like fields are still inspected; anything else gets the legacy text scan.
  const serial = typeof input === 'string' ? input : JSON.stringify(input ?? {});
  const text = normalizeSep(serial.toLowerCase());
  if (ZONE_RE.test(text)) return CMD_PATH_REASON;
  // Any tool: every path-like field is resolved (cwd, "..", symlinks), not just regex-matched.
  const pathHit = inspectFileTool(input, o);
  if (pathHit) return pathHit;
  if (input && typeof input === 'object') {
    const hasCommand = Object.keys(input).some((k) => COMMAND_KEYS.has(k.toLowerCase()));
    if (hasCommand) return inspectShellTool(input, o);
  }
  return null;
}

export function checkToolCall({ toolName, toolInput, cwd, home = os.homedir(), platform = process.platform } = {}) {
  try {
    const o = { cwd: cwd || process.cwd(), home, platform, depth: 0 };
    const why = inspectToolCall(toolName, toolInput, o);
    if (!why) return ALLOW();
    return typeof why === 'object' ? why : DENY(why);
  } catch {
    return failClosed();
  }
}
