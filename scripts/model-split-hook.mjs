#!/usr/bin/env node
// Claude Code hook for the Sonnet-main + Opus-advisor split (SessionStart and UserPromptSubmit).
// Only acts in an interactive Sonnet session. SessionStart injects the routing guide; UserPromptSubmit
// runs Opus (`claude -p`, read-only tools) on review/decision prompts and injects its decision packet.
// Invariant: ALWAYS exits 0 and fails open (the prompt goes through without a packet); errors go to hook.log.
//
// Test seams: AW_MODEL_SPLIT_CLAUDE_BIN (claude binary), AW_MODEL_SPLIT_STATE_DIR (log/run dir),
// AW_MODEL_SPLIT_PARENT_ARGS (when set, replaces the `ps` lookup of the parent claude process args).
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  ADVISOR_SYSTEM, SONNET_GUIDE, buildBrief, isDecisionPrompt, isHeadless, isSonnet,
  packetContext, recentMessagesFromTranscript, resolveModel,
} from './lib/model-split.mjs';

const MAX_FILE_BYTES = 256 * 1024;
const ADVISOR_TIMEOUT_MS = 280_000; // below the hook's own 300 s timeout in settings
const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;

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

// Runs the advisor in its own process group so a timeout kills its children too. Resolves null on any failure.
function runAdvisor(brief, cwd) {
  const bin = process.env.AW_MODEL_SPLIT_CLAUDE_BIN || 'claude';
  const args = [
    '-p', brief, '--model', 'opus', '--output-format', 'json', '--strict-mcp-config',
    '--max-budget-usd', '2', '--append-system-prompt', ADVISOR_SYSTEM,
    '--tools', 'Read', 'Grep', 'Glob', 'Bash',
    '--allowedTools', 'Read', 'Grep', 'Glob', 'Bash(git diff:*)', 'Bash(git show:*)', 'Bash(git log:*)', 'Bash(git status:*)',
  ];
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(bin, args, {
        cwd, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, AW_MODEL_SPLIT_INNER: '1' },
      });
    } catch (error) {
      logError(`spawn failed: ${error.message}`);
      resolve(null);
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const killGroup = () => {
      try {
        // Windows has no process groups: kill the advisor itself there.
        if (process.platform === 'win32') child.kill('SIGKILL');
        else process.kill(-child.pid, 'SIGKILL');
      } catch (error) {
        if (error.code !== 'ESRCH') logError(`kill failed: ${error.message}`);
      }
    };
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

async function main() {
  if (process.env.AW_MODEL_SPLIT === 'off' || process.env.AW_MODEL_SPLIT_INNER === '1') return;
  const input = JSON.parse(readFileSync(0, 'utf8'));
  if (!input || typeof input !== 'object') return;

  const args = parentArgs();
  if (isHeadless(args)) return;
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

  if (input.hook_event_name === 'SessionStart') {
    emit('SessionStart', SONNET_GUIDE);
    return;
  }
  if (input.hook_event_name !== 'UserPromptSubmit') return;
  const prompt = String(input.prompt ?? '');
  if (!isDecisionPrompt(prompt)) return;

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
  if (ok) emit('UserPromptSubmit', packetContext(envelope.result));
}

try {
  await main();
} catch (error) {
  logError(error);
}
process.exitCode = 0;
