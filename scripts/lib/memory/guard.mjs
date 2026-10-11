// Deterministic pre-action guard. Matches a proposed action (command, paths,
// script names, tags) against project memory records and the project policy,
// and returns allow | warn | needs_review | needs_human | block with the exact
// records and policy rules behind the decision. No model or network call is
// involved, and the same inputs always produce the same result.
//
// Trust rules (see project-memory-model.md, Guard):
// - Only accepted, current records (and retired script/workflow records) can
//   change the outcome. Superseded, expired, and rejected records are ignored.
// - Candidate records that match are reported as notes and never change the
//   outcome, so unreviewed or poisoned memory cannot block or escalate.
// - A record whose review state is needs-human cannot produce a block; it is
//   capped at needs_human.
// - A record accepted by the automatic reviewer (reviewed_by `auto`) is capped
//   at warn unless the policy sets `auto_review.allow_auto_block`, so an
//   automatically accepted record can inform but never stop an action.
// - A record whose cited evidence changed after review (read-time freshness
//   state needs_recheck, freshness-state.mjs) is capped at warn with a "may be
//   stale" note, so possibly stale memory never blocks or gates an action.
// - In warn-only mode every block is downgraded to warn.
import { basename, isAbsolute, relative } from 'node:path';
import { GUARD_OUTCOMES } from './policy.mjs';
import { findRedactionIssues } from './redaction.mjs';
import { isRetiredTool } from './schema.mjs';
import { hasNoSupersession, isStillValid, sortMemoryRecords } from './search.mjs';
import { MEMORY_DATA_NOTICE, recordLine } from './projections.mjs';

// Exit codes for `aw-memory guard`. Proceed: allow and warn. Stop: block and
// needs_human (2 matches the blocking exit code Claude Code hooks use).
// needs_review gets its own code so wrappers can choose. 1 stays "error".
export const GUARD_EXIT_CODES = Object.freeze({
  allow: 0,
  warn: 0,
  needs_review: 3,
  needs_human: 2,
  block: 2,
});

const RECORD_RULE_BY_TYPE = Object.freeze({
  trap: 'trap',
  failure: 'failure',
  invariant: 'invariant',
  open_question: 'open_question',
  operator_action: 'operator_action',
});
const RETIRABLE_TYPES = new Set(['script', 'workflow']);

export function outcomeSeverity(outcome) {
  return GUARD_OUTCOMES.indexOf(outcome);
}

function mostSevere(outcomes) {
  return outcomes.reduce((worst, outcome) => (outcomeSeverity(outcome) > outcomeSeverity(worst) ? outcome : worst), 'allow');
}

// ---------------------------------------------------------------------------
// Action normalization

