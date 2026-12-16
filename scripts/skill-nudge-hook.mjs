#!/usr/bin/env node
// Claude Code PostToolBatch hook: injects one short nudge when a task turns out to be big.
// Imports only node built-ins and the pure detection lib to stay fast. Never exits non-zero.
import { appendFileSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  agentIdOf,
  antigravityTaskKey,
  HARNESSES,
  emptyTask,
  harnessSessionId,
  harnessTaskKey,
  isSystemMessageWakeup,
  normalizeAntigravityToolCall,
  markNudged,
  normalizeHarnessToolCall,
  nudgeFor,
  readSubagentContextUsage,
  subagentKey,
  subagentWrapupNudgeFor,
  taskKey,
  updateTask,
} from './lib/skill-nudge.mjs';

const MAX_TASKS = 20;
const MAX_LOG_BYTES = 256 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

const stateDir = () => process.env.AW_SKILLS_STATE_DIR || join(homedir(), '.cache', 'aw-skills', 'nudge');

// Session ids come from stdin: reduce to a safe file name component.
const safeName = (id) => String(id).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120);

function logError(dir, error) {
  try {
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'hook.log');
    let size = 0;
    try {
      size = statSync(file).size;
    } catch {
      size = 0; // no log yet
    }
    if (size > MAX_LOG_BYTES) writeFileSync(file, '');
    appendFileSync(file, `${new Date().toISOString()} ${String(error?.message ?? error).replace(/\s+/g, ' ').slice(0, 500)}\n`);
  } catch (logFailure) {
    // Last resort: the hook must stay silent and exit 0 even when logging fails.
    void logFailure;
  }
}

// Remove state files older than 7 days, at most once a day (marker file mtime).
function pruneOld(dir) {
  const marker = join(dir, '.pruned');
  try {
    if (Date.now() - statSync(marker).mtimeMs < DAY_MS) return;
  } catch {
    // no marker yet: prune now
  }
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const file = join(dir, name);
    if (Date.now() - statSync(file).mtimeMs > 7 * DAY_MS) unlinkSync(file);
  }
  writeFileSync(marker, '');
}

function loadState(file) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

function saveState(file, state, key, task) {
  // Re-insert so the newest task is last, then keep only the most recent tasks.
  delete state[key];
  state[key] = task;
  const kept = Object.entries(state).slice(-MAX_TASKS);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(Object.fromEntries(kept)));
  renameSync(tmp, file);
}

async function evaluateSubagentWrapup(input, dir) {
  const subKey = subagentKey(input);
  if (!subKey) return null;
  const subFile = join(dir, `subagent-${safeName(subKey)}.json`);
  const state = loadState(subFile);
  const entry = state[subKey];
  if (entry?.wrapupNudged) return null;
  const usage = await readSubagentContextUsage(input);
  const nudge = subagentWrapupNudgeFor(entry, usage?.ctx);
  if (!nudge) return null;
  mkdirSync(dir, { recursive: true });
  saveState(subFile, state, subKey, { wrapupNudged: true });
  return nudge;
}

// Reply shape each harness accepts as post-tool context. Empty stdout is accepted by all three.
const HARNESS_REPLY = {
  codex: (text) => ({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } }),
  cursor: (text) => ({ additional_context: text }),
  copilot: (text) => ({ additionalContext: text }),
};

// Codex, Cursor and Copilot CLI PostToolUse: one call per tool, nudge at most once per task.
// Silent on every other path; errors go to hook.log.
// With `--event prompt` (Copilot userPromptSubmitted) it only bumps the session's prompt counter, so the
// next postToolUse starts a fresh task; Copilot sends no turn id.
const PROMPT_COUNTER_KEY = '__prompts';

