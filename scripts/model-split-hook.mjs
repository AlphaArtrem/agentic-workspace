#!/usr/bin/env node
// Claude Code hook for the Sonnet-main + Opus-advisor split (SessionStart and UserPromptSubmit).
// Only acts in an interactive Sonnet session. SessionStart injects the routing guide; UserPromptSubmit
// runs Opus (`claude -p`, read-only tools) on review/decision prompts and injects its decision packet.
// Invariant: ALWAYS exits 0 and fails open (the prompt goes through without a packet); errors go to hook.log.
//
// Test seams: AW_MODEL_SPLIT_CLAUDE_BIN (claude binary), AW_MODEL_SPLIT_STATE_DIR (log/run dir),
// AW_MODEL_SPLIT_PARENT_ARGS (when set, replaces the `ps` lookup of the parent claude process args),
// AW_MODEL_SPLIT_VM_GUARD_PATH (the VM guard script the advisor's hook runs),
// AW_MODEL_SPLIT_TIMEOUT_MS and AW_MODEL_SPLIT_WATCHDOG_GRACE_MS (shorten the advisor and watchdog deadlines).
//
// Orphan protection: the advisor runs in its own process group. Catchable kills (SIGTERM, SIGINT, SIGHUP)
// kill that group before exiting; SIGKILL cannot be caught, so a detached watchdog kills the group at a
// deadline and exits as soon as the group is gone.
import { spawnSync } from 'node:child_process';
import {
  appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  ADVISOR_SYSTEM, SONNET_GUIDE, advisorEnv, advisorSettings, buildBrief, canInvokeAdvisor, isDecisionPrompt, isInteractive, isSonnet,
  packetContext, recentMessagesFromTranscript, recordAdvisorCall, recordPrompt, resolveModel, sanitizeSessionId,
} from './lib/model-split.mjs';
import { resolveModel as resolveTierModel } from './lib/model-tiers.mjs';
import {
  configPath as fallbackConfigPath, fallbackContext, limitsPath as fallbackLimitsPath, parseConfig as parseFallbackConfig,
  limitsFresh, readJsonOrNull, shouldFallback,
} from './lib/usage-fallback.mjs';
import { VM_GUARD_TIMEOUT_SECONDS, vmGuardCommand } from './lib/vm-guard-install.mjs';
import { installSignalCleanup, killProcessGroup, spawnInProcessGroup, startDeadlineWatchdog } from './lib/process-supervisor.mjs';

const MAX_FILE_BYTES = 256 * 1024;
// The advisor's only tools; the VM guard hook matches exactly these.
const ADVISOR_TOOLS = ['Read', 'Grep', 'Glob'];
const ADVISOR_TIMEOUT_MS = 75_000; // below the hook's own 85 s timeout in settings
const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;
const WATCHDOG_GRACE_MS = 5000; // watchdog deadline = advisor timeout + grace (80 s with the defaults)
const DAY_MS = 24 * 60 * 60 * 1000;
const SESSION_RETENTION_MS = 7 * DAY_MS;

// Catchable kills (SIGTERM, SIGINT, SIGHUP) SIGKILL the advisor group, then exit 0 (fail open).
installSignalCleanup({ exitCodes: { SIGTERM: 0, SIGINT: 0, SIGHUP: 0 }, onError: (error) => logError(`kill failed: ${error.message}`) });

// Detached watchdog: kills the advisor group at the deadline (advisor timeout + grace) so it covers a
// SIGKILLed hook without lingering.
function startWatchdog(pgid) {
  const grace = process.env.AW_MODEL_SPLIT_WATCHDOG_GRACE_MS === undefined ? WATCHDOG_GRACE_MS : Number(process.env.AW_MODEL_SPLIT_WATCHDOG_GRACE_MS);
  startDeadlineWatchdog(pgid, advisorTimeoutMs(), { graceMs: grace, onError: (error) => logError(`watchdog error: ${error.message}`) });
}