const EDGE_PUNCTUATION_START = /^[(\[{'"`<]+/;
const EDGE_PUNCTUATION_END = /[)\]}'"`>.,;:!?]+$/;
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

function stripEdges(token) {
  return token.replace(EDGE_PUNCTUATION_START, '').replace(EDGE_PUNCTUATION_END, '');
}

// A token looks like a path when it has a slash, or is a file name with a
// letter-bearing extension (so `0.76` and `e.g` are not paths).
function isPathLike(token) {
  if (token === '' || token.startsWith('-') || token.includes('://')) return false;
  if (token.includes('/')) return /[A-Za-z0-9]/.test(token);
  return /^[A-Za-z0-9_][A-Za-z0-9_.-]+\.[A-Za-z][A-Za-z0-9]{0,7}$/.test(token);
}

export function normalizePath(value, root) {
  let path = String(value).trim().replace(/\\/g, '/');
  if (root && isAbsolute(path)) {
    const inside = relative(root, path).replace(/\\/g, '/');
    if (inside !== '' && !inside.startsWith('..')) path = inside;
  }
  while (path.startsWith('./')) path = path.slice(2);
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
}

// Path-like tokens in free text: command arguments, `--flag=value` values, and
// paths named in record statements.
export function extractPathTokens(text, root) {
  const found = [];
  for (const rawToken of String(text ?? '').split(/[\s,]+/)) {
    const token = stripEdges(rawToken);
    const value = token.startsWith('-') && token.includes('=') ? token.slice(token.indexOf('=') + 1) : token;
    const candidate = stripEdges(value);
    if (isPathLike(candidate)) found.push(normalizePath(candidate, root));
  }
  return [...new Set(found)];
}

// ---------------------------------------------------------------------------
// Shell command segments
//
// A command is split into simple commands on unquoted `&&`, `||`, `;`, `|`,
// `&`, and newlines, with quotes respected. Each simple command is then
// normalized (quotes removed, whitespace collapsed, leading VAR=value
// dropped) and unwrapped, so a human-only command cannot hide behind a
// prefix. Every form is kept as its own segment, and patterns match from the
// start of any of them:
//
// - wrappers: `env [-i] [-u NAME] [VAR=value]...`, `time [-p]`, `nohup`,
//   `command [-p]`, `exec [-a name] [-c] [-l]`, `builtin`, `nice [-n N]`,
//   `timeout [options] DURATION`, `stdbuf [options]`, `xargs [options]`,
//   `sudo [options] [-u user]`, `doas [-u user]`: the wrapped command;
// - `bash|sh|zsh|dash|ksh [options] -c '<script>'`: the script, split again;
// - `ssh [options] host '<remote command>'`: the remote command, split again
//   (policy patterns like `ssh *--send*` still see the whole segment);
// - `$(...)` and backquoted substitutions: their commands.
// Nesting is followed up to a small depth. More segments can only add
// matches, so unwrapping never weakens a rule.

const MAX_UNWRAP_DEPTH = 4;
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
// Wrapper options that take a value, per wrapper.
const WRAPPER_VALUE_OPTIONS = Object.freeze({
  env: new Set(['-u', '--unset', '-C', '--chdir', '-S', '--split-string']),
  time: new Set(['-f', '--format', '-o', '--output']),
  nohup: new Set(),
  command: new Set(),
  builtin: new Set(),
  exec: new Set(['-a']),
  nice: new Set(['-n', '--adjustment']),
  timeout: new Set(['-s', '--signal', '-k', '--kill-after']),
  stdbuf: new Set(['-i', '-o', '-e', '--input', '--output', '--error']),
  xargs: new Set(['-I', '-i', '-n', '-P', '-L', '-l', '-d', '-E', '-e', '-s', '-a', '--max-args', '--max-procs', '--delimiter', '--arg-file', '--replace', '--max-lines', '--eof', '--max-chars']),
  sudo: new Set(['-u', '--user', '-g', '--group', '-h', '--host', '-p', '--prompt', '-C', '--close-from', '-D', '--chdir', '-r', '--role', '-t', '--type', '-U', '--other-user', '-T', '--command-timeout']),
  doas: new Set(['-u', '-C']),
});
const SSH_VALUE_OPTIONS = new Set(['-b', '-c', '-D', '-E', '-e', '-F', '-I', '-i', '-J', '-L', '-l', '-m', '-O', '-o', '-p', '-Q', '-R', '-S', '-W', '-w', '-B']);

// Splits `command` into simple commands, each an array of words with quotes
// removed. `$(...)` and backquote substitutions are returned separately as
// raw strings.
export function tokenizeCommand(command) {
  const text = String(command ?? '');
  const commands = [];
  const substitutions = [];
  let words = [];
  let word = '';
  let inWord = false;
  const endWord = () => {
    if (inWord) words.push(word);
    word = '';
    inWord = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length > 0) commands.push(words);
    words = [];
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "'") {
      const close = text.indexOf("'", index + 1);
      const end = close === -1 ? text.length : close;
      word += text.slice(index + 1, end);
      inWord = true;
      index = end;
    } else if (char === '"') {
      let value = '';
      let position = index + 1;
      while (position < text.length && text[position] !== '"') {
        if (text[position] === '\\' && position + 1 < text.length) {
          value += text[position + 1];
          position += 2;
          continue;
        }
        if (text[position] === '$' && text[position + 1] === '(') {
          const close = text.indexOf(')', position + 2);
          if (close !== -1) substitutions.push(text.slice(position + 2, close));
        }
        if (text[position] === '`') {
          const close = text.indexOf('`', position + 1);
          if (close !== -1) substitutions.push(text.slice(position + 1, close));
        }
        value += text[position];
        position += 1;
      }
      word += value;
      inWord = true;
      index = position;
    } else if (char === '\\' && index + 1 < text.length) {
      if (text[index + 1] !== '\n') word += text[index + 1];
      inWord = inWord || text[index + 1] !== '\n';
      index += 1;
    } else if (char === '$' && text[index + 1] === '(') {
      let depth = 1;
      let position = index + 2;
      while (position < text.length && depth > 0) {
        if (text[position] === '(') depth += 1;
        else if (text[position] === ')') depth -= 1;
        position += 1;
      }
      substitutions.push(text.slice(index + 2, depth === 0 ? position - 1 : position));
      word += text.slice(index, position);
      inWord = true;
      index = position - 1;
    } else if (char === '`') {
      const close = text.indexOf('`', index + 1);
      const end = close === -1 ? text.length : close;
      substitutions.push(text.slice(index + 1, end));
      word += text.slice(index, end + 1);
      inWord = true;
      index = end;
    } else if (char === '&' && (text[index - 1] === '>' || text[index + 1] === '>' || text[index - 1] === '<')) {
      // Redirections such as 2>&1 and &> stay part of the word.
      word += char;
      inWord = true;
    } else if (char === ';' || char === '|' || char === '&' || char === '\n' || char === '(' || char === ')') {
      endCommand();
    } else if (/\s/.test(char)) {
      endWord();
    } else {
      word += char;
      inWord = true;
    }
  }
  endCommand();
  return { commands, substitutions };
}

