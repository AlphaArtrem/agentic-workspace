// Detection and subagent context-usage helpers for the skill-nudge hook.
// Invariant: tasks are plain JSON (sets are arrays) and updateTask never mutates its input.
import { createHash } from 'node:crypto';
import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';

export const NUDGE_SKILL = 'aw-workspace-subagent-orchestration';
export const THRESHOLDS = { researchReads: 12, wideFiles: 6, deepLines: 200 };
export const SUBAGENT_WRAPUP_THRESHOLD = 80_000;
export const SUBAGENT_WRAPUP_MAX_CHARS = 200;
export const SUBAGENT_WRAPUP_NUDGE = '[aw-skills] Budget reached: stop exploring, write a checkpoint (path:line, done/not done, next step) and report now.';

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

export function agentIdOf(input) {
  if (!input || typeof input !== 'object') return null;
  if (typeof input.agent_id !== 'string') return null;
  const trimmed = input.agent_id.trim();
  return trimmed || null;
}

// Antigravity hook stdin has no agent_id. A subagent's transcript instead starts
// with a SYSTEM_MESSAGE line that carries <subagent_reminder>. Reads at most
// HEAD_BYTES; a first line longer than that is treated as not a subagent.
// Fails closed: any read or parse problem means "not a subagent".
const HEAD_BYTES = 64 * 1024;
const headCache = new Map();

export function transcriptHeadIsSubagent(transcriptPath) {
  if (typeof transcriptPath !== 'string' || !transcriptPath.trim()) return false;
  const path = transcriptPath.trim();
  if (headCache.has(path)) return headCache.get(path);
  let result = false;
  let fd = null;
  try {
    fd = openSync(path, 'r');
    if (fstatSync(fd).isFile()) {
      const buffer = Buffer.allocUnsafe(HEAD_BYTES);
      const bytesRead = readSync(fd, buffer, 0, HEAD_BYTES, 0);
      const text = buffer.subarray(0, bytesRead).toString('utf8');
      const newline = text.indexOf('\n');
      // No newline within the bound and more data to come: the line is too long to trust.
      if (newline >= 0 || bytesRead < HEAD_BYTES) {
        const first = JSON.parse(newline >= 0 ? text.slice(0, newline) : text);
        result = first?.type === 'SYSTEM_MESSAGE' && JSON.stringify(first.content ?? '').includes('<subagent_reminder>');
      }
    }
  } catch {
    result = false; // unreadable or not JSON: not a subagent
  } finally {
    if (fd !== null) {
      try { closeSync(fd); } catch { /* nothing left to release */ }
    }
  }
  // Only cache positives: a transcript may not exist or hold its first line yet.
  if (result) headCache.set(path, true);
  return result;
}

export function subagentKey(input) {
  const agentId = agentIdOf(input);
  if (!agentId) return null;
  const sessionOrConv = (typeof input?.session_id === 'string' && input.session_id.trim())
    || (typeof input?.conversationId === 'string' && input.conversationId.trim())
    || '';
  return `${sessionOrConv || 'no-session'}::subagent::${agentId}`;
}

export function subagentWrapupNudgeFor(entry, usageTokens, threshold = SUBAGENT_WRAPUP_THRESHOLD) {
  if (entry?.wrapupNudged) return null;
  if (!Number.isFinite(usageTokens) || usageTokens < threshold) return null;
  return { signal: 'subagent_wrapup', text: SUBAGENT_WRAPUP_NUDGE };
}

function resolveSubagentTranscriptTarget(input) {
  if (!input || typeof input !== 'object') return { path: null, explicitSubagent: false };
  const agentPath = typeof input.agent_transcript_path === 'string' ? input.agent_transcript_path.trim() : '';
  if (agentPath) return { path: agentPath, explicitSubagent: true };
  const rawCandidate = input.transcript_path ?? input.transcriptPath;
  const candidate = typeof rawCandidate === 'string' ? rawCandidate.trim() : '';
  if (!candidate) return { path: null, explicitSubagent: false };
  let resolvedPath = candidate;
  const agentId = agentIdOf(input);
  if (
    agentId
    && !/[/\\]/.test(agentId)
    && !agentId.includes('..')
    && /\.jsonl$/i.test(candidate)
    && !/[/\\]subagents[/\\]/i.test(candidate)
  ) {
    const dir = dirname(candidate);
    const stem = basename(candidate, extname(candidate));
    for (const filename of [`agent-${agentId}.jsonl`, `${agentId}.jsonl`]) {
      const sibling = join(dir, stem, 'subagents', filename);
      try {
        if (statSync(sibling).isFile()) {
          resolvedPath = sibling;
          break;
        }
      } catch {
        // Sibling subagent transcript absent or unreadable; keep candidate.
      }
    }
  }
  return { path: resolvedPath, explicitSubagent: /[/\\]subagents[/\\]/i.test(resolvedPath) };
}

export function resolveSubagentTranscriptPath(input) {
  return resolveSubagentTranscriptTarget(input).path;
}

async function loadContextUsage() {
  try {
    return await import(new URL('../../packages/mnema/lib/memory/context-usage.mjs', import.meta.url).href);
  } catch {
    return null;
  }
}

export async function readSubagentContextUsage(input) {
  const { path: transcriptPath, explicitSubagent } = resolveSubagentTranscriptTarget(input);
  if (!transcriptPath) return null;
  const contextUsage = await loadContextUsage();
  if (!contextUsage) return null;

  const { CONTEXT_TAIL_BYTES, parseContextUsageTail } = contextUsage;
  let handle = null;
  try {
    const info = await stat(transcriptPath);
    if (!info.isFile() || info.size <= 0) return null;
    const limit = Number.isFinite(CONTEXT_TAIL_BYTES) && CONTEXT_TAIL_BYTES > 0 ? CONTEXT_TAIL_BYTES : 256 * 1024;
    const len = Math.min(info.size, limit);
    const start = Math.max(0, info.size - len);
    handle = await open(transcriptPath, 'r');
    const buffer = Buffer.allocUnsafe(len);
    const { bytesRead } = await handle.read(buffer, 0, len, start);
    let text = buffer.subarray(0, bytesRead).toString('utf8');
    if (start > 0) {
      const newline = text.indexOf('\n');
      text = newline >= 0 ? text.slice(newline + 1) : '';
    }

    const direct = parseContextUsageTail(text, { fileBytes: info.size });
    if (direct && Number.isFinite(direct.ctx) && (direct.app !== 'claude' || explicitSubagent)) {
      return direct;
    }

    const agentId = agentIdOf(input);
    const lines = text.split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const raw = lines[i].trim();
      if (!raw) continue;
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        continue;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const lineAgentId = typeof parsed.agentId === 'string' ? parsed.agentId.trim() : '';
      if (
        parsed.type === 'assistant'
        && parsed.isSidechain === true
        && parsed.message?.usage
        && (!agentId || !lineAgentId || lineAgentId === agentId)
      ) {
        const usage = parseContextUsageTail(JSON.stringify({ ...parsed, isSidechain: false }));
        if (usage && Number.isFinite(usage.ctx)) return usage;
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}
