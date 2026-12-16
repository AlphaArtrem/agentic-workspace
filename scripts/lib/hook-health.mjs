// Hook Health Doctor: read-only inspection across Claude Code, Codex,
// Antigravity (plus best-effort Copilot/OpenCode JSON presence), bounded Claude
// transcript error aggregation (never exposing prompt/stderr text), and safe
// auto-fix strictly scoped to AW-owned entries.
import { execFileSync, spawnSync } from 'node:child_process';
import { accessSync, constants as fsConstants, realpathSync } from 'node:fs';
import {
  copyFile, mkdir, open, readdir, readFile, rename, rm, stat, writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import {
  isHealthHookCommand,
  parseAddedSettingsDoc,
  removeAddedHook,
} from './health-hook-install.mjs';
import {
  OPENCODE_PLUGIN_DIR_NAME,
  OPENCODE_PROJECT_HOOK_MARKER,
  OPENCODE_USER_HOOK_MARKER,
  hookCommandBin,
  isAwHookCommand,
  opencodeUserConfigDir,
  stableNodePath,
} from './memory/hook-install.mjs';
import { MODEL_SPLIT_MARKER } from './model-split.mjs';
import {
  OPENCODE_RTK_CONFIG_FILENAME,
  RTK_MARKER,
  isAnyRtkHookCommand,
  isAwRtkHookCommand,
} from './rtk-wiring.mjs';
import { isNudgeCommand } from './skill-nudge-install.mjs';
import { isSwarmBlockCommand } from './swarm-block-install.mjs';
import { addedSettingsPath } from './skill-overrides.mjs';

export const VALID_EVENTS = Object.freeze({
  claude: new Set([
    'SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure',
    'PostToolBatch', 'Notification', 'Stop', 'SubagentStart', 'SubagentStop', 'PreCompact',
    'PostCompact', 'SessionEnd', 'PermissionRequest', 'Setup', 'TeammateIdle', 'TaskCompleted',
    'ConfigChange', 'WorktreeCreate', 'WorktreeRemove', 'Elicitation', 'ElicitationResult',
    'InstructionsLoaded', 'StopFailure',
  ]),
  codex: new Set([
    'SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse',
    'Stop', 'PreCompact', 'SubagentStart', 'SessionEnd', 'Notification',
  ]),
  antigravity: new Set([
    'SessionStart', 'PreInvocation', 'PostInvocation', 'PreToolUse', 'PostToolUse', 'Stop',
  ]),
  cursor: new Set([
    'sessionStart', 'sessionEnd', 'beforeSubmitPrompt', 'preToolUse', 'postToolUse',
    'postToolUseFailure', 'preCompact', 'subagentStart', 'subagentStop', 'stop',
    'beforeShellExecution', 'afterShellExecution', 'beforeMCPExecution', 'afterMCPExecution',
    'beforeReadFile', 'afterFileEdit', 'beforeTabFileRead', 'afterTabFileEdit',
    'afterAgentResponse', 'afterAgentThought', 'workspaceOpen',
  ]),
  copilot: new Set([
    'sessionStart', 'sessionEnd', 'userPromptSubmitted', 'userPromptTransformed',
    'preToolUse', 'postToolUse', 'preCompact', 'subagentStart', 'subagentStop',
    'agentStop', 'errorOccurred',
    'SessionStart', 'SessionEnd', 'UserPromptSubmit', 'UserPromptTransformed',
    'PreToolUse', 'PostToolUse', 'PreCompact', 'SubagentStart', 'SubagentStop',
    'Stop', 'ErrorOccurred',
  ]),
});

const SHELL_BUILTINS = new Set([
  'echo', 'printf', 'true', 'false', 'exit', ':', 'test', '[',
  'command', 'read', 'export', 'unset', 'local', 'cd', 'set',
  '{', '}', '(', ')', 'if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'until', 'do', 'done', 'case', 'esac',
]);
const SHELL_LEADING_KEYWORDS = new Set(['if', 'elif', 'then', 'else', 'do', '{']);
const KNOWN_INTERPRETERS = /^(?:node|nodejs|python|python3(?:\.\d+)?|bash|sh|zsh|dash|ruby|perl|deno|bun|uv)(?:\.exe)?$/i;
const SCRIPT_EXT_RE = /\.(?:mjs|cjs|js|ts|mts|cts|py|sh|bash|zsh|rb|pl)$/i;
const CELLAR_NODE_RE = /[/\\]Cellar[/\\]node(?:@[^/\\]+)?[/\\][^/\\]+[/\\]bin[/\\]node(?:\.exe)?$/i;

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function resolveHome(options = {}) {
  const pick = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
  return pick(options.home) ?? pick(options.env?.AW_HOME) ?? pick(options.env?.HOME) ?? homedir();
}

function resolveEnvDir(raw, baseDir, fallback) {
  if (typeof raw === 'string' && raw.trim() !== '') return resolve(baseDir, raw);
  return fallback;
}

function resolveEnvSetting(env, keys, baseDir = process.cwd()) {
  for (const key of keys) {
    const raw = env?.[key];
    if (typeof raw === 'string' && raw.trim() !== '') {
      return resolve(baseDir, raw.trim());
    }
  }
  return null;
}

function stripJsonCommentsAndTrailingCommas(text) {
  let out = '';
  let inString = false;
  let escaped = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < text.length && text[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  // Remove trailing commas outside strings before `}` or `]`.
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

async function readJsonFile(path, { jsonc = false } = {}) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { exists: false };
    return { exists: true, invalid: `cannot read file: ${error.message}` };
  }
  if (text.trim() === '') return { exists: true, invalid: 'empty JSON file' };
  try {
    const raw = jsonc ? stripJsonCommentsAndTrailingCommas(text) : text;
    const value = JSON.parse(raw);
    if (!isPlainObject(value)) return { exists: true, invalid: 'top-level value is not a JSON object' };
    return { exists: true, value, rawText: text };
  } catch (error) {
    return { exists: true, invalid: `invalid JSON (${error.message})` };
  }
}

async function readAddedHooksMap(settingsPath) {
  const trackPath = addedSettingsPath(settingsPath);
  try {
    const text = await readFile(trackPath, 'utf8');
    const doc = parseAddedSettingsDoc(text, trackPath);
    return isPlainObject(doc.hooks) ? doc.hooks : {};
  } catch {
    return {};
  }
}

export function isAwOwnedCommand(command, addedHooks = {}) {
  if (typeof command !== 'string' || command.trim() === '') return false;
  if (
    isAwHookCommand(command)
    || command.includes('AW_MEMORY_BIN')
    || command.includes('AW_CODEX_USER_MEMORY_HOOK')
    || command.includes('AW_ANTIGRAVITY_USER_MEMORY_HOOK')
    || command.includes('AW_CURSOR_USER_MEMORY_HOOK')
    || command.includes('AW_COPILOT_USER_MEMORY_HOOK')
    || isNudgeCommand(command)
    || isSwarmBlockCommand(command)
    || command.includes(MODEL_SPLIT_MARKER)
    || isHealthHookCommand(command)
    || isAwRtkHookCommand(command)
  ) {
    return true;
  }
  if (isPlainObject(addedHooks)) {
    for (const entry of Object.values(addedHooks)) {
      if (!isPlainObject(entry)) continue;
      if (entry.command === command) return true;
      if (typeof entry.marker === 'string' && entry.marker && command.includes(entry.marker)) return true;
    }
  }
  return false;
}

function unescapeDoubleQuoted(str) {
  return str.replace(/\\([\\"$`}])/g, '$1');
}

function expandTokenVars(token, { home, projectDir, baseDir, env = {}, vars = {} }) {
  let out = String(token ?? '');
  const resolvedHome = env.AW_HOME || env.HOME || home || homedir();
  const resolvedProj = env.CLAUDE_PROJECT_DIR || projectDir || '';

  // Handle $(git ... rev-parse --show-toplevel ...)
  out = out.replace(/\$\(\s*git\b[^)]*--show-toplevel[^)]*\)/g, () => resolvedProj || baseDir || process.cwd());

  // Handle ${VAR:-fallback} iteratively
  out = out.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*):-([^}]*)\}/g, (_, name, fallback) => {
    if (name === 'CLAUDE_PROJECT_DIR' && resolvedProj) return resolvedProj;
    if (env[name] !== undefined && env[name] !== '') return env[name];
    if (vars[name] !== undefined && vars[name] !== '') return vars[name];
    if (fallback === '$PWD') return baseDir || projectDir || process.cwd();
    return unescapeDoubleQuoted(fallback);
  });

  // Handle ${VAR} and $VAR
  out = out.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (match, braced, bare) => {
    const name = braced ?? bare;
    if (name === 'HOME' || name === 'AW_HOME') return resolvedHome;
    if (name === 'CLAUDE_PROJECT_DIR') return resolvedProj || match;
    if (name === 'PWD') return baseDir || projectDir || process.cwd();
    if (env[name] !== undefined && env[name] !== '') return env[name];
    if (vars[name] !== undefined && vars[name] !== '') return vars[name];
    return match;
  });

  if (out === '~') return resolvedHome;
  if (out.startsWith('~/')) return join(resolvedHome, out.slice(2));
  return out;
}