function dropAssignments(words) {
  let index = 0;
  while (index < words.length && ENV_ASSIGNMENT.test(words[index])) index += 1;
  return words.slice(index);
}

function commandName(word) {
  return String(word ?? '').split('/').pop();
}

// The words after a wrapper's own options, or null when `words` does not
// start with a wrapper.
function unwrapWrapper(words) {
  const name = commandName(words[0]);
  const valueOptions = WRAPPER_VALUE_OPTIONS[name];
  if (!valueOptions) return null;
  let index = 1;
  while (index < words.length) {
    const word = words[index];
    if (word === '--') {
      index += 1;
      break;
    }
    if (name === 'env' && ENV_ASSIGNMENT.test(word)) {
      index += 1;
      continue;
    }
    if (!word.startsWith('-') || word === '-') break;
    index += valueOptions.has(word) ? 2 : 1;
  }
  // `timeout` takes a duration before the command.
  if (name === 'timeout' && index < words.length) index += 1;
  return dropAssignments(words.slice(index));
}

// The script of `bash -c '<script>'` (and other shells), or null.
function shellScript(words) {
  if (!SHELLS.has(commandName(words[0]))) return null;
  for (let index = 1; index < words.length; index += 1) {
    const word = words[index];
    if (!word.startsWith('-')) return null;
    if (/^-[a-zA-Z]*c[a-zA-Z]*$/.test(word)) return words[index + 1] ?? null;
  }
  return null;
}

// The remote command of `ssh [options] host <command...>`, or null.
function sshRemoteCommand(words) {
  if (commandName(words[0]) !== 'ssh') return null;
  let index = 1;
  while (index < words.length && words[index].startsWith('-')) {
    const option = words[index];
    index += SSH_VALUE_OPTIONS.has(option) ? 2 : 1;
  }
  const rest = words.slice(index + 1);
  return rest.length > 0 ? rest.join(' ') : null;
}