const stateDir = () => process.env.AW_MODEL_SPLIT_STATE_DIR || join(homedir(), '.cache', 'aw-model-split');
// Tests shorten this; the real value is fixed by the settings timeout.
const advisorTimeoutMs = () => Number(process.env.AW_MODEL_SPLIT_TIMEOUT_MS) || ADVISOR_TIMEOUT_MS;

function appendCapped(dir, name, line) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  let size = 0;
  try {
    size = statSync(file).size;
  } catch {
    size = 0; // no file yet
  }
  if (size > MAX_FILE_BYTES) writeFileSync(file, '');
  appendFileSync(file, line);
}

function logError(error) {
  try {
    appendCapped(stateDir(), 'hook.log', `${new Date().toISOString()} ${String(error?.message ?? error).replace(/\s+/g, ' ').slice(0, 500)}\n`);
  } catch (logFailure) {
    void logFailure; // the hook must stay silent and exit 0 even when logging fails
  }
}

function readTextOrNull(path) {
  if (!path) return null;
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') logError(error);
    return null;
  }
}

function settingsModel(path) {
  const text = readTextOrNull(path);
  if (!text) return null;
  try {
    const model = JSON.parse(text)?.model;
    return typeof model === 'string' ? model : null;
  } catch (error) {
    logError(`${path}: ${error.message}`);
    return null;
  }
}

function userSettingsOrNull() {
  const path = join(homedir(), '.claude', 'settings.json');
  const text = readTextOrNull(path);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    logError(`${path}: ${error.message}`);
    return null;
  }
}

function sessionFilePath(sessionId) {
  return join(stateDir(), 'sessions', `${sanitizeSessionId(sessionId)}.json`);
}

function readSessionState(file) {
  const text = readTextOrNull(file);
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (error) {
    logError(`${file}: ${error.message}`);
    return {};
  }
}

// Remove session state files older than 7 days, at most once a day (marker file mtime).
function pruneOldSessions(dir) {
  const marker = join(dir, '.pruned');
  try {
    if (Date.now() - statSync(marker).mtimeMs < DAY_MS) return;
  } catch {
    // no marker yet: prune now
  }
  try {
    const now = Date.now();
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json')) continue;
      const target = join(dir, name);
      try {
        if (now - statSync(target).mtimeMs > SESSION_RETENTION_MS) unlinkSync(target);
      } catch (error) {
        if (error.code !== 'ENOENT') logError(`session prune ${name}: ${error.message}`);
      }
    }
    writeFileSync(marker, '');
  } catch (error) {
    if (error.code !== 'ENOENT') logError(`session prune failed: ${error.message}`);
  }
}