function tokenizeSegment(segment) {
  const tokens = [];
  let current = '';
  let quote = null;
  let escaped = false;
  let hasContent = false;
  let parenDepth = 0;

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (escaped) {
      current += ch;
      escaped = false;
      hasContent = true;
      continue;
    }
    if (quote === "'") {
      if (ch === "'") quote = null;
      else current += ch;
      hasContent = true;
      continue;
    }
    if (quote === '"') {
      if (ch === '\\' && (segment[i + 1] === '"' || segment[i + 1] === '\\' || segment[i + 1] === '$' || segment[i + 1] === '`' || segment[i + 1] === '}')) {
        escaped = true;
        continue;
      }
      if (ch === '$' && segment[i + 1] === '(') parenDepth += 1;
      else if (ch === ')' && parenDepth > 0) parenDepth -= 1;
      if (ch === '"' && parenDepth === 0) quote = null;
      else current += ch;
      hasContent = true;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      hasContent = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      hasContent = true;
      continue;
    }
    if (ch === '(') parenDepth += 1;
    else if (ch === ')' && parenDepth > 0) parenDepth -= 1;
    if (parenDepth === 0) {
      if (ch === '#') break; // comment outside quotes/subshells
      if (/\s/.test(ch)) {
        if (hasContent) {
          tokens.push(current);
          current = '';
          hasContent = false;
        }
        continue;
      }
    }
    current += ch;
    hasContent = true;
  }
  if (hasContent) tokens.push(current);
  return tokens;
}