// Splits a shell command into simple-command segments, normalized and
// unwrapped as described above.
export function commandSegments(command) {
  const segments = [];
  const add = (words) => {
    const value = words.join(' ').replace(/\s+/g, ' ').trim();
    if (value !== '' && !segments.includes(value)) segments.push(value);
  };
  const visit = (text, depth) => {
    const { commands, substitutions } = tokenizeCommand(text);
    for (const rawWords of commands) {
      let words = dropAssignments(rawWords);
      for (let level = 0; words.length > 0 && level <= MAX_UNWRAP_DEPTH; level += 1) {
        add(words);
        if (depth < MAX_UNWRAP_DEPTH) {
          const script = shellScript(words) ?? sshRemoteCommand(words);
          if (script) visit(script, depth + 1);
        }
        const inner = unwrapWrapper(words);
        if (!inner) break;
        words = inner;
      }
    }
    if (depth < MAX_UNWRAP_DEPTH) for (const substitution of substitutions) visit(substitution, depth + 1);
  };
  visit(command, 0);
  return segments;
}

// The commands a shell command really runs, as word arrays in order: each
// simple command with `env`/`sudo`/`timeout`-style wrappers and `bash -c`
// scripts unwrapped to the innermost command (what commandSegments keeps
// beside the wrapped forms). `command -v` stays whole: it is a probe, and
// unwrapping it would hide that. Used to classify what a command was.
export function commandLeaves(command) {
  const leaves = [];
  const visit = (text, depth) => {
    for (const rawWords of tokenizeCommand(text).commands) {
      let words = dropAssignments(rawWords);
      for (let level = 0; words.length > 0 && level <= MAX_UNWRAP_DEPTH; level += 1) {
        if (commandName(words[0]) === 'command' && /^-[vV]$/.test(words[1] ?? '')) break;
        const script = depth < MAX_UNWRAP_DEPTH ? shellScript(words) : null;
        if (script) {
          visit(script, depth + 1);
          words = [];
          break;
        }
        const inner = unwrapWrapper(words);
        if (!inner) break;
        words = inner;
      }
      if (words.length > 0) leaves.push(words);
    }
  };
  visit(command, 0);
  return leaves;
}

export function normalizeAction({ command = '', paths = [], scripts = [], tags = [], preconditions = [] } = {}, { root } = {}) {
  const explicitPaths = paths.map((path) => normalizePath(path, root)).filter(Boolean);
  const segments = commandSegments(command);
  const commandPaths = [...new Set(segments.flatMap((segment) => extractPathTokens(segment, root)))];
  return {
    command: String(command ?? '').trim(),
    segments,
    paths: [...new Set(explicitPaths)],
    commandPaths: commandPaths.filter((path) => !explicitPaths.includes(path)),
    scripts: [...new Set(scripts.map((script) => String(script).trim()).filter(Boolean))],
    tags: [...new Set(tags)],
    preconditions: preconditions.map((item) => String(item).trim()).filter(Boolean),
  };
}

// ---------------------------------------------------------------------------
// Pattern matching

function escapeRegex(text) {
  return text.replace(/[.+^${}()|[\]\\]/g, '\\$&');
}

// Command patterns are prefixes on a word boundary; `*` matches any text.
// `git push --force` matches `git push --force origin main`.
export function commandPatternMatches(pattern, segment) {
  const body = escapeRegex(pattern.trim().split(/\s+/).join(' ')).replace(/\?/g, '\\?').replace(/\*/g, '.*');
  return new RegExp(`^${body}(?:\\s|$)`).test(segment);
}

// Path globs: `**` any characters, `*` and `?` stay within one segment. A
// pattern also matches everything under it, so `data/live` covers
// `data/live/export.csv`.
export function pathPatternMatches(pattern, path) {
  const trimmed = normalizePath(pattern);
  let body = '';
  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index];
    if (char === '*' && trimmed[index + 1] === '*') {
      body += '.*';
      index += 1;
    } else if (char === '*') {
      body += '[^/]*';
    } else if (char === '?') {
      body += '[^/]';
    } else {
      body += escapeRegex(char);
    }
  }
  return new RegExp(`^${body}(?:/.*)?$`).test(path);
}