function writeSessionState(file, state) {
  try {
    const dir = dirname(file);
    mkdirSync(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(state)}\n`, 'utf8');
    renameSync(tmp, file);
    pruneOldSessions(dir);
  } catch (error) {
    logError(`session state write failed: ${error.message}`);
  }
}

// Args of the claude process that launched this hook (the hook command execs node, so it is our parent).
function parentArgs() {
  if (process.env.AW_MODEL_SPLIT_PARENT_ARGS !== undefined) return process.env.AW_MODEL_SPLIT_PARENT_ARGS;
  if (process.platform === 'win32') return '';
  const run = spawnSync('ps', ['-o', 'args=', '-p', String(process.ppid)], { encoding: 'utf8', timeout: 2000 });
  if (run.status !== 0) {
    logError(`ps failed: status ${run.status} ${run.error?.message ?? ''}`);
    return '';
  }
  return run.stdout.trim();
}

// The claude binary for the advisor: the test/override seam, else the executable that launched this
// session (same version; works when only the desktop app's bundled binary exists), else `claude` on PATH.
function advisorBin() {
  if (process.env.AW_MODEL_SPLIT_CLAUDE_BIN) return process.env.AW_MODEL_SPLIT_CLAUDE_BIN;
  if (process.platform !== 'win32' && process.env.AW_MODEL_SPLIT_PARENT_ARGS === undefined) {
    const run = spawnSync('ps', ['-o', 'comm=', '-p', String(process.ppid)], { encoding: 'utf8', timeout: 2000 });
    const path = run.status === 0 ? run.stdout.trim() : '';
    if (/\/claude(\.exe)?$/.test(path) && existsSync(path)) return path;
  }
  return 'claude';
}

// Runs the advisor in its own process group so a timeout kills its children too. Resolves null on any failure.
function runAdvisor(brief, cwd) {
  const bin = advisorBin();
  const userSettings = userSettingsOrNull();
  const args = [
    // No prompt argument: `claude -p` reads the brief from stdin, so a huge prompt never hits argv limits.
    '-p', '--model', resolveTierModel('claude', 'deep'), '--output-format', 'json', '--strict-mcp-config',
    '--no-session-persistence', '--disable-slash-commands',
    // No setting sources: the user's own hooks stay out; the VM guard comes in through --settings.
    '--setting-sources', '', '--settings', advisorSettings({
      guardCommand: vmGuardCommand('claude', process.env.AW_MODEL_SPLIT_VM_GUARD_PATH || undefined),
      matcher: ADVISOR_TOOLS.join('|'),
      timeoutSeconds: VM_GUARD_TIMEOUT_SECONDS,
      userSettings,
    }),
    '--max-budget-usd', '2', '--append-system-prompt', ADVISOR_SYSTEM,
    // Read-only by construction: default permission mode and file-reading tools only (no Bash).
    '--permission-mode', 'default', '--tools', ...ADVISOR_TOOLS,
  ];
  return new Promise((resolve) => {
    let child;
    try {
      child = spawnInProcessGroup(bin, args, {
        cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...advisorEnv(userSettings), AW_MODEL_SPLIT_INNER: '1' },
      });
    } catch (error) {
      logError(`spawn failed: ${error.message}`);
      resolve(null);
      return;
    }
    startWatchdog(child.pid);
    // The advisor may exit before reading the brief (EPIPE); that surfaces through its exit status.
    child.stdin.on('error', (error) => logError(`advisor stdin: ${error.message}`));
    child.stdin.end(brief);
    let stdout = '';
    let stderr = '';
    let settled = false;
    const killGroup = () => void killProcessGroup(child, { signal: 'SIGKILL', onError: (error) => logError(`kill failed: ${error.message}`) });
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      killGroup(); // also reaps stragglers the advisor left behind
      resolve(value);
    };
    const timer = setTimeout(() => {
      logError(`advisor timed out after ${advisorTimeoutMs()} ms`);
      finish(null);
    }, advisorTimeoutMs());
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (stdout.length > MAX_OUTPUT_BYTES) finish(null);
    });
    child.stderr.on('data', (chunk) => { stderr = `${stderr}${chunk}`.slice(-300); });
    child.on('error', (error) => {
      logError(`advisor error: ${error.message}`);
      finish(null);
    });
    child.on('close', (code) => finish({ code, stdout, stderr }));
  });
}

function emit(eventName, additionalContext) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: eventName, additionalContext } }));
}

// Claude-only, user-local: the fallback note when the local config is on and the saved limits say so;
// null when it is off; undefined when the limits are missing or stale (state unknown: say nothing new).
function usageFallbackNote() {
  const config = parseFallbackConfig(readJsonOrNull(process.env.AW_USAGE_CONFIG || fallbackConfigPath(homedir())));
  if (!config) return null;
  const limits = readJsonOrNull(process.env.AW_USAGE_LIMITS || fallbackLimitsPath(homedir()));
  if (!limitsFresh(limits)) return undefined;
  const verdict = shouldFallback({ limits, config });
  return verdict.active ? fallbackContext({ reasons: verdict.reasons, config }) : null;
}

async function main() {
  if (process.env.AW_MODEL_SPLIT === 'off' || process.env.AW_MODEL_SPLIT_INNER === '1') return;
  const input = JSON.parse(readFileSync(0, 'utf8'));
  if (!input || typeof input !== 'object') return;

  const args = parentArgs();
  if (!isInteractive({ entrypoint: process.env.CLAUDE_CODE_ENTRYPOINT, parentArgs: args })) return;
  const cwd = typeof input.cwd === 'string' && input.cwd ? input.cwd : process.cwd();
  const transcriptText = readTextOrNull(input.transcript_path);
  const model = resolveModel({
    transcriptText,
    parentArgs: args,
    envModel: process.env.ANTHROPIC_MODEL,
    settingsModels: [
      settingsModel(join(cwd, '.claude', 'settings.local.json')),
      settingsModel(join(cwd, '.claude', 'settings.json')),
      settingsModel(join(homedir(), '.claude', 'settings.json')),
    ],
  });
  if (!isSonnet(model)) return;

  const fallbackNote = usageFallbackNote();
  if (input.hook_event_name === 'SessionStart') {
    const parts = [input.source !== 'resume' ? SONNET_GUIDE : null, fallbackNote].filter(Boolean);
    if (fallbackNote !== undefined) {
      const file = sessionFilePath(input.session_id);
      writeSessionState(file, { ...readSessionState(file), fallbackNoted: Boolean(fallbackNote) }); // the first prompt must not repeat it
    }
    if (parts.length) emit('SessionStart', parts.join('\n\n'));
    return;
  }
  if (input.hook_event_name !== 'UserPromptSubmit') return;
  const prompt = String(input.prompt ?? '');
  if (prompt.trimStart().startsWith('<task-notification')) return;

  const sessionFile = sessionFilePath(input.session_id);
  let sessionState = recordPrompt(readSessionState(sessionFile));
  // Say the fallback once when it turns on (and once when it turns off), not on every prompt.
  const known = fallbackNote !== undefined; // stale limits (idle over 10 minutes): keep what was last said
  const fallbackChanged = known && Boolean(fallbackNote) !== sessionState.fallbackNoted;
  if (known) sessionState = { ...sessionState, fallbackNoted: Boolean(fallbackNote) };
  const fallbackEmit = fallbackChanged
    ? (fallbackNote ?? 'Claude usage fallback is OFF: use Claude helpers as usual.') : null;
  if (!isDecisionPrompt(prompt) || !canInvokeAdvisor(sessionState)) {
    writeSessionState(sessionFile, sessionState);
    if (fallbackEmit) emit('UserPromptSubmit', fallbackEmit);
    return;
  }
  sessionState = recordAdvisorCall(sessionState);
  writeSessionState(sessionFile, sessionState);

  const started = Date.now();
  const brief = buildBrief(prompt, recentMessagesFromTranscript(transcriptText));
  const run = await runAdvisor(brief, cwd);
  let envelope = null;
  if (run) {
    try {
      envelope = JSON.parse(run.stdout);
    } catch (error) {
      logError(`advisor output is not JSON: ${error.message}; stderr: ${run.stderr}`);
    }
  }
  const ok = run?.code === 0 && typeof envelope?.result === 'string' && !envelope.is_error;
  try {
    appendCapped(stateDir(), 'runs.jsonl', `${JSON.stringify({
      time: new Date().toISOString(), session: input.session_id ?? null,
      seconds: (Date.now() - started) / 1000, cost: envelope?.total_cost_usd ?? null, ok,
    })}\n`);
  } catch (error) {
    logError(`runs.jsonl: ${error.message}`);
  }
  const packet = ok ? packetContext(envelope.result) : null;
  const combined = [fallbackEmit, packet].filter(Boolean).join('\n\n');
  if (combined) emit('UserPromptSubmit', combined);
}

try {
  await main();
} catch (error) {
  logError(error);
}
process.exitCode = 0;