function splitShellSegments(command) {
  const segments = [];
  let current = '';
  let prevOp = null;
  let quote = null;
  let escaped = false;
  let parenDepth = 0;

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    const next = command[i + 1];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (quote === "'") {
      current += ch;
      if (ch === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      current += ch;
      if (ch === '\\') escaped = true;
      else if (ch === '"') quote = null;
      continue;
    }
    if (ch === '\\') {
      current += ch;
      escaped = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '(') {
      parenDepth += 1;
      current += ch;
      continue;
    }
    if (ch === ')' && parenDepth > 0) {
      parenDepth -= 1;
      current += ch;
      continue;
    }
    if (parenDepth === 0) {
      if (ch === '#') break;
      if (ch === ';') {
        if (current.trim()) segments.push({ op: prevOp, text: current.trim() });
        current = '';
        prevOp = ';';
        continue;
      }
      if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
        if (current.trim()) segments.push({ op: prevOp, text: current.trim() });
        current = '';
        prevOp = ch + next;
        i += 1;
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) segments.push({ op: prevOp, text: current.trim() });
  return segments;
}

function resolveMaybeRelative(p, baseDir) {
  if (!p) return null;
  if (/\$(?:\(|\{|[A-Za-z_])|`/.test(p)) return null;
  if (/^[A-Za-z]:[\\/]/.test(p) || isAbsolute(p)) return p;
  return resolve(baseDir, p);
}

function looksLikePath(token) {
  return token.includes('/') || token.includes('\\') || token.startsWith('~') || SCRIPT_EXT_RE.test(token);
}

function isInterpreterToken(token) {
  const base = basename(String(token).replace(/\\/g, '/'));
  return KNOWN_INTERPRETERS.test(base);
}

function isPowerShellCommand(rawCommand) {
  return /\b(?:Get-Command|Test-Path|Write-Output)\b|\$env:|\$LASTEXITCODE|(?:^|[;{\s])&\s+(?!rem\b)(?:['"$]|[A-Za-z_][\w./\\:-]*)/i.test(rawCommand);
}

function unquotePowerShellToken(token) {
  if (token.startsWith("'") && token.endsWith("'") && token.length >= 2) {
    return token.slice(1, -1).replaceAll("''", "'");
  }
  if (token.startsWith('"') && token.endsWith('"') && token.length >= 2) {
    return token.slice(1, -1);
  }
  return token;
}

function parsePowerShellHookCommand(rawCommand, context, resolvedBaseDir) {
  const awBin = hookCommandBin(rawCommand);
  if (awBin) {
    const resolvedAwBin = resolveMaybeRelative(expandTokenVars(awBin, context), resolvedBaseDir);
    return { interpreter: 'node', scriptPath: resolvedAwBin, rawCommand };
  }

  if (
    /\bGet-Command\s+['"]?rtk(?:\.exe)?['"]?(?=\s|$|[;|&)}])/i.test(rawCommand)
    || /(?:^|[;{\s])&\s+['"]?(?:[^'";\s]*[/\\])?rtk(?:\.exe)?['"]?\s+hook\b/i.test(rawCommand)
  ) {
    return { interpreter: 'rtk', scriptPath: null, rawCommand };
  }

  const tokenRe = /'(?:[^']|'')*'|"[^"]*"|[^\s;{}]+/g;
  const callRe = /(?:^|[;{\s])&\s+('(?:[^']|'')*'|"[^"]*"|[^\s;{}]+)/g;
  let match;
  while ((match = callRe.exec(rawCommand)) !== null) {
    const rawHead = unquotePowerShellToken(match[1]);
    const head = expandTokenVars(rawHead, context);
    if (!head || head.startsWith('$')) continue;

    const rest = rawCommand.slice(match.index + match[0].length);
    const stmtEnd = rest.search(/[;}\r\n]/);
    const tail = stmtEnd === -1 ? rest : rest.slice(0, stmtEnd);
    const args = [];
    let tok;
    tokenRe.lastIndex = 0;
    while ((tok = tokenRe.exec(tail)) !== null) {
      args.push(expandTokenVars(unquotePowerShellToken(tok[0]), context));
    }

    if (isInterpreterToken(head)) {
      let scriptPath = null;
      for (const arg of args) {
        if (arg === '-e' || arg === '--eval' || arg === '-c' || arg === '-Command') {
          scriptPath = null;
          break;
        }
        if (arg.startsWith('-')) continue;
        if (looksLikePath(arg)) {
          scriptPath = resolveMaybeRelative(arg, resolvedBaseDir);
          break;
        }
      }
      return { interpreter: head, scriptPath, rawCommand };
    }
    if (looksLikePath(head)) {
      return { interpreter: null, scriptPath: resolveMaybeRelative(head, resolvedBaseDir), rawCommand };
    }
    return { interpreter: head, scriptPath: null, rawCommand };
  }

  return { interpreter: null, scriptPath: null, rawCommand };
}

export function parseHookCommand(command, { home = homedir(), projectDir = process.cwd(), baseDir, env = {} } = {}) {
  const rawCommand = String(command ?? '');
  const resolvedProjectDir = projectDir || process.cwd();
  const resolvedBaseDir = baseDir || resolvedProjectDir;
  const context = { home, projectDir: resolvedProjectDir, baseDir: resolvedBaseDir, env, vars: {} };

  // Fast check for Windows `if exist "<runtime>" (if exist "<script>" ...)`
  const winIfExist = rawCommand.match(/^if exist\s+"([^"]+)"\s+\(if exist\s+"([^"]+)"/i);
  if (winIfExist) {
    return {
      interpreter: expandTokenVars(winIfExist[1], context),
      scriptPath: expandTokenVars(winIfExist[2], context),
      rawCommand,
    };
  }

  if (isPowerShellCommand(rawCommand)) {
    return parsePowerShellHookCommand(rawCommand, context, resolvedBaseDir);
  }

  // Fast check for inline `node -e "..."` / `node --eval` / `python3 -c`
  const inlineMatch = rawCommand.match(/^(?:'([^']+)'|"([^"]+)"|(\S+))\s+(-e|--eval|-c)\s+/);
  if (inlineMatch) {
    const interp = expandTokenVars(inlineMatch[1] ?? inlineMatch[2] ?? inlineMatch[3], context);
    if (isInterpreterToken(interp)) {
      return { interpreter: interp, scriptPath: null, rawCommand };
    }
  }

  const segments = splitShellSegments(rawCommand);
  let testScriptFallback = null;
  let setInterpreter = null;
  let setScriptPath = null;
  let chosen = null;
  // Shell functions defined in the command (such as the VM guard's `blk()` fail-closed
  // helper) are neither interpreters nor scripts: skip their bodies and calls to them.
  const shellFunctions = new Set();
  let inFunctionBody = false;

  for (const { op, text: seg } of segments) {
    // Do not let a `||` fallback error handler overwrite an already-chosen primary command.
    if (op === '||' && chosen !== null) continue;

    let tokens = tokenizeSegment(seg);
    if (inFunctionBody) {
      if (tokens.includes('}')) inFunctionBody = false;
      continue;
    }
    const fnDef = tokens[0]?.match(/^([A-Za-z_][\w-]*)\(\)$/) ?? (tokens[1] === '()' ? [null, tokens[0]] : null);
    if (fnDef) {
      shellFunctions.add(fnDef[1]);
      inFunctionBody = !tokens.includes('}');
      continue;
    }
    if (shellFunctions.has(tokens[0])) continue;
    while (tokens.length > 0 && SHELL_LEADING_KEYWORDS.has(tokens[0])) {
      tokens = tokens.slice(1);
    }
    while (tokens.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) {
      const eq = tokens[0].indexOf('=');
      const name = tokens[0].slice(0, eq);
      const val = tokens[0].slice(eq + 1);
      // A `||` fallback assignment (`[ -x "$n" ] || n=$(command -v node)`) runs only when
      // the first value is unusable; keep the first value, which is the configured one.
      if (!(op === '||' && name in context.vars)) context.vars[name] = expandTokenVars(val, context);
      tokens = tokens.slice(1);
    }
    if (tokens.length === 0) continue;

    // `set -- <interpreter> [script]` used by aw-memory hook wrappers before `exec "$@"`
    if (tokens[0] === 'set' && tokens[1] === '--' && tokens[2]) {
      const cand = expandTokenVars(tokens[2], context);
      if (isInterpreterToken(cand)) {
        setInterpreter = cand;
        if (tokens[3]) {
          const candScript = expandTokenVars(tokens[3], context);
          if (looksLikePath(candScript)) setScriptPath = resolveMaybeRelative(candScript, resolvedBaseDir);
        }
      }
      continue;
    }

    // Shell test guard `[ -f X ]` or `[ -x X ]`
    if (tokens[0] === '[' || tokens[0] === 'test') {
      if (tokens[1] === '-f' && tokens[2]) {
        const cand = resolveMaybeRelative(expandTokenVars(tokens[2], context), resolvedBaseDir);
        if (cand) testScriptFallback = cand;
      }
      continue;
    }

    let cleanTokens = tokens[0] === 'exec' ? tokens.slice(1) : tokens;
    while (cleanTokens.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(cleanTokens[0])) {
      const eq = cleanTokens[0].indexOf('=');
      context.vars[cleanTokens[0].slice(0, eq)] = expandTokenVars(cleanTokens[0].slice(eq + 1), context);
      cleanTokens = cleanTokens.slice(1);
    }
    if (cleanTokens.length === 0) continue;
    const headRaw = cleanTokens[0];
    const headBase = basename(headRaw);
    if (SHELL_BUILTINS.has(headRaw) || SHELL_BUILTINS.has(headBase)) {
      continue;
    }

    const expanded = cleanTokens.map((t) => expandTokenVars(t, context));
    const head = expanded[0];

    // Never treat unexpanded positional/shell variables like `$@` as a binary path.
    if (!head || head.startsWith('$')) {
      if (setInterpreter) {
        chosen = { interpreter: setInterpreter, scriptPath: setScriptPath };
      }
      continue;
    }

    if (isInterpreterToken(head)) {
      let scriptPath = null;
      for (let i = 1; i < expanded.length; i += 1) {
        const arg = expanded[i];
        if (arg === '-e' || arg === '--eval' || arg === '-c') {
          scriptPath = null;
          break;
        }
        if (arg.startsWith('-')) continue;
        if (looksLikePath(arg)) {
          scriptPath = resolveMaybeRelative(arg, resolvedBaseDir);
          break;
        }
      }
      chosen = { interpreter: head, scriptPath };
      if (tokens[0] === 'exec') break;
    } else if (looksLikePath(head)) {
      chosen = { interpreter: null, scriptPath: resolveMaybeRelative(head, resolvedBaseDir) };
    } else {
      chosen = { interpreter: head, scriptPath: null };
    }
  }

  // Prefer hookCommandBin when aw-memory wrapper used complex shell branching
  const awBin = hookCommandBin(rawCommand);
  if (awBin) {
    const resolvedAwBin = resolveMaybeRelative(expandTokenVars(awBin, context), resolvedBaseDir);
    return {
      interpreter: setInterpreter ?? chosen?.interpreter ?? 'node',
      scriptPath: resolvedAwBin,
      rawCommand,
    };
  }

  return {
    interpreter: chosen?.interpreter ?? setInterpreter ?? null,
    scriptPath: chosen?.scriptPath ?? setScriptPath ?? (!chosen || isInterpreterToken(chosen.interpreter ?? '') ? testScriptFallback : null),
    rawCommand,
  };
}

export function checkPythonVersionRequirement(scriptPath, sourceText = null) {
  if (!scriptPath || !scriptPath.endsWith('.py')) return null;
  let text = sourceText;
  if (text === null) {
    try {
      // Synchronous read is avoided in async flows; callers pass sourceText when already read,
      // but keep a safe fallback if called directly in unit tests.
      return null;
    } catch {
      return null;
    }
  }
  const hasFutureAnnotations = /^\s*from\s+__future__\s+import\s+annotations\b/m.test(text);
  const lines = text.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');

  const runtimeUnion = /\b(?:isinstance|issubclass)\s*\([^)]*\|[^)]*\)/.test(lines);
  if (runtimeUnion) {
    return { minVersion: '3.10.0', reason: 'PEP 604 runtime union type check requires Python >= 3.10' };
  }

  if (!hasFutureAnnotations) {
    const returnUnion = /->\s*[^#\n:]*\b[A-Za-z_][\w.\[\], ]*\s*\|\s*[A-Za-z_][\w.\[\], ]*/.test(lines);
    const paramOrVarUnion = /:\s*(?:None|str|int|float|bool|bytes|list|dict|set|tuple|[A-Z]\w*)(?:\[[^\]]*\])?\s*\|\s*(?:None|str|int|float|bool|bytes|list|dict|set|tuple|[A-Z]\w*)/.test(lines)
      || /:\s*[A-Za-z_][\w.\[\], ]*\|\s*None\b/.test(lines)
      || /:\s*None\s*\|\s*[A-Za-z_][\w.\[\], ]*/.test(lines);
    if (returnUnion || paramOrVarUnion) {
      return { minVersion: '3.10.0', reason: 'PEP 604 union type annotation requires Python >= 3.10' };
    }
  }
  return null;
}

export function checkNodeVersionRequirement(scriptPath, command = '', sourceText = null) {
  const target = `${scriptPath ?? ''} ${command ?? ''}`;
  if (/(?:aw-memory|mnema)/i.test(target)) {
    return { minVersion: '22.5.0', reason: 'aw-memory uses node:sqlite (requires Node >= 22.5.0)' };
  }
  if (typeof sourceText === 'string' && /['"]node:sqlite['"]/.test(sourceText)) {
    return { minVersion: '22.5.0', reason: 'node:sqlite requires Node >= 22.5.0' };
  }
  return null;
}

function parseSemver(raw) {
  const m = String(raw ?? '').match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
}

function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

function resolveExecutableOnPath(cmd, pathEnv = process.env.PATH ?? '') {
  if (!cmd) return null;
  if (cmd.includes('/') || cmd.includes('\\') || /^[A-Za-z]:[\\/]/.test(cmd)) {
    try {
      accessSync(cmd, process.platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK);
      return cmd;
    } catch {
      return null;
    }
  }
  const exts = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : [''];
  for (const dir of String(pathEnv).split(process.platform === 'win32' ? ';' : ':')) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = join(dir, `${cmd}${ext}`);
      try {
        accessSync(candidate, process.platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK);
        return candidate;
      } catch {
        // continue searching PATH
      }
    }
  }
  return null;
}

function getInterpreterVersion(resolvedBin, cache) {
  if (!resolvedBin) return null;
  if (cache.has(resolvedBin)) return cache.get(resolvedBin);

  let selfReal = null;
  let binReal = null;
  try {
    selfReal = realpathSync(process.execPath);
    binReal = realpathSync(resolvedBin);
  } catch {
    // ignore realpath failures
  }
  if (selfReal && binReal && selfReal === binReal) {
    const v = process.version.replace(/^v/, '');
    cache.set(resolvedBin, v);
    return v;
  }

  let version = null;
  try {
    const out = execFileSync(resolvedBin, ['--version'], {
      encoding: 'utf8',
      timeout: 1500,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const parsed = parseSemver(out);
    if (parsed) version = parsed.join('.');
  } catch {
    version = null;
  }
  cache.set(resolvedBin, version);
  return version;
}

async function listJsonFilesIfExists(dir) {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => (
        e.isFile()
        && e.name.endsWith('.json')
        && e.name !== 'aw-added-settings.json'
        && !e.name.includes('.aw-backup-')
        && !e.name.includes('.mnema-backup-')
      ))
      .map((e) => join(dir, e.name))
      .sort();
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return [];
    throw error;
  }
}

async function findClaudeProjectSettings(projectDir) {
  if (!projectDir) return [];
  const dir = join(projectDir, '.claude');
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => (
        e.isFile()
        && /^settings(?:\.[^.]+)?\.json$/.test(e.name)
        && !e.name.includes('.aw-backup-')
        && !e.name.includes('.corrupt-')
      ))
      .map((e) => join(dir, e.name))
      .sort();
  } catch {
    return [];
  }
}

function entryCommand(entry, platform = process.platform) {
  if (!isPlainObject(entry)) return null;
  if (typeof entry.command === 'string') return entry.command;
  if (platform === 'win32') {
    if (typeof entry.powershell === 'string') return entry.powershell;
    if (typeof entry.bash === 'string') return entry.bash;
  } else {
    if (typeof entry.bash === 'string') return entry.bash;
    if (typeof entry.powershell === 'string') return entry.powershell;
  }
  return null;
}

function collectGroupEntries(groups, eventName, bundleName = null) {
  const entries = [];
  if (!Array.isArray(groups)) return entries;
  for (const group of groups) {
    if (!isPlainObject(group)) continue;
    const groupCmd = entryCommand(group);
    if (groupCmd !== null) {
      entries.push({ event: eventName, bundle: bundleName, command: groupCmd });
    }
    if (Array.isArray(group.hooks)) {
      for (const hook of group.hooks) {
        const hookCmd = entryCommand(hook);
        if (hookCmd !== null) {
          entries.push({ event: eventName, bundle: bundleName, command: hookCmd });
        }
      }
    }
  }
  return entries;
}

export async function discoverHookConfigs({
  home,
  env = process.env,
  projectDir,
  claudeSettingsPath,
  codexHooksPath,
  cursorHooksPath,
  antigravityHooksPath,
  copilotDir,
  opencodeDir,
} = {}) {
  const resolvedHome = resolveHome({ home, env });
  const baseDir = projectDir ? resolve(projectDir) : process.cwd();
  const codexHome = resolveEnvDir(env.CODEX_HOME, process.cwd(), join(resolvedHome, '.codex'));
  const geminiDir = resolveEnvDir(env.GEMINI_CONFIG_DIR, process.cwd(), join(resolvedHome, '.gemini', 'config'));

  const targets = [
    {
      app: 'claude',
      scope: 'user',
      path: claudeSettingsPath
        ?? resolveEnvSetting(env, ['MNEMA_USER_SETTINGS', 'AW_USER_SETTINGS'])
        ?? join(resolvedHome, '.claude', 'settings.json'),
      validateEvents: true,
    },
    {
      app: 'codex',
      scope: 'user',
      path: codexHooksPath
        ?? resolveEnvSetting(env, ['MNEMA_CODEX_USER_SETTINGS', 'AW_CODEX_USER_SETTINGS'])
        ?? join(codexHome, 'hooks.json'),
      validateEvents: true,
    },
    {
      app: 'cursor',
      scope: 'user',
      path: cursorHooksPath
        ?? resolveEnvSetting(env, ['MNEMA_CURSOR_USER_SETTINGS', 'AW_CURSOR_USER_SETTINGS', 'CURSOR_HOOKS_PATH'])
        ?? join(resolvedHome, '.cursor', 'hooks.json'),
      validateEvents: true,
    },
    {
      app: 'antigravity',
      scope: 'user',
      path: antigravityHooksPath
        ?? resolveEnvSetting(env, ['MNEMA_ANTIGRAVITY_USER_SETTINGS', 'AW_ANTIGRAVITY_USER_SETTINGS'])
        ?? join(geminiDir, 'hooks.json'),
      validateEvents: true,
    },
  ];

  if (projectDir) {
    for (const p of await findClaudeProjectSettings(baseDir)) {
      targets.push({ app: 'claude', scope: 'project', path: p, validateEvents: true });
    }
    targets.push({ app: 'codex', scope: 'project', path: join(baseDir, '.codex', 'hooks.json'), validateEvents: true });
    targets.push({ app: 'cursor', scope: 'project', path: join(baseDir, '.cursor', 'hooks.json'), validateEvents: true });
    targets.push({ app: 'antigravity', scope: 'project', path: join(baseDir, '.agents', 'hooks.json'), validateEvents: true });
  }

  for (const p of await listJsonFilesIfExists(copilotDir ?? join(resolvedHome, '.copilot', 'hooks'))) {
    targets.push({ app: 'copilot', scope: 'user', path: p, validateEvents: true });
  }
  if (!copilotDir) {
    for (const envKey of ['AW_COPILOT_USER_SETTINGS', 'MNEMA_COPILOT_USER_SETTINGS', 'COPILOT_HOOKS_PATH']) {
      const raw = env[envKey];
      if (typeof raw === 'string' && raw.trim() !== '') {
        targets.push({ app: 'copilot', scope: 'user', path: resolve(process.cwd(), raw.trim()), validateEvents: true });
      }
    }
  }
  if (projectDir) {
    for (const p of await listJsonFilesIfExists(join(baseDir, '.github', 'hooks'))) {
      targets.push({ app: 'copilot', scope: 'project', path: p, validateEvents: true });
    }
  }

  const pick = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
  const explicitHome = pick(home);
  const awHome = pick(env?.AW_HOME);
  const envHome = pick(env?.HOME) ?? pick(env?.USERPROFILE);
  const awHomeDiffers = Boolean(awHome && (!envHome || resolve(awHome) !== resolve(envHome)));
  const opencodeHome = explicitHome ?? (awHomeDiffers ? awHome : undefined);
  const ocUserDir = opencodeDir ? resolve(opencodeDir) : opencodeUserConfigDir(env, opencodeHome);
  for (const name of ['opencode.json', 'opencode.jsonc']) {
    targets.push({ app: 'opencode', scope: 'user', path: join(ocUserDir, name), validateEvents: false, jsonc: true, presenceOnly: true });
    if (projectDir) {
      targets.push({ app: 'opencode', scope: 'project', path: join(baseDir, name), validateEvents: false, jsonc: true, presenceOnly: true });
    }
  }
  const ocPluginTargets = [
    { app: 'opencode', scope: 'user', path: join(ocUserDir, 'plugins', OPENCODE_PLUGIN_DIR_NAME), isPluginDir: true },
  ];
  if (projectDir) {
    ocPluginTargets.push({ app: 'opencode', scope: 'project', path: join(baseDir, '.opencode', 'plugins', OPENCODE_PLUGIN_DIR_NAME), isPluginDir: true });
  }

  const seenPaths = new Set();
  const configs = [];

  for (const target of targets) {
    const resolvedPath = resolve(target.path);
    if (seenPaths.has(resolvedPath)) continue;
    seenPaths.add(resolvedPath);

    const parsed = await readJsonFile(resolvedPath, { jsonc: Boolean(target.jsonc) });
    if (!parsed.exists) continue;

    if (parsed.invalid) {
      configs.push({
        app: target.app,
        scope: target.scope,
        path: resolvedPath,
        valid: false,
        error: parsed.invalid,
        validateEvents: target.validateEvents,
        events: [],
        entries: [],
      });
      continue;
    }

    const doc = parsed.value;
    const addedHooks = await readAddedHooksMap(resolvedPath);
    const entries = [];
    const events = [];

    if (!target.presenceOnly) {
      if (target.app === 'antigravity') {
        for (const [topKey, topVal] of Object.entries(doc)) {
          if (!isPlainObject(topVal)) continue;
          const bundleName = topKey === 'hooks' ? null : topKey;
          for (const [eventName, groups] of Object.entries(topVal)) {
            events.push(eventName);
            entries.push(...collectGroupEntries(groups, eventName, bundleName));
          }
        }
      } else if (target.app === 'copilot') {
        if (isPlainObject(doc.hooks)) {
          for (const [eventName, groups] of Object.entries(doc.hooks)) {
            events.push(eventName);
            entries.push(...collectGroupEntries(groups, eventName, null));
          }
        }
        for (const [topKey, topVal] of Object.entries(doc)) {
          if (Array.isArray(topVal)) {
            events.push(topKey);
            entries.push(...collectGroupEntries(topVal, topKey, null));
          }
        }
      } else {
        if (isPlainObject(doc.hooks)) {
          for (const [eventName, groups] of Object.entries(doc.hooks)) {
            events.push(eventName);
            entries.push(...collectGroupEntries(groups, eventName, null));
          }
        }
        if (target.app === 'claude' && isPlainObject(doc.statusLine) && typeof doc.statusLine.command === 'string') {
          entries.push({ event: 'statusLine', bundle: null, command: doc.statusLine.command, statusLine: true });
        }
      }
    }

    configs.push({
      app: target.app,
      scope: target.scope,
      path: resolvedPath,
      valid: true,
      validateEvents: target.validateEvents,
      events,
      entries: entries.map((e) => ({
        ...e,
        awOwned: e.statusLine ? false : isAwOwnedCommand(e.command, addedHooks),
      })),
    });
  }

  for (const ocPlugin of ocPluginTargets) {
    const resolvedPath = resolve(ocPlugin.path);
    if (seenPaths.has(resolvedPath)) continue;
    let dirExists = false;
    try {
      dirExists = (await stat(resolvedPath)).isDirectory();
    } catch {
      dirExists = false;
    }
    if (!dirExists) continue;
    seenPaths.add(resolvedPath);
    configs.push({
      app: 'opencode',
      scope: ocPlugin.scope,
      path: resolvedPath,
      valid: true,
      validateEvents: false,
      isPluginDir: true,
      events: [],
      entries: [],
    });
  }

  return configs;
}

function normalizeCommandForMatch(command) {
  return String(command ?? '').trim().replace(/\s+/g, ' ');
}

function matchesConfiguredCommand(command, configuredCommands) {
  if (!command || configuredCommands.size === 0) return false;
  const norm = normalizeCommandForMatch(command);
  if (configuredCommands.has(command) || configuredCommands.has(norm)) return true;
  for (const cfg of configuredCommands) {
    if (normalizeCommandForMatch(cfg) === norm) return true;
  }
  return false;
}

async function collectJsonlFiles(dir, depth = 0, out = []) {
  if (depth > 3) return out;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectJsonlFiles(full, depth + 1, out);
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      try {
        const st = await stat(full);
        out.push({ path: full, mtimeMs: st.mtimeMs, size: st.size });
      } catch {
        // ignore vanished file
      }
    }
  }
  return out;
}

async function readTailUtf8(filePath, size, maxBytes) {
  const offset = Math.max(0, size - maxBytes);
  const length = size - offset;
  if (length <= 0) return '';
  const fh = await open(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(length);
    const { bytesRead } = await fh.read(buf, 0, length, offset);
    let text = buf.subarray(0, bytesRead).toString('utf8');
    if (offset > 0) {
      const nl = text.indexOf('\n');
      text = nl === -1 ? '' : text.slice(nl + 1);
    }
    return text;
  } finally {
    await fh.close();
  }
}

export async function scanClaudeTranscriptErrors({
  claudeProjectsDir,
  maxFiles = 20,
  maxBytesPerFile = 262144,
  timeBudgetMs = 1000,
  configuredCommands = new Set(),
} = {}) {
  if (!claudeProjectsDir) return [];
  const startMs = Date.now();
  const files = await collectJsonlFiles(claudeProjectsDir);
  if (files.length === 0) return [];

  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const recent = files.slice(0, maxFiles);
  const counts = new Map();

  for (const file of recent) {
    if (Date.now() - startMs >= timeBudgetMs) break;
    let tail;
    try {
      tail = await readTailUtf8(file.path, file.size, maxBytesPerFile);
    } catch {
      continue;
    }
    for (const line of tail.split('\n')) {
      if (!line.includes('hook_non_blocking_error')) continue;
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }
      const src = obj?.attachment?.type === 'hook_non_blocking_error'
        ? obj.attachment
        : (obj?.data?.type === 'hook_non_blocking_error' ? obj.data : obj);
      const isHookErr = obj?.subtype === 'hook_non_blocking_error'
        || obj?.type === 'hook_non_blocking_error'
        || src?.type === 'hook_non_blocking_error';
      if (!isHookErr) continue;

      const command = String(src.command ?? src.hookCommand ?? src.hook_command ?? '').trim();
      const hookEvent = String(
        src.hookEvent
        ?? src.hook_event_name
        ?? (typeof src.hookName === 'string' ? src.hookName.split(':')[0] : '')
        ?? '',
      ).trim();

      if (!command && !hookEvent) continue;
      const key = `${hookEvent}\0${command}`;
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        const configured = matchesConfiguredCommand(command, configuredCommands);
        counts.set(key, {
          command,
          hookEvent,
          count: 1,
          configured,
          active: configured,
        });
      }
    }
  }

  return Array.from(counts.values()).sort((a, b) => b.count - a.count || a.command.localeCompare(b.command));
}

async function fileExistsRegular(path) {
  try {
    const st = await stat(path);
    return st.isFile();
  } catch {
    return false;
  }
}

async function validateOpenCodePluginConfig(cfg, { pathEnv, versionCache, issues }) {
  const pluginDir = cfg.path;
  const pkgPath = join(pluginDir, 'package.json');
  const idxPath = join(pluginDir, 'index.mjs');
  const rtkPath = join(pluginDir, OPENCODE_RTK_CONFIG_FILENAME);

  const pkg = await readJsonFile(pkgPath);
  let idxText = null;
  let idxReadError = null;
  try {
    idxText = await readFile(idxPath, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') idxReadError = error.message;
  }

  const dirEntries = await readdir(pluginDir).catch(() => []);
  if (pkg.exists || idxText !== null || idxReadError !== null || (cfg.isPluginDir && dirEntries.length === 0)) {
    if (!pkg.exists) {
      issues.push({
        code: 'invalid_json',
        severity: 'error',
        app: 'opencode',
        path: pkgPath,
        event: null,
        command: '',
        awOwned: true,
        message: `OpenCode plugin is missing package.json at ${pkgPath}`,
        details: { error: 'missing package.json' },
      });
    } else if (pkg.invalid) {
      issues.push({
        code: 'invalid_json',
        severity: 'error',
        app: 'opencode',
        path: pkgPath,
        event: null,
        command: '',
        awOwned: true,
        message: `OpenCode plugin package.json is invalid JSON: ${pkg.invalid}`,
        details: { error: pkg.invalid },
      });
    } else if (
      pkg.value.type !== 'module'
      || pkg.value.exports?.['.'] !== './index.mjs'
      || pkg.value.exports?.['./server'] !== './index.mjs'
    ) {
      issues.push({
        code: 'invalid_json',
        severity: 'error',
        app: 'opencode',
        path: pkgPath,
        event: null,
        command: '',
        awOwned: true,
        message: `OpenCode plugin package.json missing type/exports for ./index.mjs in ${pkgPath}`,
        details: { error: 'invalid package.json exports' },
      });
    }

    if (idxText === null) {
      issues.push({
        code: 'missing_script',
        severity: 'error',
        app: 'opencode',
        path: idxPath,
        event: null,
        command: '',
        awOwned: true,
        message: idxReadError ? `Cannot read OpenCode plugin "${idxPath}": ${idxReadError}` : `Missing OpenCode plugin script "${idxPath}"`,
        details: { scriptPath: idxPath },
      });
    } else {
      const isUserPlugin = /const\s+IS_USER_PLUGIN\s*=\s*true\b/.test(idxText)
        || idxText.includes(OPENCODE_USER_HOOK_MARKER);
      if (!/define\(\s*\{\s*id\s*:/.test(idxText)) {
        issues.push({
          code: 'missing_script',
          severity: 'error',
          app: 'opencode',
          path: idxPath,
          event: null,
          command: '',
          awOwned: true,
          message: `OpenCode plugin "${idxPath}" is missing define({ id: ... })`,
          details: { scriptPath: idxPath },
        });
      }

      let nodeBin = null;
      let cliBin = null;
      const nodeMatch = idxText.match(/const\s+NODE_BIN\s*=\s*("(?:[^"\\]|\\.)*")/);
      const cliMatch = idxText.match(/const\s+CLI_BIN\s*=\s*("(?:[^"\\]|\\.)*")/);
      if (nodeMatch) {
        try { nodeBin = JSON.parse(nodeMatch[1]) || null; } catch {}
      }
      if (cliMatch) {
        try { cliBin = JSON.parse(cliMatch[1]) || null; } catch {}
      }

      if ((isUserPlugin && !cliBin) || (cliBin && !(await fileExistsRegular(cliBin)))) {
        issues.push({
          code: 'missing_script',
          severity: 'error',
          app: 'opencode',
          path: idxPath,
          event: null,
          command: cliBin ?? '',
          awOwned: true,
          message: `Missing OpenCode plugin CLI "${cliBin || ''}" in ${idxPath}`,
          details: { scriptPath: cliBin || idxPath, interpreter: nodeBin },
        });
      }

      const isCellarNode = (p) => typeof p === 'string' && CELLAR_NODE_RE.test(p);
      if (isUserPlugin && !nodeBin) {
        issues.push({
          code: 'missing_interpreter',
          severity: 'error',
          app: 'opencode',
          path: idxPath,
          event: null,
          command: 'NODE_BIN',
          awOwned: true,
          message: `Missing NODE_BIN in OpenCode plugin ${idxPath}`,
          details: { runtime: 'node', interpreter: 'node', minVersion: '22.5.0', scriptPath: idxPath },
        });
      } else if (nodeBin) {
        const resolvedBin = resolveExecutableOnPath(nodeBin, pathEnv);
        if (!resolvedBin || isCellarNode(nodeBin)) {
          issues.push({
            code: 'missing_interpreter',
            severity: 'error',
            app: 'opencode',
            path: idxPath,
            event: null,
            command: nodeBin,
            awOwned: true,
            message: isCellarNode(nodeBin)
              ? `OpenCode plugin "${idxPath}" uses fragile Homebrew Cellar Node path "${nodeBin}"`
              : `Missing Node interpreter "${nodeBin}" for OpenCode plugin ${idxPath}`,
            details: {
              runtime: 'node',
              interpreter: nodeBin,
              minVersion: '22.5.0',
              ...(isCellarNode(nodeBin) ? { cellarPath: true } : {}),
              scriptPath: idxPath,
            },
          });
        } else {
          const actual = getInterpreterVersion(resolvedBin, versionCache);
          if (actual && compareSemver(actual, '22.5.0') < 0) {
            issues.push({
              code: 'interpreter_too_old',
              severity: 'error',
              app: 'opencode',
              path: idxPath,
              event: null,
              command: nodeBin,
              awOwned: true,
              message: `Node ${actual} at "${resolvedBin}" is older than required 22.5.0 for OpenCode plugin ${idxPath}`,
              details: {
                runtime: 'node',
                interpreter: nodeBin,
                resolvedBin,
                actualVersion: actual,
                minVersion: '22.5.0',
                scriptPath: idxPath,
              },
            });
          }
        }
      }
    }
  }

  const rtkJson = await readJsonFile(rtkPath);
  if (rtkJson.exists) {
    if (rtkJson.invalid) {
      issues.push({
        code: 'invalid_json',
        severity: 'error',
        app: 'opencode',
        path: rtkPath,
        event: null,
        command: '',
        awOwned: true,
        message: `OpenCode RTK config ${rtkPath} is invalid JSON: ${rtkJson.invalid}`,
        details: { error: rtkJson.invalid },
      });
    } else if (rtkJson.value.enabled === true && rtkJson.value.marker === RTK_MARKER) {
      if (!resolveExecutableOnPath('rtk', pathEnv)) {
        issues.push({
          code: 'missing_interpreter',
          severity: 'error',
          app: 'opencode',
          path: rtkPath,
          event: null,
          command: 'rtk',
          awOwned: true,
          message: `Missing interpreter/command "rtk" for OpenCode RTK config ${rtkPath}`,
          details: { interpreter: 'rtk', scriptPath: null },
        });
      }
    }
  }
}

export async function runHookHealth(options = {}) {
  const home = resolveHome(options);
  const env = options.env ?? process.env;
  const projectDir = options.projectDir ? resolve(options.projectDir) : process.cwd();
  const timeBudgetMs = options.timeBudgetMs ?? 2000;
  const startMs = Date.now();

  const configs = await discoverHookConfigs({ ...options, home, env, projectDir });
  const issues = [];
  const notices = [];
  const configuredCommands = new Set();
  const versionCache = new Map();
  const pathEnv = env.PATH ?? process.env.PATH ?? '';

  for (const cfg of configs) {
    if (cfg.isPluginDir) {
      await validateOpenCodePluginConfig(cfg, { pathEnv, versionCache, issues });
      continue;
    }

    if (!cfg.valid) {
      issues.push({
        code: 'invalid_json',
        severity: 'error',
        app: cfg.app,
        path: cfg.path,
        event: null,
        command: '',
        awOwned: false,
        message: `${cfg.app} config ${cfg.path} is invalid JSON: ${cfg.error}`,
        details: { error: cfg.error },
      });
      continue;
    }

    if (cfg.validateEvents && VALID_EVENTS[cfg.app]) {
      for (const eventName of cfg.events) {
        if (!VALID_EVENTS[cfg.app].has(eventName)) {
          issues.push({
            code: 'invalid_event',
            severity: 'error',
            app: cfg.app,
            path: cfg.path,
            event: eventName,
            command: '',
            awOwned: false,
            message: `${cfg.app} hook uses unknown event "${eventName}" in ${cfg.path}`,
            details: { event: eventName },
          });
        }
      }
    }

    for (const entry of cfg.entries) {
      if (cfg.app === 'claude' && !entry.statusLine) configuredCommands.add(entry.command);
      if (isUnguardedExternalRtkCommand(entry.command)) {
        notices.push({
          code: 'unguarded_external_rtk_hook',
          severity: 'notice',
          app: cfg.app,
          path: cfg.path,
          event: entry.event,
          command: entry.command,
          awOwned: false,
          message: `External rtk hook in ${cfg.app} (${cfg.path}) has no PATH/binary guard; guard it (e.g. "command -v rtk >/dev/null 2>&1 && ...") so missing rtk will not break hook calls.`,
        });
      }
      const entryBaseDir = (cfg.app === 'antigravity' && cfg.scope === 'project')
        ? dirname(cfg.path)
        : projectDir;
      const parsed = parseHookCommand(entry.command, { home, projectDir, baseDir: entryBaseDir, env });
      let scriptExists = false;
      let scriptSource = null;

      if (parsed.scriptPath) {
        scriptExists = await fileExistsRegular(parsed.scriptPath);
        if (!scriptExists) {
          issues.push({
            code: 'missing_script',
            severity: 'error',
            app: cfg.app,
            path: cfg.path,
            event: entry.event,
            command: entry.command,
            awOwned: entry.awOwned,
            message: `Missing hook script "${parsed.scriptPath}" for ${cfg.app} ${entry.event}`,
            details: { scriptPath: parsed.scriptPath, interpreter: parsed.interpreter },
          });
          continue;
        }
        try {
          scriptSource = await readFile(parsed.scriptPath, 'utf8');
        } catch {
          scriptSource = null;
        }
      }

      if (parsed.interpreter) {
        const resolvedBin = resolveExecutableOnPath(parsed.interpreter, pathEnv);
        if (!resolvedBin) {
          issues.push({
            code: 'missing_interpreter',
            severity: 'error',
            app: cfg.app,
            path: cfg.path,
            event: entry.event,
            command: entry.command,
            awOwned: entry.awOwned,
            message: `Missing interpreter/command "${parsed.interpreter}" for ${cfg.app} ${entry.event}`,
            details: { interpreter: parsed.interpreter, scriptPath: parsed.scriptPath },
          });
          continue;
        }

        const interpBase = basename(parsed.interpreter).toLowerCase().replace(/\.exe$/, '');
        if (interpBase.startsWith('python')) {
          const req = checkPythonVersionRequirement(parsed.scriptPath, scriptSource);
          if (req) {
            const actual = getInterpreterVersion(resolvedBin, versionCache);
            if (actual && compareSemver(actual, req.minVersion) < 0) {
              issues.push({
                code: 'interpreter_too_old',
                severity: 'error',
                app: cfg.app,
                path: cfg.path,
                event: entry.event,
                command: entry.command,
                awOwned: entry.awOwned,
                message: `Python ${actual} at "${resolvedBin}" is older than required ${req.minVersion} for ${parsed.scriptPath}`,
                details: {
                  runtime: 'python',
                  interpreter: parsed.interpreter,
                  resolvedBin,
                  actualVersion: actual,
                  minVersion: req.minVersion,
                  reason: req.reason,
                  scriptPath: parsed.scriptPath,
                },
              });
            }
          }
        } else if (interpBase === 'node' || interpBase === 'nodejs') {
          const req = checkNodeVersionRequirement(parsed.scriptPath, entry.command, scriptSource);
          if (req) {
            const actual = getInterpreterVersion(resolvedBin, versionCache);
            if (actual && compareSemver(actual, req.minVersion) < 0) {
              issues.push({
                code: 'interpreter_too_old',
                severity: 'error',
                app: cfg.app,
                path: cfg.path,
                event: entry.event,
                command: entry.command,
                awOwned: entry.awOwned,
                message: `Node ${actual} at "${resolvedBin}" is older than required ${req.minVersion} for ${parsed.scriptPath ?? entry.command}`,
                details: {
                  runtime: 'node',
                  interpreter: parsed.interpreter,
                  resolvedBin,
                  actualVersion: actual,
                  minVersion: req.minVersion,
                  reason: req.reason,
                  scriptPath: parsed.scriptPath,
                },
              });
            }
          }
        }
      }
    }
  }

  const remainingBudget = Math.max(100, timeBudgetMs - (Date.now() - startMs));
  const claudeProjectsDir = options.claudeProjectsDir ?? join(home, '.claude', 'projects');
  const transcriptErrors = await scanClaudeTranscriptErrors({
    claudeProjectsDir,
    timeBudgetMs: Math.min(1000, remainingBudget),
    configuredCommands,
  });
  const activeTranscriptErrors = transcriptErrors.filter((item) => item.active);
  const healthy = issues.length === 0 && activeTranscriptErrors.length === 0;
  const claudeAutoMemoryNotice = await detectClaudeAutoMemoryNotice(home, options.claudeSettingsPath);
  if (claudeAutoMemoryNotice) notices.push(claudeAutoMemoryNotice);
  const psBudget = Math.max(100, timeBudgetMs - (Date.now() - startMs));
  const idleWorkerProcesses = detectIdleWorkerProcesses({
    platform: options.platform ?? process.platform,
    psRunner: options.psRunner ?? null,
    env,
    timeBudgetMs: Math.min(1000, psBudget),
  });
  if (idleWorkerProcesses.length > 0) {
    const totalMb = idleWorkerProcesses.reduce((sum, proc) => sum + proc.rssMb, 0);
    const apps = [...new Set(idleWorkerProcesses.map((proc) => proc.app))].sort();
    notices.push({
      code: 'idle_worker_processes',
      severity: 'notice',
      app: apps.join(','),
      path: null,
      awOwned: false,
      count: idleWorkerProcesses.length,
      processes: idleWorkerProcesses,
      message: `${idleWorkerProcesses.length} idle agent worker process(es) (${apps.join(', ')}) running >2h and >150 MB (~${totalMb} MB total); inspect with ps or stop unused sessions manually.`,
    });
  }

  return {
    healthy,
    checkedAt: new Date().toISOString(),
    summary: {
      configsChecked: configs.length,
      issueCount: issues.length,
      noticeCount: notices.length,
      transcriptErrorCount: transcriptErrors.length,
      activeTranscriptErrorCount: activeTranscriptErrors.length,
      idleWorkerProcessCount: idleWorkerProcesses.length,
    },
    configs,
    issues,
    notices,
    transcriptErrors,
    activeTranscriptErrors,
    idleWorkerProcesses,
  };
}

const IDLE_WORKER_MIN_SECONDS = 7200; // > 2h
const IDLE_WORKER_MIN_RSS_KB = 153600; // > 150 MB
// Agent CLIs whose long-lived, memory-heavy processes are worth a notice, by
// the program name `ps args` shows (argv0). Several ship under another name or
// behind a wrapper: `opencode` runs `opencode-cli`, `agy` runs `antigravity`,
// `cursor-agent` runs node with `exec -a` (argv0 stays cursor-agent), and the
// terminal `codex` runs the binary inside ChatGPT.app. Matching argv0, not the
// image name (`comm`, which is `node` for cursor-agent on Linux), covers them all.
const IDLE_WORKER_APPS = new Map([
  ['claude', 'claude'],
  ['codex', 'codex'],
  ['cursor-agent', 'cursor-agent'],
  ['copilot', 'copilot'],
  ['opencode', 'opencode'],
  ['opencode-cli', 'opencode'],
  ['agy', 'agy'],
  ['antigravity', 'agy'],
]);
// Desktop apps keep their own long-running service copies of these CLIs (the
// ChatGPT app's `codex app-server`, the OpenCode app's `opencode-cli serve`);
// those are services, not idle workers.
const DESKTOP_SERVICE_SUBCOMMANDS = new Set(['app-server', 'serve']);

// Returns the worker app for a `ps args` line, or null. argv0 is the text
// before the program name: either one token with no spaces, or an absolute
// path (which may contain spaces, as in "Application Support"). Arguments
// that only mention a CLI (`grep claude`, `vim notes/claude`) do not count.
export function classifyWorkerCommand(args) {
  const head = String(args).split(/\s-/)[0];
  const match = /(?:^|\/)(claude|codex|cursor-agent|copilot|opencode-cli|opencode|agy|antigravity)(?=\s|$)/.exec(head);
  if (!match) return null;
  const prefix = head.slice(0, match.index + (match[0].startsWith('/') ? 1 : 0));
  // A space is allowed only inside a directory name of an absolute path; a
  // space followed by `/` starts a second word (`/usr/bin/vim /tmp/claude`,
  // `/bin/bash ~/.local/bin/claude`), so the CLI is only an argument there.
  if (/\s/.test(prefix) && (!prefix.startsWith('/') || /\s[/~]/.test(prefix))) return null;
  // Electron helpers (renderer, GPU, utility) of a desktop app share its binary.
  if (/(?:^|\s)--type=/.test(args)) return null;
  const app = IDLE_WORKER_APPS.get(match[1]);
  const subcommand = head.slice(match.index + match[0].length).trim().split(/\s+/)[0];
  if (app !== 'claude' && DESKTOP_SERVICE_SUBCOMMANDS.has(subcommand)) return null;
  return app;
}

export function parsePsElapsedSeconds(etime) {
  if (typeof etime !== 'string') return null;
  const raw = etime.trim();
  if (!raw) return null;
  if (raw.includes('-')) {
    const dayMatch = /^(\d+)-(\d{1,2}):(\d{2}):(\d{2})$/.exec(raw);
    if (!dayMatch) return null;
    const days = Number(dayMatch[1]);
    const hours = Number(dayMatch[2]);
    const minutes = Number(dayMatch[3]);
    const seconds = Number(dayMatch[4]);
    if (hours >= 24 || minutes >= 60 || seconds >= 60) return null;
    return (((days * 24 + hours) * 60 + minutes) * 60) + seconds;
  }
  const hmsMatch = /^(\d+):(\d{2}):(\d{2})$/.exec(raw);
  if (hmsMatch) {
    const hours = Number(hmsMatch[1]);
    const minutes = Number(hmsMatch[2]);
    const seconds = Number(hmsMatch[3]);
    if (minutes >= 60 || seconds >= 60) return null;
    return ((hours * 60 + minutes) * 60) + seconds;
  }
  const msMatch = /^(\d+):(\d{2})$/.exec(raw);
  if (msMatch) {
    const minutes = Number(msMatch[1]);
    const seconds = Number(msMatch[2]);
    if (seconds >= 60) return null;
    return (minutes * 60) + seconds;
  }
  return null;
}

export function detectIdleWorkerProcesses({
  platform = process.platform,
  psRunner = null,
  env = process.env,
  timeBudgetMs = 1000,
} = {}) {
  if (platform === 'win32') return [];

  const timeoutMs = Math.max(100, Math.min(1000, Number.isFinite(timeBudgetMs) ? timeBudgetMs : 1000));
  let result;
  try {
    if (typeof psRunner === 'function') {
      result = psRunner({ platform, env, timeBudgetMs });
    } else {
      const args = typeof process.getuid === 'function'
        ? ['-u', String(process.getuid()), '-o', 'pid=,ppid=,etime=,rss=,args=']
        : ['-axo', 'pid=,ppid=,etime=,rss=,args='];
      result = spawnSync('ps', args, {
        encoding: 'utf8',
        timeout: timeoutMs,
        env,
      });
    }
  } catch {
    return [];
  }

  let stdout = '';
  if (typeof result === 'string') {
    stdout = result;
  } else if (isPlainObject(result)) {
    if (result.error || result.signal) return [];
    if ('status' in result && result.status !== undefined && result.status !== 0) return [];
    if (typeof result.stdout !== 'string') return [];
    stdout = result.stdout;
  } else {
    return [];
  }

  const matches = [];
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (!match) continue;
    const pid = Number(match[1]);
    const ppid = Number(match[2]);
    const etime = match[3];
    const rssKb = Number(match[4]);
    const command = match[5];
    if (!Number.isSafeInteger(pid) || pid <= 0 || !Number.isSafeInteger(ppid) || ppid < 0 || !Number.isSafeInteger(rssKb)) {
      continue;
    }
    const app = classifyWorkerCommand(command);
    if (!app) continue;
    const elapsedSeconds = parsePsElapsedSeconds(etime);
    if (elapsedSeconds === null || elapsedSeconds <= IDLE_WORKER_MIN_SECONDS) continue;
    if (rssKb <= IDLE_WORKER_MIN_RSS_KB) continue;

    matches.push({
      pid,
      ppid,
      etime,
      elapsedSeconds,
      rssKb,
      rssMb: Math.round(rssKb / 1024),
      app,
      command,
    });
  }

  matches.sort((a, b) => (b.rssKb - a.rssKb) || (a.pid - b.pid));
  return matches;
}

const EXTERNAL_RTK_GUARD_RE =
  /(?:\b(?:command\s+-v|which|type|where|Get-Command)\s+['"]?(?:[^\s;|&'"]*[/\\])?rtk(?:\.exe)?['"]?(?=\s|$|[;|&)])|\btest\s+-[xf]\s+|(?:^|\s)\[\[?\s+-[xf]\s+)/i;

function isUnguardedExternalRtkCommand(command) {
  if (typeof command !== 'string' || !command) return false;
  if (isAwRtkHookCommand(command) || !isAnyRtkHookCommand(command)) return false;
  return !EXTERNAL_RTK_GUARD_RE.test(command);
}

async function detectClaudeAutoMemoryNotice(home, claudeSettingsPath = null) {
  const claudeDir = join(home, '.claude');
  let dirExists = false;
  try {
    dirExists = (await stat(claudeDir)).isDirectory();
  } catch {
    return null;
  }
  if (!dirExists) return null;

  const settingsPath = claudeSettingsPath ? resolve(claudeSettingsPath) : join(claudeDir, 'settings.json');
  const parsed = await readJsonFile(settingsPath);
  if (parsed.exists && parsed.invalid) return null;
  if (parsed.exists && parsed.value.autoMemoryEnabled === false) return null;

  return {
    code: 'claude_auto_memory_enabled',
    severity: 'notice',
    app: 'claude',
    path: settingsPath,
    awOwned: false,
    message: 'Claude Code private auto-memory is enabled; run the AW installer with --claude-auto-memory off to import notes and disable it.',
  };
}

function findCandidateInterpreter(runtime, minVersion, { env = process.env } = {}) {
  const pathEnv = env.PATH ?? process.env.PATH ?? '';
  const versionCache = new Map();
  const candidates = runtime === 'python'
    ? ['python3.13', 'python3.12', 'python3.11', 'python3.10', 'python3']
    : [...new Set([stableNodePath({ env }), 'node', '/opt/homebrew/bin/node', '/usr/local/bin/node', process.execPath].filter(Boolean))];

  for (const cand of candidates) {
    const resolved = resolveExecutableOnPath(cand, pathEnv);
    if (!resolved) continue;
    const version = getInterpreterVersion(resolved, versionCache);
    if (version && compareSemver(version, minVersion) >= 0) {
      return { candidate: cand, resolved, version };
    }
  }
  return null;
}

function rewriteInterpreterInCommand(command, oldInterpreter, newInterpreter) {
  const escapedOld = oldInterpreter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const quoted = newInterpreter.includes(' ') ? `"${newInterpreter}"` : newInterpreter;
  // Replace `set -- <old>` (used by aw-memory wrappers), quoted `<old>`, `exec <old>`, or leading `<old>`.
  let updated = command.replace(new RegExp(`\\bset\\s+--\\s+${escapedOld}\\b`, 'g'), `set -- ${quoted}`);
  if (updated !== command) return updated;
  updated = command.replace(new RegExp(`(['"])${escapedOld}\\1`, 'g'), quoted);
  if (updated !== command) return updated;
  updated = command.replace(new RegExp(`\\bexec\\s+${escapedOld}\\b`), `exec ${quoted}`);
  if (updated !== command) return updated;
  return command.replace(new RegExp(`(^|[;&|]\\s*)${escapedOld}(?=\\s|$)`), `$1${quoted}`);
}

function mutateConfigCommand(doc, app, oldCommand, newCommandOrNull) {
  let changed = false;
  const matchesEntry = (obj) => isPlainObject(obj) && (
    obj.command === oldCommand || obj.bash === oldCommand || obj.powershell === oldCommand
  );
  const rewriteEntry = (obj) => {
    const next = { ...obj };
    if (obj.command === oldCommand) next.command = newCommandOrNull;
    if (obj.bash === oldCommand) next.bash = newCommandOrNull;
    if (obj.powershell === oldCommand) next.powershell = newCommandOrNull;
    return next;
  };
  const updateList = (groups) => {
    if (!Array.isArray(groups)) return groups;
    const nextGroups = [];
    for (const group of groups) {
      if (!isPlainObject(group)) {
        nextGroups.push(group);
        continue;
      }
      if (matchesEntry(group)) {
        changed = true;
        if (newCommandOrNull !== null) nextGroups.push(rewriteEntry(group));
        continue;
      }
      if (Array.isArray(group.hooks)) {
        const nextHooks = [];
        for (const hook of group.hooks) {
          if (matchesEntry(hook)) {
            changed = true;
            if (newCommandOrNull !== null) nextHooks.push(rewriteEntry(hook));
          } else {
            nextHooks.push(hook);
          }
        }
        if (nextHooks.length > 0) nextGroups.push({ ...group, hooks: nextHooks });
        continue;
      }
      nextGroups.push(group);
    }
    return nextGroups;
  };

  if (app === 'antigravity') {
    for (const [topKey, topVal] of Object.entries(doc)) {
      if (!isPlainObject(topVal)) continue;
      for (const [ev, groups] of Object.entries(topVal)) {
        const nextGroups = updateList(groups);
        if (nextGroups.length > 0) topVal[ev] = nextGroups;
        else delete topVal[ev];
      }
      if (Object.keys(topVal).length === 0) delete doc[topKey];
    }
  } else {
    if (isPlainObject(doc.hooks)) {
      for (const [ev, groups] of Object.entries(doc.hooks)) {
        const nextGroups = updateList(groups);
        if (nextGroups.length > 0) doc.hooks[ev] = nextGroups;
        else delete doc.hooks[ev];
      }
      if (Object.keys(doc.hooks).length === 0) delete doc.hooks;
    }
    if (app === 'copilot') {
      for (const [ev, groups] of Object.entries(doc)) {
        if (!Array.isArray(groups)) continue;
        const nextGroups = updateList(groups);
        if (nextGroups.length > 0) doc[ev] = nextGroups;
        else delete doc[ev];
      }
    }
  }

  return changed;
}

async function atomicWriteJsonWithBackup(filePath, obj, stamp) {
  const backupPath = `${filePath}.aw-backup-${stamp}`;
  await copyFile(filePath, backupPath);
  const tmpPath = `${filePath}.aw-tmp-${process.pid}`;
  await writeFile(tmpPath, `${JSON.stringify(obj, null, 2)}\n`, 'utf8');
  await rename(tmpPath, filePath);
  return backupPath;
}

async function cleanAddedSettingsForRemovedCommand(configPath, removedCommand) {
  const trackPath = addedSettingsPath(configPath);
  let text;
  try {
    text = await readFile(trackPath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  let doc;
  try {
    doc = parseAddedSettingsDoc(text, trackPath);
  } catch {
    return;
  }
  if (!isPlainObject(doc.hooks)) return;
  let nextDoc = doc;
  let modified = false;
  for (const [key, entry] of Object.entries(doc.hooks)) {
    if (isPlainObject(entry) && (entry.command === removedCommand || (entry.marker && removedCommand.includes(entry.marker)))) {
      nextDoc = removeAddedHook(nextDoc, key);
      modified = true;
    }
  }
  if (!modified) return;
  if (Object.keys(nextDoc).length === 0) {
    await rm(trackPath, { force: true });
  } else {
    const tmpPath = `${trackPath}.aw-tmp-${process.pid}`;
    await writeFile(tmpPath, `${JSON.stringify(nextDoc, null, 2)}\n`, 'utf8');
    await rename(tmpPath, trackPath);
  }
}

export async function applySafeFixes(report, options = {}) {
  const fixed = [];
  const skipped = [];
  const backups = [];
  const env = options.env ?? process.env;
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');

  const issuesByPath = new Map();
  for (const issue of report.issues) {
    if (!issue.awOwned) {
      skipped.push({ issue, reason: 'not AW-owned' });
      continue;
    }
    if (!['interpreter_too_old', 'missing_interpreter', 'missing_script'].includes(issue.code)) {
      skipped.push({ issue, reason: `no safe auto-fix for ${issue.code}` });
      continue;
    }
    const list = issuesByPath.get(issue.path) ?? [];
    list.push(issue);
    issuesByPath.set(issue.path, list);
  }

  for (const [filePath, fileIssues] of issuesByPath.entries()) {
    if (fileIssues.some((issue) => issue.app === 'opencode' && basename(issue.path) === 'index.mjs')) {
      let idxText = null;
      try {
        idxText = await readFile(filePath, 'utf8');
      } catch {
        for (const issue of fileIssues) skipped.push({ issue, reason: 'OpenCode index.mjs unreadable' });
        continue;
      }
      const isAwPlugin = idxText.includes(OPENCODE_USER_HOOK_MARKER) || idxText.includes(OPENCODE_PROJECT_HOOK_MARKER);
      if (!isAwPlugin) {
        for (const issue of fileIssues) skipped.push({ issue, reason: 'not AW-owned' });
        continue;
      }
      let nextIdxText = idxText;
      let fileChanged = false;
      for (const issue of fileIssues) {
        if (!['interpreter_too_old', 'missing_interpreter'].includes(issue.code)) {
          skipped.push({ issue, reason: `no safe auto-fix for ${issue.code}` });
          continue;
        }
        const minVersion = issue.details?.minVersion ?? '22.5.0';
        const found = findCandidateInterpreter('node', minVersion, { env });
        if (!found) {
          skipped.push({ issue, reason: `no node >= ${minVersion} found on PATH` });
          continue;
        }
        if (issue.details?.cellarPath && CELLAR_NODE_RE.test(found.resolved)) {
          skipped.push({ issue, reason: 'no non-Cellar node found on PATH' });
          continue;
        }
        const replaced = nextIdxText.replace(
          /^(const\s+NODE_BIN\s*=\s*)("(?:[^"\\]|\\.)*")(\s*;?)$/m,
          (_, prefix, _old, suffix) => `${prefix}${JSON.stringify(found.resolved)}${suffix}`,
        );
        if (replaced === nextIdxText) {
          skipped.push({ issue, reason: 'could not rewrite NODE_BIN in index.mjs' });
          continue;
        }
        nextIdxText = replaced;
        fileChanged = true;
        fixed.push({
          code: issue.code,
          path: filePath,
          action: 'pinned_interpreter',
          interpreter: found.resolved,
          version: found.version,
        });
      }
      if (fileChanged) {
        const pluginDir = dirname(filePath);
        const pluginsParent = dirname(pluginDir);
        const backupPath = join(pluginsParent, `${basename(pluginDir)}-index.mjs.aw-backup-${stamp}`);
        await copyFile(filePath, backupPath);
        backups.push(backupPath);
        const tmpPath = join(pluginsParent, `.${basename(pluginDir)}-index.mjs.aw-tmp-${process.pid}`);
        await writeFile(tmpPath, nextIdxText, 'utf8');
        await rename(tmpPath, filePath);
      }
      continue;
    }

    const parsed = await readJsonFile(filePath);
    if (!parsed.exists || parsed.invalid) {
      for (const issue of fileIssues) skipped.push({ issue, reason: 'config unreadable or invalid JSON' });
      continue;
    }
    const doc = structuredClone(parsed.value);
    let fileChanged = false;
    const removedCommands = [];

    for (const issue of fileIssues) {
      if (issue.code === 'missing_script') {
        if (mutateConfigCommand(doc, issue.app, issue.command, null)) {
          fileChanged = true;
          removedCommands.push(issue.command);
          fixed.push({ code: issue.code, path: filePath, action: 'removed_broken_aw_hook', command: issue.command });
        } else {
          skipped.push({ issue, reason: 'entry not found in config' });
        }
        continue;
      }

      const interpBase = basename(String(issue.details?.interpreter ?? '')).toLowerCase();
      const runtime = issue.details?.runtime
        ?? (/^python(?:\d+(?:\.\d+)*)?(?:\.exe)?$/.test(interpBase)
          ? 'python'
          : (/^node(?:js)?(?:\.exe)?$/.test(interpBase) ? 'node' : null));
      if (!runtime) {
        skipped.push({ issue, reason: `no safe auto-fix for missing ${issue.details?.interpreter || 'interpreter'}` });
        continue;
      }
      const minVersion = issue.details?.minVersion ?? (runtime === 'python' ? '3.10.0' : '22.5.0');
      const found = findCandidateInterpreter(runtime, minVersion, { env });
      if (!found) {
        skipped.push({ issue, reason: `no ${runtime} >= ${minVersion} found on PATH` });
        continue;
      }
      const nextCommand = rewriteInterpreterInCommand(issue.command, issue.details.interpreter, found.resolved);
      if (nextCommand !== issue.command && mutateConfigCommand(doc, issue.app, issue.command, nextCommand)) {
        fileChanged = true;
        fixed.push({
          code: issue.code,
          path: filePath,
          action: 'pinned_interpreter',
          interpreter: found.resolved,
          version: found.version,
        });
      } else {
        skipped.push({ issue, reason: 'could not rewrite interpreter in command' });
      }
    }

    if (fileChanged) {
      const backupPath = await atomicWriteJsonWithBackup(filePath, doc, stamp);
      backups.push(backupPath);
      for (const cmd of removedCommands) {
        await cleanAddedSettingsForRemovedCommand(filePath, cmd);
      }
    }
  }

  return { fixed, skipped, backups };
}

const CLAUDE_AUTO_MEMORY_NOTICE =
  'AW notice: Claude auto-memory is enabled (claude_auto_memory_enabled). Run AW installer with --claude-auto-memory off to import & disable.';

export function formatHealthNotice(report) {
  const hasNotices = (report?.notices?.length ?? 0) > 0;
  if (!report || (report.healthy && !hasNotices)) return '';
  if (report.healthy && hasNotices) {
    if (report.notices.some((n) => n.code === 'claude_auto_memory_enabled')) {
      return CLAUDE_AUTO_MEMORY_NOTICE;
    }
    const codes = [...new Set(report.notices.map((n) => n.code))].join(', ');
    return `AW notice: ${codes}. Run 'aw-skills doctor hooks' to inspect.`.replace(/\s+/g, ' ').slice(0, 300);
  }
  const issueCount = (report.issues?.length ?? 0) + (report.activeTranscriptErrors?.length ?? 0);
  const codes = [...new Set([
    ...(report.issues ?? []).map((i) => i.code),
    ...((report.activeTranscriptErrors?.length ?? 0) > 0 ? ['transcript_errors'] : []),
  ])];
  const suffix = "). Run 'aw-skills doctor hooks' to inspect or '--fix-safe'.";
  const prefix = `AW hook health: ${issueCount} issue(s) (`;
  const maxCodesLen = Math.max(0, 300 - prefix.length - suffix.length);
  let codeStr = codes.join(', ');
  if (codeStr.length > maxCodesLen) {
    codeStr = `${codeStr.slice(0, Math.max(0, maxCodesLen - 3))}...`;
  }
  const msg = `${prefix}${codeStr}${suffix}`;
  return msg.replace(/\s+/g, ' ').slice(0, 300);
}

export function formatHealthText(report, fixResult = null) {
  const lines = [];
  lines.push(`Hook health: ${report.healthy ? 'healthy' : 'unhealthy'} (checked ${report.summary.configsChecked} config(s))`);
  if (report.issues.length > 0) {
    lines.push(`Issues (${report.issues.length}):`);
    for (const issue of report.issues) {
      const owner = issue.awOwned ? 'AW' : 'user';
      lines.push(`  - [${issue.code}] (${issue.app}, ${owner}) ${issue.message}`);
    }
  }
  if ((report.notices?.length ?? 0) > 0) {
    lines.push(`Notices (${report.notices.length}):`);
    for (const notice of report.notices) {
      lines.push(`  - [${notice.code}] (${notice.app}) ${notice.message}`);
    }
  }
  if ((report.idleWorkerProcesses?.length ?? 0) > 0) {
    lines.push(`Idle agent worker processes (${report.idleWorkerProcesses.length}, >2h & >150 MB):`);
    for (const proc of report.idleWorkerProcesses) {
      lines.push(`  - PID ${proc.pid} (ppid ${proc.ppid}, ${proc.app}): etime ${proc.etime}, ${proc.rssMb} MB — ${proc.command}`);
    }
  }
  if (report.transcriptErrors.length > 0) {
    lines.push(`Claude transcript hook errors (${report.transcriptErrors.length}):`);
    for (const err of report.transcriptErrors) {
      const state = err.configured ? 'configured' : 'retired';
      lines.push(`  - ${err.hookEvent || 'unknown'} x${err.count} (${state}): ${err.command}`);
    }
  }
  if (fixResult) {
    lines.push(`Safe fixes applied: ${fixResult.fixed.length}, skipped: ${fixResult.skipped.length}`);
    for (const f of fixResult.fixed) {
      lines.push(`  - fixed (${f.action}) in ${f.path}`);
    }
  }
  return lines.join('\n');
}