function withoutExtension(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

// ---------------------------------------------------------------------------
// Specific matching (Phase 37)
//
// A record matches an action only through a path both name specifically.
// Generic tokens never count, on either side: they match unrelated records and
// were most of the pilot's guard noise.
// - A redirection operator is ignored (`2>/dev/null`, `>&2`, `2>&1`). What it
//   points at counts only when it is specific itself, so `> data/live/x.csv`
//   still matches a record naming that file.
// - Nothing under /dev, a bare top-level directory name (`scripts`, `outputs`,
//   `src`, `.`, `..`, `~`), a glob with no name in it (`*`, `**/*`, `*.md`),
//   or a bare extension (`.json`).
// - `basename` and `contains` matches also need a specific shared path: two or
//   more segments (`scripts/deploy.sh`), or a file name with an extension that
//   is not a name every project has (GENERIC_FILE_NAMES).
// Policy patterns (blocked and human-only commands, domains) are unaffected.

const REDIRECT_PREFIX = /^(?:\d+|&)?[<>]+&?/;
const COMMON_EXTENSIONS = new Set(['md', 'json', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'sh', 'yaml', 'yml', 'txt', 'csv', 'log', 'html', 'css', 'toml', 'xml']);
// File names that exist in almost every project, so sharing one says nothing.
const GENERIC_FILE_NAMES = new Set([
  'index.js', 'index.mjs', 'index.ts', 'index.tsx', 'index.jsx', 'index.html', 'index.css',
  'main.js', 'main.ts', 'main.py', 'app.js', 'readme.md', 'package.json', 'package-lock.json',
  'tsconfig.json', 'config.json', 'config.js', 'config.yaml', 'config.yml', 'settings.json',
  '__init__.py', 'setup.py', 'requirements.txt', 'test.js', 'utils.js',
]);

function stripRedirect(token) {
  return token.replace(REDIRECT_PREFIX, '');
}

function isGlobOnlySegment(segment) {
  return /^[*?]+(?:\.[A-Za-z0-9]+)?$/.test(segment);
}

// True when a path says nothing specific (see above); `path` is normalized.
function isGenericPath(path) {
  if (path === '' || path === '/' || path === '/dev' || path.startsWith('/dev/')) return true;
  const segments = path.split('/').filter(Boolean);
  if (segments.length === 0 || segments.every(isGlobOnlySegment)) return true;
  if (segments.length > 1) return false;
  const name = segments[0];
  if (name === '.' || name === '..' || name === '~') return true;
  const dot = name.lastIndexOf('.');
  return dot === -1 ? true : dot === 0 && COMMON_EXTENSIONS.has(name.slice(1).toLowerCase());
}

// True when a shared path (a basename, or the directory an action contains) is
// specific enough to tie an action to a record.
function isSpecificShared(shared) {
  const segments = shared.split('/').filter(Boolean);
  if (segments.length >= 2) return true;
  const name = segments[0] ?? '';
  return name.lastIndexOf('.') > 0 && !GENERIC_FILE_NAMES.has(name.toLowerCase());
}

// The specific, normalized forms of path tokens, redirection operators removed.
function specificPaths(tokens, root) {
  return [...new Set(tokens.map((token) => normalizePath(stripRedirect(token), root)).filter((path) => !isGenericPath(path)))];
}

// How an action path relates to a path named by a record, or null.
// `contains` (the action names a directory holding the target) only counts for
// explicit --path values, so `ls scripts` does not match every script record.
// `basename` and `contains` need a specific shared path (see above).
function pathRelation(actionPath, target, { allowContains = false } = {}) {
  if (actionPath === target) return 'exact';
  if (actionPath.startsWith(`${target}/`)) return 'under';
  if (allowContains && target.startsWith(`${actionPath}/`) && isSpecificShared(actionPath)) return 'contains';
  if (!target.includes('/') && basename(actionPath) === target && isSpecificShared(target)) return 'basename';
  if (!actionPath.includes('/') && basename(target) === actionPath && isSpecificShared(actionPath)) return 'basename';
  return null;
}

function scriptMatchesTarget(script, target) {
  if (script.includes('/')) return pathRelation(normalizePath(script), target);
  const name = basename(target);
  return (name === script || withoutExtension(name) === script) && isSpecificShared(target) ? 'script' : null;
}

// Every way the action touches a path named in the record's statement.
function matchRecordTargets(record, action, root) {
  const targets = specificPaths(extractPathTokens(record.statement, root), root);
  const matches = [];
  for (const target of targets) {
    for (const [via, values] of [['path', specificPaths(action.paths, root)], ['command', specificPaths(action.commandPaths, root)]]) {
      for (const value of values) {
        const relation = pathRelation(value, target, { allowContains: via === 'path' });
        if (relation) matches.push({ via, value, target, relation });
      }
    }
    for (const script of action.scripts) {
      const relation = scriptMatchesTarget(script, target);
      if (relation) matches.push({ via: 'script', value: script, target, relation });
    }
  }
  return matches;
}

// ---------------------------------------------------------------------------
// Record and policy evaluation

// The rule a trusted record triggers, or null when the record cannot guard.
function trustedRecordRule(record) {
  if (!hasNoSupersession(record) || !isStillValid(record)) return null;
  if (record.status === 'retired') return RETIRABLE_TYPES.has(record.type) ? 'retired_script' : null;
  if (record.status !== 'accepted') return null;
  return RECORD_RULE_BY_TYPE[record.type] ?? null;
}

// The rule an unreviewed candidate would trigger once accepted.
function candidateRecordRule(record) {
  if (record.status !== 'candidate') return null;
  if (RETIRABLE_TYPES.has(record.type) && isRetiredTool(record)) return 'retired_script';
  return RECORD_RULE_BY_TYPE[record.type] ?? null;
}

// Applies the auto-review cap, the needs-human cap, and the warn-only
// downgrade to a configured outcome, recording why it changed.
function adjustOutcome(configured, { mode, needsHumanReview = false, autoReviewCap = false, staleCap = false }) {
  if (staleCap && outcomeSeverity(configured) > outcomeSeverity('warn')) {
    return { outcome: 'warn', configured, adjusted: 'freshness.needs_recheck' };
  }
  if (autoReviewCap && outcomeSeverity(configured) > outcomeSeverity('warn')) {
    return { outcome: 'warn', configured, adjusted: 'review.auto' };
  }
  if (configured !== 'block') return { outcome: configured };
  if (needsHumanReview) return { outcome: 'needs_human', configured, adjusted: 'review.needs_human' };
  if (mode === 'warn-only') return { outcome: 'warn', configured, adjusted: 'mode.warn_only' };
  return { outcome: 'block' };
}

// Adjustment inputs for one trusted record under the policy.
function recordAdjustment(record, policy) {
  return {
    mode: policy.mode,
    needsHumanReview: record.review?.state === 'needs-human',
    autoReviewCap: record.review?.reviewed_by === 'auto' && policy.auto_review?.allow_auto_block !== true,
    staleCap: record.freshness?.state === 'needs_recheck',
  };
}

// The outcome a trusted record produces whenever it matches an action, with
// the same caps and warn-only downgrade as a guard call, or null when the
// record cannot guard. Used by the health report.
export function recordGuardOutcome(record, policy) {
  const rule = trustedRecordRule(record);
  if (!rule) return null;
  const configured = policy.record_outcomes[rule];
  const adjustment = adjustOutcome(configured, recordAdjustment(record, policy));
  return { rule, configured, outcome: adjustment.outcome, adjusted: adjustment.adjusted ?? null };
}

// The effective outcome of a policy rule (command list or domain) under the
// policy mode.
export function policyRuleOutcome(configured, policy) {
  return adjustOutcome(configured, { mode: policy.mode }).outcome;
}

export const RULE_LABELS = Object.freeze({
  retired_script: 'retired script or workflow',
  trap: 'known trap',
  failure: 'known failed approach',
  invariant: 'invariant',
  open_question: 'unresolved open question',
  operator_action: 'operator-only action',
});

function describeMatches(matches) {
  return matches.map((match) => `${match.value} (${match.via}) ~ ${match.target}`).join('; ');
}

function evaluateRecords(records, policy, action, root) {
  const findings = [];
  const notes = [];

  for (const record of sortMemoryRecords(records)) {
    const trustedRule = trustedRecordRule(record);
    const candidateRule = trustedRule ? null : candidateRecordRule(record);
    if (!trustedRule && !candidateRule) continue;

    const matches = matchRecordTargets(record, action, root);
    if (matches.length === 0) continue;

    if (candidateRule) {
      notes.push({
        kind: 'candidate',
        record_ids: [record.id],
        matched: matches,
        message: `Unreviewed candidate \`${record.id}\` (${RULE_LABELS[candidateRule]}) matches ${describeMatches(matches)}. It cannot affect the outcome until accepted.`,
      });
      continue;
    }

    if (trustedRule === 'failure' && action.preconditions.length > 0) {
      notes.push({
        kind: 'precondition',
        record_ids: [record.id],
        matched: matches,
        preconditions: action.preconditions.map(safeEcho),
        message: `Known failed approach \`${record.id}\` matches ${describeMatches(matches)}, but a changed precondition was supplied, so it does not warn.`,
      });
      continue;
    }

    const configured = policy.record_outcomes[trustedRule];
    const adjustment = adjustOutcome(configured, recordAdjustment(record, policy));
    findings.push({
      ...adjustment,
      rule: `record.${trustedRule}`,
      record_ids: [record.id],
      matched: matches,
      message: `${RULE_LABELS[trustedRule]} \`${record.id}\` matches ${describeMatches(matches)}.`,
    });
  }

  return { findings, notes };
}

function matchingSegments(patterns, segments) {
  const matches = [];
  for (const pattern of patterns) {
    for (const segment of segments) {
      if (commandPatternMatches(pattern, segment)) matches.push({ via: 'command', value: segment, target: pattern });
    }
  }
  return matches;
}

function evaluateCommandLists(policy, action) {
  const findings = [];
  for (const [field, configured, label] of [
    ['blocked_commands', 'block', 'blocked command'],
    ['human_only_commands', 'needs_human', 'human-only command'],
  ]) {
    for (const match of matchingSegments(policy[field], action.segments)) {
      findings.push({
        ...adjustOutcome(configured, { mode: policy.mode }),
        rule: `policy.${field}`,
        record_ids: [],
        pattern: match.target,
        matched: [match],
        message: `Policy ${label} pattern \`${match.target}\` matches \`${match.value}\`.`,
      });
    }
  }
  return findings;
}

function evaluateDomains(policy, action) {
  const findings = [];
  const allPaths = [...action.paths, ...action.commandPaths];
  for (const domain of policy.domains) {
    const matches = [
      ...matchingSegments(domain.commands, action.segments),
      ...domain.paths.flatMap((pattern) => allPaths
        .filter((path) => pathPatternMatches(pattern, path))
        .map((path) => ({ via: action.paths.includes(path) ? 'path' : 'command', value: path, target: pattern }))),
      ...domain.tags.filter((tag) => action.tags.includes(tag)).map((tag) => ({ via: 'tag', value: tag, target: tag })),
    ];
    if (matches.length === 0) continue;
    findings.push({
      ...adjustOutcome(domain.outcome, { mode: policy.mode }),
      rule: 'policy.domain',
      domain: domain.name,
      reason: domain.reason,
      record_ids: [],
      matched: matches,
      message: `Policy domain \`${domain.name}\` matches ${describeMatches(matches)}: ${domain.reason}`,
    });
  }
  return findings;
}

function findingOrder(left, right) {
  const severity = outcomeSeverity(right.outcome) - outcomeSeverity(left.outcome);
  if (severity !== 0) return severity;
  const leftKey = `${left.rule}\u0000${left.record_ids.join(',')}\u0000${left.domain ?? left.pattern ?? ''}`;
  const rightKey = `${right.rule}\u0000${right.record_ids.join(',')}\u0000${right.domain ?? right.pattern ?? ''}`;
  return leftKey.localeCompare(rightKey);
}

// Echoed input is withheld when it looks like it carries a secret; matching
// still uses the real value.
function safeEcho(value) {
  const issues = findRedactionIssues(value);
  return issues.length === 0 ? value : `[withheld: ${[...new Set(issues.map((issue) => issue.code))].join(', ')}]`;
}

// Evaluates one action. `records` is the validated ledger plus inbox; `policy`
// is a normalized policy from policy.mjs.
export function evaluateGuard(records, policy, input, { root, policySource = 'default' } = {}) {
  const action = normalizeAction(input, { root });
  const recordResult = evaluateRecords(records, policy, action, root);
  const findings = [
    ...recordResult.findings,
    ...evaluateCommandLists(policy, action),
    ...evaluateDomains(policy, action),
  ].sort(findingOrder);

  const notes = recordResult.notes;
  if (findings.some((finding) => finding.adjusted === 'review.auto')) {
    notes.push({
      kind: 'auto_review',
      record_ids: [],
      message: 'A matching record was accepted by the automatic reviewer, so its outcome was capped at warn. A human review (aw-memory review) or "auto_review.allow_auto_block": true in the policy lifts the cap.',
    });
  }
  const staleIds = [...new Set(findings.flatMap((finding) => finding.record_ids)
    .filter((id) => records.find((record) => record.id === id)?.freshness?.state === 'needs_recheck'))].sort();
  if (staleIds.length > 0) {
    notes.push({
      kind: 'freshness',
      record_ids: [],
      message: `Matching record(s) ${staleIds.map((id) => `\`${id}\``).join(', ')} may be stale: their cited evidence changed after review, so they warn at most until \`aw-memory freshness recheck\` confirms or retires them.`,
    });
  }
  if (findings.some((finding) => finding.adjusted === 'mode.warn_only')) {
    notes.push({
      kind: 'mode',
      record_ids: [],
      message: 'Policy mode is warn-only, so block outcomes were reported as warn. Set "mode": "block-capable" in the policy to enforce blocks.',
    });
  }

  const citedIds = new Set([...findings, ...notes].flatMap((item) => item.record_ids));
  return {
    outcome: mostSevere(findings.map((finding) => finding.outcome)),
    mode: policy.mode,
    policy_source: policySource,
    action: {
      command: safeEcho(action.command),
      paths: action.paths,
      command_paths: action.commandPaths,
      scripts: action.scripts,
      tags: action.tags,
      preconditions: action.preconditions.map(safeEcho),
    },
    findings,
    notes,
    records: sortMemoryRecords(records.filter((record) => citedIds.has(record.id))),
  };
}