function runHarness(harness, raw, event) {
  if (process.env.AW_SKILLS_NUDGE === 'off' || !HARNESSES.includes(harness) || !raw.trim()) return;
  const dir = stateDir();
  try {
    const input = JSON.parse(raw);
    const session = harnessSessionId(harness, input);
    if (session === null) return;
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${harness}-${safeName(session)}.json`);
    const state = loadState(file);
    if (event === 'prompt') {
      saveState(file, state, PROMPT_COUNTER_KEY, { count: (Number(state[PROMPT_COUNTER_KEY]?.count) || 0) + 1 });
      return;
    }
    const key = harnessTaskKey(harness, input, Number(state[PROMPT_COUNTER_KEY]?.count) || 0);
    const task = updateTask({ ...emptyTask(), ...state[key] }, normalizeHarnessToolCall(harness, input));
    const nudge = nudgeFor(task);
    if (nudge) markNudged(task, nudge);
    saveState(file, state, key, task);
    // Print before housekeeping, so a pruning error cannot swallow the nudge.
    if (nudge) process.stdout.write(JSON.stringify(HARNESS_REPLY[harness](nudge.text)));
    pruneOld(dir);
  } catch (error) {
    logError(dir, error);
  }
}

async function main() {
  let raw = '';
  try {
    raw = readFileSync(0, 'utf8');
  } catch {
    raw = '';
  }
  const harnessAt = process.argv.indexOf('--harness');
  if (harnessAt !== -1) {
    const eventAt = process.argv.indexOf('--event');
    runHarness(process.argv[harnessAt + 1], raw, eventAt === -1 ? undefined : process.argv[eventAt + 1]);
    return;
  }
  const isAntigravityFlag = process.argv.includes('--antigravity');
  const antigravityHint = /"(?:conversationId|hookEventName|toolCall)"/.test(raw);
  const likelyAntigravity = isAntigravityFlag || (antigravityHint && !/"(?:session_id|hook_event_name|tool_calls)"/.test(raw));
  let wrote = false;
  const writeOut = (text) => {
    wrote = true;
    process.stdout.write(text);
  };

  if (process.env.AW_SKILLS_NUDGE === 'off') {
    if (likelyAntigravity) writeOut('{}');
    return;
  }

  // Empty or whitespace-only stdin is a benign no-op (e.g. closed pipe); avoid JSON.parse and hook.log noise.
  if (!raw || !raw.trim()) {
    if (isAntigravityFlag) writeOut('{}');
    return;
  }

  const dir = stateDir();
  try {
    const input = JSON.parse(raw);
    const isPlainObj = input && typeof input === 'object' && !Array.isArray(input);
    const isClaudeShape = isPlainObj && (
      typeof input.session_id === 'string'
      || typeof input.hook_event_name === 'string'
      || Array.isArray(input.tool_calls)
    );
    const isAntigravity = isAntigravityFlag || (
      !isClaudeShape
      && isPlainObj
      && (
        typeof input.conversationId === 'string'
        || typeof input.hookEventName === 'string'
        || (input.toolCall !== null && typeof input.toolCall === 'object' && !Array.isArray(input.toolCall))
      )
    );

    if (isAntigravity) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        writeOut('{}');
        return;
      }
      if (agentIdOf(input)) {
        if (input.hookEventName !== 'PostInvocation') {
          writeOut('{}');
          return;
        }
        const nudge = await evaluateSubagentWrapup(input, dir);
        if (nudge) {
          writeOut(JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: nudge.text } }] }));
          pruneOld(dir);
        } else {
          writeOut('{}');
        }
        return;
      }
      if (typeof input.conversationId !== 'string' || input.conversationId.length === 0) {
        writeOut('{}');
        return;
      }
      const event = input.hookEventName;
      if (event !== 'PostToolUse' && event !== 'PostInvocation') {
        writeOut('{}');
        return;
      }

      mkdirSync(dir, { recursive: true });
      const file = join(dir, `${safeName(input.conversationId)}.json`);
      const state = loadState(file);
      // Subagent conversations start with a <SYSTEM_MESSAGE> prompt and have no
      // prior user task in state. Skip them so subagents are never nudged.
      if (isSystemMessageWakeup(input.lastUserInput) && Object.keys(state).length === 0) {
        writeOut('{}');
        return;
      }
      const key = antigravityTaskKey(input, state);

      if (event === 'PostToolUse') {
        const normalized = normalizeAntigravityToolCall(input.toolCall);
        const task = updateTask({ ...emptyTask(), ...state[key] }, normalized ? [normalized] : []);
        saveState(file, state, key, task);
        writeOut('{}');
        pruneOld(dir);
        return;
      }

      const task = { ...emptyTask(), ...state[key] };
      const nudge = nudgeFor(task);
      if (nudge) {
        markNudged(task, nudge);
        saveState(file, state, key, task);
        writeOut(JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: nudge.text } }] }));
      } else {
        writeOut('{}');
      }
      pruneOld(dir);
      return;
    }

    if (!input || typeof input !== 'object' || Array.isArray(input)) return;
    if (agentIdOf(input)) {
      const event = input.hook_event_name;
      if (event && event !== 'PostToolBatch') return;
      const nudge = await evaluateSubagentWrapup(input, dir);
      if (nudge) {
        writeOut(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolBatch', additionalContext: nudge.text } }));
        pruneOld(dir);
      }
      return;
    }
    if (!input.session_id || !Array.isArray(input.tool_calls)) return;

    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${safeName(input.session_id)}.json`);
    const state = loadState(file);
    const key = taskKey(input);
    const task = updateTask({ ...emptyTask(), ...state[key] }, input.tool_calls);
    const nudge = nudgeFor(task);
    if (nudge) markNudged(task, nudge);

    saveState(file, state, key, task);

    // Print before housekeeping, so a pruning error (for example a file removed by a parallel session) cannot
    // swallow the nudge.
    if (nudge) {
      writeOut(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolBatch', additionalContext: nudge.text } }));
    }
    pruneOld(dir);
  } catch (error) {
    if (likelyAntigravity && !wrote) writeOut('{}');
    logError(dir, error);
  }
}

main().catch(() => {});
