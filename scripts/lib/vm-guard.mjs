// Canonical cross-app tor-vm guard. Replaces claude-vm-block.sh and codex-vm-block.sh.
// A tripwire, not a wall: text and path inspection cannot see variables, globs or script files.
// The guard denies a strict superset of the legacy scripts and fails closed on internal errors.
// Protected paths are denied on the normalised string BEFORE any filesystem call, so the
// protected folders are never stat'ed when the string already names them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const VM_GUARD_NOTICE =
  "tor-vm is off limits. Never access, start, stop, pause, control, screenshot, watch, read or analyse the user's tor-vm VM unless the user explicitly allows it in the current session. That covers UTM and utmctl, any .utm bundle, UTM's container, vpn-guard.sh start-vm, computer-use access to UTM, the folders shared with the VM (~/Desktop/workspace/tor_vm/shared, ~/Desktop/workspace/tor_vm/vm-docs, /Users/Shared/torvm-handoff) and the vault user's home. If aw-vm-guard blocks a call, stop and tell the user; never work around it. Editing the tor_vm project's own docs and scripts outside those folders is allowed.";

export const FAIL_CLOSED_REASON = 'aw-vm-guard: could not inspect the call';

// Matched against lowercased text with "/" separators (see normalizeSep).
const ZONE_RE =
  /tor[_-]vm\/shared(\/|$|[^a-z_-])|tor[_-]vm\/vm-docs|torvm-handoff|com\.utmapp|\.utm(\/|$|["' ])|\/users\/vault/;
const COMPUTER_USE_RE = /(^|[^a-z])utm([^a-z]|$)|com\.utmapp|tor[_-]vm/;
const TARGET_APP_RE = /utm|chatgpt|codex|antigravity/;
const SUSPICIOUS_RE = /tor[_-]?vm|utm|vault|handoff/i;

const PATH_REASON = 'the path is a VM file or shared folder';
const CMD_PATH_REASON = 'the command names a VM file or shared folder';

// The one list of shell-like tool names (lowercase). The hook imports it; it keeps no list of its own.
export const SHELL_TOOLS = new Set([
  'bash', 'shell', 'powershell', 'run_command', 'run_shell_command', 'exec_command', 'local_shell',
  'terminal', 'run_in_terminal',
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
export const COMMAND_KEYS = new Set(['command', 'cmd', 'commandline', 'script']);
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

// ---- shell lexing ---------------------------------------------------------
//
// The guard judges what a command does, not what it mentions. A word blocks only when it is an
// executable in command position (utmctl, UTM, vm-ssh, `open -a UTM`, `vpn-guard.sh start-vm`, a
// killer of a protected app) or a path argument that resolves into a protected folder. Text that
// does not run and is not a path is ignored: echo/printf arguments, grep/rg/sed/awk patterns,
// message and note flag values, memory CLI notes, and heredoc bodies. That text is still inspected
// when it can run: $(...) and `...` substitutions, and heredocs, here-strings or echo output fed to a
// shell or interpreter on stdin.

// Removes heredoc bodies from a command. Returns the remaining text and each body, with whether
// its delimiter was quoted (a quoted delimiter means the body is not expanded, so its $(...) never runs).
function splitHeredocs(cmd, platform) {
  const bodies = [];
  let out = '';
  let quote = null;
  let pending = [];
  for (let i = 0; i < cmd.length; i += 1) {
    const c = cmd[i];
    if (quote === "'") { out += c; if (c === "'") quote = null; continue; }
    if (quote === '"') {
      out += c;
      if (c === '\\' && platform !== 'win32') { out += cmd[i + 1] ?? ''; i += 1; }
      else if (c === '"') quote = null;
      continue;
    }
    if (c === "'" || c === '"') { quote = c; out += c; continue; }
    if (c === '\\' && platform !== 'win32') { out += c + (cmd[i + 1] ?? ''); i += 1; continue; }
    if (c === '<' && cmd[i + 1] === '<' && cmd[i + 2] !== '<' && cmd[i - 1] !== '<') {
      const m = /^<<(-?)[ \t]*(?:'([^'\n]*)'|"([^"\n]*)"|\\?([^\s;&|()<>]+))/.exec(cmd.slice(i));
      if (m) {
        const delim = m[2] ?? m[3] ?? m[4];
        pending.push({ delim, strip: m[1] === '-', quoted: m[2] !== undefined || m[3] !== undefined || /^<<-?[ \t]*\\/.test(m[0]) });
        out += m[0];
        i += m[0].length - 1;
        continue;
      }
    }
    if (c === '\n' && pending.length) {
      out += c;
      let pos = i + 1;
      for (const doc of pending) {
        const lines = [];
        let closed = false;
        while (pos < cmd.length) {
          const nl = cmd.indexOf('\n', pos);
          const line = cmd.slice(pos, nl === -1 ? cmd.length : nl);
          pos = nl === -1 ? cmd.length : nl + 1;
          if ((doc.strip ? line.replace(/^\t+/, '') : line) === doc.delim) { closed = true; break; }
          lines.push(line);
        }
        // No closing line means this parse and bash disagree (a `<<` in a comment or $((1<<2)), a
        // mixed-quote delimiter): the "body" may be commands bash runs, so it is live text.
        bodies.push({ body: lines.join('\n'), quoted: doc.quoted, closed });
      }
      pending = [];
      i = pos - 1;
      continue;
    }
    out += c;
  }
  return { text: out, bodies };
}

// Quote-aware split into statements of words. Operators ; & | ( ) ` newline end a statement.
// Each statement is an array of words with two index sets: `redirects` (words after < or >, always
// paths) and `hereStrings` (words after <<<, stdin text).
function lexShell(cmd, platform) {
  const statements = [];
  let words = [];
  const fresh = () => ({ redirects: new Set(), hereStrings: new Set(), heredoc: false, writes: false, piped: false });
  let marks = fresh();
  let cur = '';
  let has = false;
  let quote = null;
  let nextMark = null;
  const escapes = platform !== 'win32';
  const endWord = () => {
    if (has) {
      if (nextMark) marks[nextMark].add(words.length);
      words.push(cur);
      nextMark = null;
    }
    cur = '';
    has = false;
  };
  const endStatement = () => {
    endWord();
    // An empty statement (`a |` then a newline) keeps its marks, so a pending pipe survives.
    if (words.length) {
      statements.push(Object.assign(words, marks));
      words = [];
      marks = fresh();
    }
    nextMark = null;
  };
  for (let i = 0; i < cmd.length; i += 1) {
    const c = cmd[i];
    if (quote === "'") { if (c === "'") quote = null; else cur += c; continue; }
    if (quote === '"') {
      if (c === '"') quote = null;
      else if (escapes && c === '\\' && /["\\$`]/.test(cmd[i + 1] || '')) { cur += cmd[i + 1]; i += 1; }
      else cur += c;
      continue;
    }
    if (c === "'" || c === '"') { quote = c; has = true; continue; }
    if (c === '\\' && escapes) { if (i + 1 < cmd.length) { cur += cmd[i + 1]; has = true; i += 1; } continue; }
    if (';&|()`\n'.includes(c)) {
      const pipe = c === '|' && cmd[i + 1] !== '|' && cmd[i - 1] !== '|';
      endStatement();
      if (pipe) marks.piped = true;
      continue;
    }
    if (c === '<' || c === '>') {
      endWord();
      let n = 1;
      while (cmd[i + n] === c) n += 1;
      i += n - 1;
      nextMark = c === '<' && n >= 3 ? 'hereStrings' : 'redirects';
      if (c === '<' && n === 2) marks.heredoc = true;
      if (c === '>') marks.writes = true;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') { endWord(); continue; }
    cur += c;
    has = true;
  }
  endStatement();
  return statements;
}

// Inner text of $(...) and `...` that the shell would run: outside single quotes, inside or
// outside double quotes. Nested substitutions are found when the inner text is inspected.
function extractSubstitutions(cmd, platform) {
  const subs = [];
  let quote = null;
  for (let i = 0; i < cmd.length; i += 1) {
    const c = cmd[i];
    if (quote === "'") { if (c === "'") quote = null; continue; }
    if (c === '\\' && platform !== 'win32') { i += 1; continue; }
    if (c === "'" && quote !== '"') { quote = "'"; continue; }
    if (c === '"') { quote = quote === '"' ? null : '"'; continue; }
    if (c === '$' && cmd[i + 1] === '(') {
      let depth = 1;
      let j = i + 2;
      for (; j < cmd.length && depth > 0; j += 1) {
        if (cmd[j] === '(') depth += 1;
        else if (cmd[j] === ')') depth -= 1;
      }
      subs.push(cmd.slice(i + 2, depth === 0 ? j - 1 : j));
      i = j - 1;
    } else if (c === '`') {
      let end = i + 1;
      while (end < cmd.length && cmd[end] !== '`') end += cmd[end] === '\\' ? 2 : 1;
      subs.push(cmd.slice(i + 1, end));
      i = end;
    }
  }
  return subs;
}

// String literals in interpreter code ('...', "...", `...`). Each is judged as if it were a shell
// command, so ['utmctl', 'start'], os.system("open -a UTM") and open("/Users/vault/x") all block,
// while a literal of prose ("notes about utmctl") does not.
// Perl/Ruby quote operators: q{}, qq(), qx[], qw<>, %x(), %w{} ... (closing bracket matches opener).
const QUOTE_OP_RE = /(?:\bq[qxw]?|%[xqQwWi]?)\s*([{(\[<\/|!])/g;
const CLOSERS = { '{': '}', '(': ')', '[': ']', '<': '>' };

function stringLiterals(rawCode) {
  const out = [];
  for (const m of rawCode.matchAll(QUOTE_OP_RE)) {
    const close = CLOSERS[m[1]] ?? m[1];
    const start = m.index + m[0].length;
    const end = rawCode.indexOf(close, start);
    out.push(rawCode.slice(start, end === -1 ? rawCode.length : end));
  }
  // `#` comments (Python, Perl, Ruby, shell) would unbalance quote pairing ("# don't"): drop them.
  const code = rawCode.replace(/(^|[ \t])#[^\n]*/g, '$1');
  for (let i = 0; i < code.length; i += 1) {
    const q = code[i];
    if (q !== "'" && q !== '"' && q !== '`') continue;
    let j = i + 1;
    let lit = '';
    for (; j < code.length && code[j] !== q; j += 1) {
      if (code[j] === '\\' && j + 1 < code.length) { lit += code[j + 1]; j += 1; } else lit += code[j];
    }
    if (lit) out.push(lit);
    i = j;
  }
  return out;
}

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'csh', 'tcsh', 'nu', 'xonsh', 'elvish', 'eval', 'cmd', 'pwsh', 'powershell']);
// Commands that only read stdin as data. Text fed to anything else (su, sudo -s, tclsh, expect,
// sqlite3, vim, ./script ...) may run, so it is live text.
// Commands that can never run a program they are given, even one written earlier in the command.
const INERT = new Set(['cat', 'ls', 'mkdir', 'chmod', 'touch', 'wc', 'head', 'tail', 'grep', 'egrep', 'fgrep',
  'rg', 'jq', 'echo', 'printf', 'test', '[', 'cd', 'pushd', 'true', 'false', 'sleep', 'pbcopy', 'diff', 'cmp']);
const PASSIVE = new Set([
  'cat', 'tee', 'pbcopy', 'wc', 'sort', 'uniq', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'jq', 'yq',
  'diff', 'cmp', 'less', 'more', 'cut', 'tr', 'column', 'fold', 'xxd', 'od', 'base64', 'md5', 'md5sum',
  'shasum', 'sha256sum', 'iconv', 'git', 'gh', 'aw-memory', 'mnema', 'echo', 'printf', 'true', 'false',
  'cd', 'pushd', 'mkdir', 'ls', 'test', '[', 'chmod', 'touch', 'sleep', 'sed', 'gsed', 'awk', 'gawk', 'nl',
  'paste', 'rev', 'fmt', 'expand', 'unexpand', 'pr', 'gzip', 'gunzip', 'bzip2', 'xz', 'zstd',
]);
// Interpreter code on stdin: live text minus multi-word prose string literals (an edit script's
// replacement text), so names in code that runs are still caught.
function codeLiveText(code) {
  return code.replace(/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g, (all, _q, body) =>
    (/[ \t]/.test(body.trim()) && !/(^|\s)cd\s|&&|;|\|/.test(body) && !startsLikeCommand(body) ? '' : all));
}

// A literal whose first word is a control tool, a wrapper, open or a shell is a command, not prose.
function startsLikeCommand(text) {
  const first = exeName(text.trim().split(/[ \t]/)[0] || '');
  return BLOCKED_EXES.has(first) || WRAPPERS.has(first) || SHELLS.has(first) || first === 'open'
    || /^vpn-guard(\.sh)?$/.test(first) || /utm\.app/i.test(text);
}
const KILLERS = new Set(['pkill', 'killall', 'kill']);
// Executables that are UTM or control the VM, matched by basename in command position.
const BLOCKED_EXES = new Set(['utmctl', 'utm', 'vm-ssh']);
// Commands that run the command named after them, so every later non-flag word is in command position.
const WRAPPERS = new Set([
  'sudo', 'doas', 'env', 'nohup', 'exec', 'time', 'nice', 'timeout', 'gtimeout', 'xargs', 'watch',
  'caffeinate', 'arch', 'stdbuf', 'unbuffer', 'command', 'builtin', 'then', 'do', 'else', 'elif',
  'if', 'while', 'until', '!', '{', 'parallel', 'flock', 'chronic',
]);
const CODE_INTERPRETERS = /^(python[\d.]*|node|nodejs|bun|deno|ruby|perl|osascript)$/;
// Flags whose value is a free-text message, never a path (`git commit -m` is handled per command).
const PROSE_FLAGS = new Set([
  '--message', '--msg', '--title', '--body', '--result', '--statement', '--note', '--notes',
  '--subject', '--summary', '--description', '--reason', '--comment', '--text', '--prompt', '--query',
  '--idea', '--label',
]);
const MESSAGE_M_COMMANDS = new Set(['git', 'hg', 'svn', 'jj']);
const MESSAGE_COMMANDS = new Set([...MESSAGE_M_COMMANDS, 'gh', 'glab', 'aw-memory', 'mnema']);
// Old-style name scan, now run only over live words (never over patterns, prose or data bodies).
const LIVE_ZONE_HINT_RE = /utmctl|(^|[^a-z_])utm([^a-z_.]|$)|utm\.app|start-vm|vm-ssh/;
// Memory CLIs take notes as arguments; only these flags name files.
const MEMORY_CLIS = new Set(['aw-memory', 'mnema']);
const MEMORY_PATH_FLAGS = new Set(['--evidence', '--file', '--path', '--cwd', '--repo', '--root', '--out', '--output']);

const exeName = (word) => path.posix.basename(normalizeSep(word).toLowerCase()).replace(/\.exe$/, '');
const isAssignment = (w) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w);

// Returns [{ kind: 'shell' | 'code', osascript, text }] for what an interpreter at words[i] runs.
function interpreterPayloads(words, i) {
  const base = exeName(words[i]);
  const rest = words.slice(i + 1);
  const after = (flagTest) => {
    const out = [];
    rest.forEach((w, k) => { if (flagTest(w) && rest[k + 1] !== undefined) out.push(rest[k + 1]); });
    return out;
  };
  const shell = (texts) => texts.map((text) => ({ kind: 'shell', text }));
  const code = (texts) => texts.map((text) => ({ kind: 'code', osascript: base === 'osascript', text }));
  if (base === 'eval') return rest.length ? shell([rest.join(' ')]) : [];
  if (base === 'cmd') return shell(after((w) => /^\/[ck]$/i.test(w)));
  if (base === 'pwsh' || base === 'powershell') {
    const out = after((w) => /^-(c|command)$/i.test(w));
    for (const enc of after((w) => /^-(ec|encodedcommand)$/i.test(w))) {
      out.push(Buffer.from(enc, 'base64').toString('utf16le'));
    }
    return shell(out);
  }
  if (SHELLS.has(base)) return shell(after((w) => /^-[a-z]*c$/.test(w)));
  if (/^python[\d.]*$/.test(base)) return code(after((w) => w === '-c'));
  if (['node', 'nodejs', 'bun', 'deno'].includes(base)) return code(after((w) => ['-e', '--eval', '-p', '--print'].includes(w)));
  if (base === 'ruby') return code(after((w) => w === '-e'));
  if (base === 'perl') return code(after((w) => /^-[a-zA-Z]*[eE]$/.test(w)));
  if (base === 'osascript') return code(after((w) => w === '-e'));
  return [];
}

// True when the interpreter at words[i] reads its program from stdin: no inline program, and no
// script argument other than "-" (here-string words are stdin, not arguments).
// xargs, parallel, source and . always run what stdin gives them. A shell or interpreter reads its
// program from stdin unless it has an inline program or a script-file argument (a word with a "/" or
// a script extension; option values like `-o errexit` are not scripts).
const STDIN_RUNNERS = new Set(['xargs', 'parallel', 'source', '.', 'at', 'batch', 'crontab', 'ssh', 'script', 'tmux', 'screen']);
const STDIN_NAMES = new Set(['-', '-s', '/dev/stdin', '/dev/fd/0']);
function readsStdin(words, i) {
  const base = exeName(words[i]);
  if (STDIN_RUNNERS.has(base)) return true;
  if (!(SHELLS.has(base) && base !== 'eval') && !CODE_INTERPRETERS.test(base)) return false;
  if (interpreterPayloads(words, i).length) return false;
  for (let k = i + 1; k < words.length; k += 1) {
    if (words.hereStrings.has(k) || words.redirects.has(k)) continue;
    if (STDIN_NAMES.has(words[k])) return true;
    if (!words[k].startsWith('-') && /\/|\.(sh|bash|zsh|py|js|mjs|cjs|ts|rb|pl|scpt|applescript)$/i.test(words[k])) return false;
  }
  return true;
}

// Indexes of words in command position: the first non-assignment word, every later non-flag word
// after a wrapper (sudo, env, xargs, timeout ...), and the word after find's -exec.
function commandPositions(words) {
  const head = words.findIndex((w) => !isAssignment(w));
  if (head === -1) return [];
  const out = [head];
  if (WRAPPERS.has(exeName(words[head]))) {
    for (let i = head + 1; i < words.length; i += 1) {
      if (!words[i].startsWith('-') && !isAssignment(words[i]) && !words.redirects.has(i)) out.push(i);
    }
  }
  words.forEach((w, i) => {
    if (/^-(exec|execdir|ok|okdir)$/.test(w) && words[i + 1] !== undefined) out.push(i + 1);
  });
  return out;
}

const PATCH_HEADER_RES = [
  /^\*\*\*[ \t]*(?:Add|Update|Delete)[ \t]+File:[ \t]*(.+?)[ \t]*$/gim,
  /^\*\*\*[ \t]*Move to:[ \t]*(.+?)[ \t]*$/gim,
  /^(?:\+\+\+|---)[ \t]+(?:[ab]\/)?(\S+)/gm,
];
const PATCH_TOOLS = new Set(['apply_patch', 'applypatch', 'patch']);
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
// rg's --pre value is a program run on every file: as a value it stays a live word, not a pattern.
const VALUE_FLAGS = new Set(['-A', '-B', '-C', '-m', '-g', '-t', '-T', '--glob', '--type', '--max-count', '--context', '--after-context', '--before-context', '--pre', '--pre-glob']);
const PATTERN_FLAGS = new Set(['-e', '--regexp']);
const PATTERN_FILE_FLAGS = new Set(['-f', '--file']);

// Splits grep/rg-style args into roots and the indexes of words that are patterns, not paths.
// A short-flag cluster ending in e (-rIle) takes the pattern next; one ending in f a pattern file.
function parseSearchArgs(name, args) {
  const positional = [];
  const patternIdx = new Set();
  let patternGiven = args.includes('--files');
  let only = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (!only && a === '--') { only = true; continue; }
    if (!only && a.startsWith('-') && a.length > 1) {
      if (PATTERN_FLAGS.has(a) || /^-[a-zA-Z]+e$/.test(a)) { patternGiven = true; patternIdx.add(i + 1); i += 1; }
      else if (/^-[a-zA-Z]*e./.test(a) && !a.startsWith('--')) { patternGiven = true; patternIdx.add(i); } // -efoo
      else if (PATTERN_FILE_FLAGS.has(a) || /^-[a-zA-Z]+f$/.test(a)) { patternGiven = true; i += 1; }
      else if (/^--regexp=/.test(a)) { patternGiven = true; patternIdx.add(i); }
      else if (/^--file=/.test(a)) patternGiven = true;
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

// Indexes of words that are text, not paths: echo/printf arguments, grep/rg/sed/awk patterns,
// message flag values and memory CLI notes. Redirect targets are always paths.
function nonPathWords(name, words, head) {
  const skip = new Set();
  if (head === -1) return skip;
  const add = (i) => { if (i < words.length && !words.redirects.has(i)) skip.add(i); };
  if (name === 'echo' || name === 'printf') {
    for (let i = head + 1; i < words.length; i += 1) add(i);
  } else if (PATTERN_FIRST.has(name)) {
    const { patternIdx } = parseSearchArgs(name, words.slice(head + 1));
    for (const i of patternIdx) add(head + 1 + i);
  } else if (['sed', 'gsed', 'awk', 'gawk', 'mawk', 'nawk'].includes(name)) {
    // Scripts given with -e are text; without -e, the first non-empty positional is the script.
    let scripted = false;
    for (let i = head + 1; i < words.length; i += 1) {
      if (words[i] === '-e' || words[i] === '--expression') { add(i + 1); scripted = true; i += 1; }
      else if (/^(-e.|--expression=)/.test(words[i])) { add(i); scripted = true; }
      else if (words[i] === '-f' || words[i] === '-v' || words[i] === '-F') { if (words[i] === '-f') scripted = true; i += 1; }
    }
    if (!scripted) {
      const first = words.findIndex((w, i) => i > head && w && !w.startsWith('-') && !words.redirects.has(i)
        && !(words[i - 1] === '-v' || words[i - 1] === '-F'));
      if (first !== -1) add(first);
    }
  } else if (MEMORY_CLIS.has(name)) {
    for (let i = head + 1; i < words.length; i += 1) {
      const flag = words[i].split('=')[0];
      if (MEMORY_PATH_FLAGS.has(flag)) { if (!words[i].includes('=')) i += 1; continue; }
      add(i);
    }
  }
  // Message flags are prose only for tools whose flags are known to take messages; elsewhere a
  // boolean flag such as `diff --text` must not hide the path after it.
  if (!MESSAGE_COMMANDS.has(name)) return skip;
  // VCS tools: only -m/--message take a message (git's --summary or --text are booleans).
  const flags = MESSAGE_M_COMMANDS.has(name) ? new Set(['-m', '--message']) : PROSE_FLAGS;
  for (let i = head + 1; i < words.length; i += 1) {
    const w = words[i];
    if (flags.has(w)) add(i + 1);
    else if (flags.has(w.split('=')[0]) && w.includes('=')) add(i);
  }
  return skip;
}

// The part of a word that can be a path. Multi-line text is never a path. A word with spaces that
// starts like a path ("/a b/c", "~/x y") is checked whole; prose ("notes on tor_vm/shared") is
// checked only up to its first space.
function pathPart(word) {
  if (word.includes('\n')) return null;
  if (!/[ \t]/.test(word)) return word;
  if (/^(~|\/|\.{1,2}\/|\$|[a-z]:[\\/]|\\\\|file:)/i.test(word)) return word;
  return word.split(/[ \t]/)[0];
}

function wordCandidates(word) {
  const w = pathPart(word.replace(/^[<>]+/, ''));
  if (!w) return [];
  if (w.startsWith('-') && !w.includes('=')) return [];
  const out = [w];
  const eq = w.indexOf('=');
  if (eq !== -1 && eq < w.length - 1) out.push(w.slice(eq + 1));
  return out;
}

const LIFECYCLE_REASON = 'the command controls UTM or the VM';
const KILL_REASON = 'the command would kill UTM, ChatGPT, Codex or Antigravity';
const OSASCRIPT_REASON = 'the command scripts UTM, ChatGPT, Codex or Antigravity';
const OPEN_UTM_RE = /^(utm|utm\.app\/?)$|\/utm\.app\/?$|^utm:|^com\.utmapp/i;

// Executables in command position that start, stop or script UTM, the VM or a protected app.
function lifecycleReason(words, positions, skip) {
  const live = (i) => !skip.has(i);
  for (const p of positions) {
    const name = exeName(words[p]);
    if (BLOCKED_EXES.has(name) || /utm\.app(\/|$)/i.test(normalizeSep(words[p]))) return LIFECYCLE_REASON;
    const args = words.slice(p + 1);
    if (name === 'open' && args.some((a) => OPEN_UTM_RE.test(a))) return LIFECYCLE_REASON;
    if (KILLERS.has(name) && TARGET_APP_RE.test(args.join(' ').toLowerCase())) return KILL_REASON;
    if (name === 'osascript' && TARGET_APP_RE.test(args.join(' ').toLowerCase())) return OSASCRIPT_REASON;
  }
  const guardScript = words.some((w, i) => live(i) && /^vpn-guard(\.sh)?$/.test(exeName(w)));
  if (guardScript && words.some((w, i) => live(i) && w === 'start-vm')) return LIFECYCLE_REASON;
  return null;
}

// Interpreter code (python -c, node -e, a heredoc fed to python): judge each string literal.
function inspectCode(code, osascript, o) {
  if (osascript && TARGET_APP_RE.test(code.toLowerCase())) return OSASCRIPT_REASON;
  for (const lit of stringLiterals(code)) {
    // A multi-word literal may be prose ("tor_vm/shared docs") or a shell string ("cat /Users/x"):
    // its absolute and ~ paths are checked, its bare relative words are not.
    // A literal that chains commands (cd, &&, ;, |) is a shell string and gets the full check.
    const prose = /[ \t\n]/.test(lit.trim()) && !/(^|\s)cd\s|&&|;|\|/.test(lit);
    const why = inspectCommand(lit, { ...o, depth: o.depth + 1, absoluteOnly: prose });
    if (why) return why;
  }
  return null;
}

function inspectCommand(cmd, o) {
  const { text, bodies } = splitHeredocs(cmd, o.platform);

  // Patch headers outside heredocs; heredoc bodies count only when a patch tool reads them (below).
  for (const header of patchHeaderPaths(text)) {
    if (protectedPathReason(header, o)) return CMD_PATH_REASON;
  }
  // Substitutions run wherever they appear, including heredoc bodies with an unquoted delimiter.
  const subSources = [text, ...bodies.filter((b) => !b.quoted).map((b) => b.body)];
  for (const src of subSources) {
    for (const sub of extractSubstitutions(src, o.platform)) {
      if (o.depth >= 3) return 'the command nests interpreters too deeply to inspect';
      const why = inspectCommand(sub, { ...o, depth: o.depth + 1 });
      if (why) return why;
    }
  }

  const statements = lexShell(text, o.platform);
  const stdinText = [...bodies.map((b) => b.body)];
  // Live text: every word that is not a pattern, message or echo argument, plus unterminated heredoc
  // bodies. The old name-and-folder scan runs over it as a backstop for what the parser cannot
  // model: $(which utmctl), u=utmctl; $u, watch '...', ssh host '...', awk system(...).
  const live = bodies.filter((b) => !b.closed).map((b) => b.body);
  const stdinReaders = [];
  let killerSeen = false;
  let patchReader = false;
  let feeding = false; // the previous statement's output carries stdin text
  let wrote = false;   // an earlier statement wrote a file
  let sawText = false; // an earlier statement produced echo, printf, heredoc or here-string text
  const skippedText = []; // words skipped as non-paths (patterns, scripts, messages, notes)
  // A substitution in command position (`$(...)`, backticks, `$VAR`) runs whatever it expands to.
  // The lexer splits `$(` and backticks into their own statements, so detect it on the text.
  const substCommand = /(^|[;&|\n]|\b(?:then|do|else)\b)\s*(?:\$\(|`|\$\{?[A-Za-z_])/.test(text);
  let skippedLive = false;
  let stdinLive = null; // 'full' | 'code' when stdin text reaches a non-passive command

  let cwd = o.cwd;
  for (const words of statements) {
    const ctx = { cwd, home: o.home, platform: o.platform };
    const positions = commandPositions(words);
    const head = positions.length ? positions[0] : -1;
    const name = head === -1 ? '' : path.posix.basename(words[head]);
    const notPaths = nonPathWords(exeName(name), words, head);

    const life = lifecycleReason(words, positions, notPaths);
    if (life) return life;

    for (const p of positions) {
      if (KILLERS.has(exeName(words[p]))) killerSeen = true;
      const exe = exeName(words[p]);
      if (PATCH_TOOLS.has(exe) || (exe === 'git' && words.slice(p + 1).some((w) => w === 'apply' || w === 'am'))) patchReader = true;
      for (const payload of interpreterPayloads(words, p)) {
        if (o.depth >= 3) return 'the command nests interpreters too deeply to inspect';
        const inner = { ...o, cwd, depth: o.depth + 1 };
        const why = payload.kind === 'shell'
          ? inspectCommand(payload.text, inner)
          : inspectCode(payload.text, payload.osascript, { ...o, cwd });
        if (why) return why;
      }
      if (readsStdin(words, p)) stdinReaders.push(exeName(words[p]));
    }
    // Does this statement receive stdin text (its own heredoc or here-string, or a pipe from echo,
    // printf or a heredoc), or run after a file was written? Then judge who receives it.
    const provides = name === 'echo' || name === 'printf' || words.heredoc || words.hereStrings.size > 0;
    const consumes = words.heredoc || words.hereStrings.size > 0 || (words.piped && feeding);
    const exes = positions.map((p) => exeName(words[p]));
    // awk/sed with a program file (-f) and git with a `!` alias, a hooks path, or hooks written
    // earlier in this command run the text they are given, so they are not passive then.
    const programFile = words.some((w) => /^(-f|--file|-E|--exec)$|^--(file|exec)=|^-[a-zA-Z]*[fE]/.test(w));
    const gitRuns = words.some((w) => /^!|=\s*!|^GIT_|core\.(hookspath|fsmonitor|sshcommand|pager|editor)/i.test(w))
      || (wrote && /\.git\/hooks|\.husky\//.test(text));
    const passive = exes.every((e) => PASSIVE.has(e)
      && !(['awk', 'gawk', 'sed', 'gsed'].includes(e) && programFile)
      && !(e === 'git' && gitRuns));
    // Once a file was written, only commands that cannot run anything stay clear: git, gh, awk,
    // sed and the memory CLIs can all run a written file (editor, rebase --exec, aliases, -f).
    // Text tools (sed w, awk print >, sort -o, base64 -o ...) can save earlier text to a file without
    // a redirect, so once text has appeared, a later non-inert statement makes it live too.
    const inert = exes.every((e) => INERT.has(e)) && !(exes.includes('rg') && words.some((w) => /^--pre/.test(w)));
    if (((consumes && !passive) || (wrote && !inert) || (sawText && !consumes && !inert)) && !(name === 'echo' || name === 'printf')) {
      const code = exes.some((e) => CODE_INTERPRETERS.test(e)) && !exes.some((e) => SHELLS.has(e) || STDIN_RUNNERS.has(e));
      stdinLive = stdinLive === 'full' || !code ? 'full' : 'code';
    }
    feeding = provides || consumes;
    if (provides) sawText = true;
    // Skipped text (sed scripts, patterns, messages, notes) can be printed back out (`sed .../p`,
    // `git log --format=%B`) or saved (`sed w`) and then run. Once some has appeared, a statement
    // that executes code (a shell, interpreter, stdin runner other than xargs' argument mode, or
    // a path-named program) makes it live. Plain follow-ups like `git push` do not.
    // xargs/parallel run their input as code unless the command they run is a known reader
    // (`xargs wc -l`); `xargs -I{} {}`, `xargs env` or a bare `xargs` run the input itself.
    const runnerCmdSafe = positions.some((p) => {
      const e = exeName(words[p]);
      return !WRAPPERS.has(e) && (INERT.has(e) || PASSIVE.has(e));
    });
    const executes = substCommand || positions.some((p) => {
      const e = exeName(words[p]);
      if (e === 'xargs' || e === 'parallel') return !runnerCmdSafe;
      return SHELLS.has(e) || CODE_INTERPRETERS.test(e) || STDIN_RUNNERS.has(e) || words[p].includes('/');
    });
    if (skippedText.length && executes) skippedLive = true;
    for (const i of notPaths) skippedText.push(words[i]);
    // A redirect, tee, dd, `git config` or `gh alias set` leaves something a later command may run.
    if (words.writes || exes.some((e) => e === 'tee' || e === 'dd')
      || (name === 'git' && words.includes('config')) || (name === 'gh' && words.includes('alias'))) wrote = true;
    for (const i of words.hereStrings) stdinText.push(words[i]);
    if (name === 'echo' || name === 'printf') stdinText.push(words.slice(head + 1).join(' '));

    // `git -C dir`, `make -C dir`, `env -C dir`: relative paths after it resolve against dir too.
    const dashC = head === -1 ? -1 : words.indexOf('-C', head + 1);
    const contexts = dashC !== -1 && words[dashC + 1] ? [ctx, { ...ctx, cwd: absolutize(words[dashC + 1], ctx) }] : [ctx];
    const exe0 = exeName(name);
    if (['awk', 'gawk', 'mawk', 'nawk'].includes(exe0)) {
      // awk programs run commands (system, |) and write files (print > "f"): judge their literals.
      for (const i of notPaths) {
        const why = inspectCode(words[i], false, { ...o, cwd });
        if (why) return why;
      }
    } else if (['sed', 'gsed'].includes(exe0)) {
      // sed r/R/w/W commands and the s///w flag name files to read or write.
      for (const i of notPaths) {
        for (const m of words[i].matchAll(/(?:^|[;\n{}]|\/[gpiImMe0-9]*)\s*[0-9,$]*\s*[rRwW]\s*([^;\n}]+)/g)) {
          if (protectedPathReason(m[1].trim(), ctx)) return CMD_PATH_REASON;
        }
        // GNU sed's `e` command and s///e flag run shell commands: such a script is live text.
        if (/(^|[;\n{}])\s*[0-9,$]*\s*e(\s|$)|\/[gpiImM0-9]*e[gpiImM0-9]*\s*($|[;}\n])/.test(words[i])) live.push(words[i]);
      }
    }
    if (!o.absoluteOnly) words.forEach((w, i) => { if (!notPaths.has(i)) live.push(w); });

    for (let i = 0; i < words.length; i += 1) {
      if (notPaths.has(i)) continue;
      for (const cand of wordCandidates(words[i])) {
        if (o.absoluteOnly && !/^(~|\/|\$\{?HOME|[a-z]:[\\/]|\\\\|file:)/i.test(cand)) continue;
        for (const c of contexts) if (protectedPathReason(cand, c)) return CMD_PATH_REASON;
      }
    }

    if (head !== -1 && recursiveRootsHitProject(exeName(name), words.slice(head + 1), ctx)) return RECURSIVE_REASON;
    // `{ cd x`, `builtin cd x` and `command cd x` still update the tracked directory.
    const cdAt = positions.find((p) => ['cd', 'pushd'].includes(exeName(words[p])));
    if (cdAt !== undefined) {
      const target = words.slice(cdAt + 1).find((w) => !w.startsWith('-') || w === '-');
      if (!target) cwd = o.home;
      else if (target !== '-') cwd = absolutize(target, ctx);
    }
  }

  // kill $(pgrep -f codex): the target hides inside a substitution, so judge the whole line.
  if (killerSeen && /\$\(|`/.test(cmd) && TARGET_APP_RE.test(cmd.toLowerCase())) return KILL_REASON;

  // apply_patch <<'EOF', patch -p1 <<EOF, git apply <<EOF: the body's headers are the files written.
  if (patchReader) {
    for (const t of stdinText) {
      for (const header of patchHeaderPaths(t)) if (protectedPathReason(header, { ...o, cwd })) return CMD_PATH_REASON;
    }
  }

  // Text fed to a shell or interpreter on stdin runs: heredocs, here-strings and echo/printf output.
  if (stdinReaders.length) {
    // xargs, source and shells take stdin as commands or arguments: it is live text too.
    const shellReader = stdinReaders.some((r) => SHELLS.has(r) || r === 'source' || r === '.');
    const codeReader = stdinReaders.find((r) => CODE_INTERPRETERS.test(r));
    for (const t of stdinText) {
      if (o.depth >= 3) return 'the command nests interpreters too deeply to inspect';
      const inner = { ...o, cwd, depth: o.depth + 1 };
      const why = (shellReader && inspectCommand(t, inner)) || (codeReader && inspectCode(t, codeReader === 'osascript', inner));
      if (why) return why;
    }
  }

  // Write a script, then run it in the same command (`cat > x <<EOF ... ; bash x`): what was written
  // is about to run, so it is live text.
  if (substCommand && skippedText.length) skippedLive = true;
  if (skippedLive) live.push(...skippedText);
  if (stdinLive === 'full') live.push(...stdinText);
  else if (stdinLive === 'code') live.push(...stdinText.map(codeLiveText));

  for (const t of live) {
    const lower = normalizeSep(t.toLowerCase());
    if (ZONE_RE.test(lower)) return CMD_PATH_REASON;
    if (LIVE_ZONE_HINT_RE.test(lower)) return LIFECYCLE_REASON;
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

// Keys whose values are free text (notes, messages, file content, search queries), never paths.
const PROSE_KEYS = new Set([
  'statement', 'result', 'note', 'notes', 'message', 'text', 'content', 'contents', 'description',
  'summary', 'title', 'subject', 'body', 'prompt', 'reason', 'comment', 'idea', 'label',
  'question', 'answer', 'instructions', 'details', 'old_string', 'new_string', 'oldstring', 'newstring',
  'codecontent', 'replacementcontent', 'targetcontent', 'new_source',
]);

// `query` is a search phrase only for memory tools; a database tool's query can name a file.
function walk(value, visit, depth = 0, extraProse = null) {
  if (depth > 6 || value === null || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (PROSE_KEYS.has(key.toLowerCase()) || extraProse?.has(key.toLowerCase())) continue;
    visit(key, child);
    walk(child, visit, depth + 1, extraProse);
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

// Names compare without case, "_" or "-", so camelCase (Copilot's runInTerminal) and snake_case match.
const shellKey = (name) => String(name).toLowerCase().replace(/[_-]/g, '');
const SHELL_KEYS = new Set([...SHELL_TOOLS].map(shellKey));
export const isShellTool = (name) => SHELL_KEYS.has(shellKey(name));

// A command is a non-empty string, or a non-empty array (Codex passes argv), at any command key,
// nested too (Codex local_shell wraps it as { action: { command: [...] } }).
export function hasShellCommand(input) {
  const usable = (v) => (typeof v === 'string' && v.trim() !== '') || (Array.isArray(v) && v.length > 0);
  if (typeof input === 'string') return input.trim() !== '';
  if (Array.isArray(input)) return input.length > 0;
  let found = false;
  walk({ _: input }, (key, value) => { if (COMMAND_KEYS.has(key.toLowerCase()) && usable(value)) found = true; });
  return found;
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

// Checks the target paths of a file tool. Content is never inspected; only patch tools (and unknown
// tools, which may carry a patch) have their patch headers parsed as paths.
function inspectFileTool(input, o, searchTool = null, globStyle = false, patchTool = true) {
  const targets = [];
  const patchTexts = [];
  if (patchTool && typeof input === 'string') patchTexts.push(input);
  walk({ _: input }, (key, value) => {
    const k = key.toLowerCase();
    if (PATH_KEYS.has(k)) targets.push(...strings(value));
    if (patchTool) for (const s of strings(value)) if (s.includes('***') || s.includes('+++ ')) patchTexts.push(s);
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
  if (isShellTool(name)) {
    // A shell-like tool with no recognisable command cannot be judged: fail closed.
    if (!hasShellCommand(input)) return failClosed();
    return inspectShellTool(input, o);
  }
  if (FILE_TOOLS.has(lname)) {
    const searchKind = SEARCH_KINDS[lname] ?? null;
    const patchTool = lname === 'applypatch' || lname === 'apply_patch';
    const r = inspectFileTool(input, o, searchKind, searchKind === 'glob' || lname === 'find_by_name', patchTool);
    if (r) return r;
    // apply_patch is sometimes a shell-style ["apply_patch", "<patch>"] command.
    return input && typeof input === 'object' && 'command' in input ? inspectShellTool(input, o) : null;
  }
  // Unknown tool: every string outside free-text keys is scanned for protected folders, path-like
  // fields are resolved, and shell-like fields are inspected as commands.
  const scanned = [];
  if (typeof input === 'string') scanned.push(input);
  const memoryTool = /^mcp__(mnema|aw[-_]?memory)__/i.test(name) ? new Set(['query']) : null;
  walk({ _: input }, (_key, value) => { if (typeof value === 'string') scanned.push(value); }, 0, memoryTool);
  if (scanned.some((v) => ZONE_RE.test(normalizeSep(v.toLowerCase())))) return CMD_PATH_REASON;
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
