// Pure detection logic for the skill-nudge hook. No I/O: the hook script owns state and stdin/stdout.
// Invariant: tasks are plain JSON (sets are arrays) and updateTask never mutates its input.
import { createHash } from 'node:crypto';

export const NUDGE_SKILL = 'aw-workspace-subagent-orchestration';
export const THRESHOLDS = { researchReads: 12, wideFiles: 6, deepLines: 200 };

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const SEARCH_TOOLS = new Set(['Grep', 'Glob']);
// Shell commands that only look at code. Agents often research with these instead of Read, so they count too.
const READ_ONLY_SHELL = /^\s*(cat|head|tail|less|grep|rg|find|ls|wc|tree|sed -n|git (log|show|grep|diff|blame))\b/;

export function emptyTask() {
  return { reads: [], edits: [], firstEditSeen: false, readsBeforeFirstEdit: 0, searchesBeforeFirstEdit: 0, lines: 0, skillLoaded: false, nudged: false };
}

// A task is one user prompt in one session.
export function taskKey({ session_id: sessionId, prompt_id: promptId }) {
  return `${sessionId}::${promptId || 'no-prompt'}`;
}

export function isSystemMessageWakeup(rawPrompt) {
  const raw = String(rawPrompt ?? '');
  if (raw.trimStart().toUpperCase().startsWith('<SYSTEM_MESSAGE>')) return true;
  return /<system_message\b/i.test(raw) && !/<user_request\b/i.test(raw);
}

function promptHash(rawPrompt) {
  const raw = String(rawPrompt ?? '');
  const match = raw.match(/<user_request\b[^>]*>([\s\S]*?)<\/user_request>/i);
  const unwrapped = match
    ? match[1]
    : raw
        .replace(/<additional_metadata\b[^>]*>[\s\S]*?<\/additional_metadata>/gi, '')
        .replace(/<user_settings_change\b[^>]*>[\s\S]*?<\/user_settings_change>/gi, '');
  const trimmed = unwrapped.trim();
  if (!trimmed) return 'no-prompt';
  return createHash('sha1').update(trimmed).digest('hex').slice(0, 12);
}

// Antigravity tasks span async wakeups (<SYSTEM_MESSAGE>) within one user prompt.
export function antigravityTaskKey(input, state = {}) {
  const rawPrompt = input?.lastUserInput;
  if (isSystemMessageWakeup(rawPrompt) && state && typeof state === 'object') {
    const keys = Object.keys(state);
    if (keys.length > 0) return keys[keys.length - 1];
  }
  return `${input?.conversationId}::${promptHash(rawPrompt)}`;
}

// Maps one Antigravity toolCall ({ name, args }) onto updateTask's canonical shape.
export function normalizeAntigravityToolCall(toolCall) {
  if (!toolCall || typeof toolCall !== 'object') return null;
  const name = toolCall.name;
  const args = toolCall.args && typeof toolCall.args === 'object' ? toolCall.args : {};
  if (name === 'invoke_subagent') {
    return { tool_name: 'Skill', tool_input: { skill: NUDGE_SKILL } };
  }
  if (name === 'read_file') {
    const path = args.Path;
    if (typeof path === 'string' && path.includes('subagent-orchestration')) {
      return { tool_name: 'Skill', tool_input: { skill: NUDGE_SKILL } };
    }
    return { tool_name: 'Read', tool_input: { file_path: path } };
  }
  if (name === 'run_command') {
    return { tool_name: 'Bash', tool_input: { command: args.CommandLine } };
  }
  if (name === 'write_file') {
    return { tool_name: 'Write', tool_input: { file_path: args.Path, content: args.Content } };
  }
  if (name === 'edit_file') {
    if (Array.isArray(args.Edits)) {
      const edits = args.Edits.map((edit) => ({ new_string: edit?.Replacement }));
      if (typeof args.Replacement === 'string') edits.push({ new_string: args.Replacement });
      return { tool_name: 'MultiEdit', tool_input: { file_path: args.Path, edits } };
    }
    return { tool_name: 'Edit', tool_input: { file_path: args.Path, new_string: args.Replacement } };
  }
  return null;
}

// Newline count + 1 for non-empty text; anything else counts as zero.
function lineCount(text) {
  if (typeof text !== 'string' || text === '') return 0;
  return text.split('\n').length;
}

function changedLines(name, input) {
  if (name === 'Edit') return lineCount(input.new_string);
  if (name === 'Write') return lineCount(input.content);
  if (name === 'NotebookEdit') return lineCount(input.new_source);
  if (name === 'MultiEdit') {
    return Array.isArray(input.edits) ? input.edits.reduce((sum, e) => sum + lineCount(e?.new_string), 0) : 0;
  }
  return 0;
}

export function updateTask(task, toolCalls) {
  const next = { ...task, reads: [...task.reads], edits: [...task.edits] };
  for (const call of Array.isArray(toolCalls) ? toolCalls : []) {
    const name = call?.tool_name;
    const input = call?.tool_input && typeof call.tool_input === 'object' ? call.tool_input : {};
    if (name === 'Skill') {
      if (typeof input.skill === 'string' && input.skill.includes('subagent-orchestration')) next.skillLoaded = true;
    } else if (name === 'Read') {
      // Reads only matter until the first edit; stop storing them afterwards.
      if (!next.firstEditSeen && typeof input.file_path === 'string' && !next.reads.includes(input.file_path)) {
        next.reads.push(input.file_path);
        next.readsBeforeFirstEdit = next.reads.length;
      }
    } else if (SEARCH_TOOLS.has(name) || (name === 'Bash' && READ_ONLY_SHELL.test(String(input.command ?? '')))) {
      // Searches only matter until the first edit, like reads. Store a count, never the pattern or command.
      if (!next.firstEditSeen) next.searchesBeforeFirstEdit = (next.searchesBeforeFirstEdit ?? 0) + 1;
    } else if (EDIT_TOOLS.has(name)) {
      next.firstEditSeen = true;
      const path = input.file_path ?? input.notebook_path;
      if (typeof path === 'string' && !next.edits.includes(path)) next.edits.push(path);
      next.lines += changedLines(name, input);
    }
  }
  return next;
}

// Order matters: research, then wide, then deep. Research is frozen once the first edit lands, so
// checking it on later batches cannot fire for reads that came after the edit.
export function nudgeFor(task) {
  if (task.skillLoaded || task.nudged) return null;
  let signal = null;
  let reason = null;
  // Research = distinct files read + searches (Grep, Glob, read-only shell commands) before the first edit.
  const lookups = task.readsBeforeFirstEdit + (task.searchesBeforeFirstEdit ?? 0);
  if (task.firstEditSeen && lookups >= THRESHOLDS.researchReads) {
    signal = 'research';
    reason = `made ${lookups} reads and searches before its first edit (research first)`;
  } else if (task.edits.length >= THRESHOLDS.wideFiles) {
    signal = 'wide';
    reason = `has edited ${task.edits.length} files (wide)`;
  } else if (task.lines >= THRESHOLDS.deepLines) {
    signal = 'deep';
    reason = `has changed about ${task.lines} lines (deep)`;
  }
  if (!signal) return null;
  return {
    signal,
    text: `[aw-skills] This task ${reason}. Load the ${NUDGE_SKILL} skill and follow its fit check, or say in one line why this task does not need it.`,
  };
}
