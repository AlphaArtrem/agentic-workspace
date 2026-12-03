#!/usr/bin/env node
// Claude Code PostToolBatch hook: injects one short nudge when a task turns out to be big.
// Imports only node built-ins and the pure detection lib to stay fast. Never exits non-zero.
import { appendFileSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { emptyTask, nudgeFor, taskKey, updateTask } from './lib/skill-nudge.mjs';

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

function main() {
  if (process.env.AW_SKILLS_NUDGE === 'off') return;
  const dir = stateDir();
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    if (!input || typeof input !== 'object' || input.agent_id) return;
    if (!input.session_id || !Array.isArray(input.tool_calls)) return;

    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${safeName(input.session_id)}.json`);
    const state = loadState(file);
    const key = taskKey(input);
    const task = updateTask({ ...emptyTask(), ...state[key] }, input.tool_calls);
    const nudge = nudgeFor(task);
    if (nudge) task.nudged = true;

    // Re-insert so the newest task is last, then keep only the most recent tasks.
    delete state[key];
    state[key] = task;
    const kept = Object.entries(state).slice(-MAX_TASKS);
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(kept)));
    renameSync(tmp, file);

    // Print before housekeeping, so a pruning error (for example a file removed by a parallel session) cannot
    // swallow the nudge.
    if (nudge) {
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolBatch', additionalContext: nudge.text } }));
    }
    pruneOld(dir);
  } catch (error) {
    logError(dir, error);
  }
}

main();