const POLICY_SOURCE_LABELS = Object.freeze({
  file: '.aw/memory/policy.yaml',
  empty: 'defaults (policy file has only comments)',
  default: 'defaults (no policy file)',
});

export function renderGuardResult(result) {
  const byId = new Map(result.records.map((record) => [record.id, record]));
  const lines = [
    '# Project Memory Guard',
    '',
    `Outcome: ${result.outcome}`,
    `Policy: ${POLICY_SOURCE_LABELS[result.policy_source] ?? result.policy_source} (${result.mode})`,
  ];
  if (result.action.command) lines.push(`Command: ${result.action.command}`);
  if (result.action.paths.length > 0) lines.push(`Paths: ${result.action.paths.join(', ')}`);
  if (result.action.scripts.length > 0) lines.push(`Scripts: ${result.action.scripts.join(', ')}`);
  if (result.action.tags.length > 0) lines.push(`Tags: ${result.action.tags.join(', ')}`);
  lines.push('', MEMORY_DATA_NOTICE, '', '## Findings', '');

  if (result.findings.length === 0) lines.push('No matching memory risk or policy rule.');
  for (const finding of result.findings) {
    const adjusted = finding.adjusted ? ` (configured ${finding.configured}; ${finding.adjusted})` : '';
    lines.push(`- ${finding.outcome}${adjusted}: ${finding.message}`);
    for (const id of finding.record_ids) lines.push(`  ${recordLine(byId.get(id))}`);
  }

  if (result.notes.length > 0) {
    lines.push('', '## Notes', '');
    for (const note of result.notes) {
      lines.push(`- ${note.kind}: ${note.message}`);
      if (note.preconditions) lines.push(`  Preconditions: ${note.preconditions.join('; ')}`);
      for (const id of note.record_ids) lines.push(`  ${recordLine(byId.get(id))}`);
    }
  }

  return `${lines.join('\n')}\n`;
}
