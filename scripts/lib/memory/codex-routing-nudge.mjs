// Adapt Codex's one-tool hooks to the same routing thresholds as Claude's batch hook.
import { createHash } from 'node:crypto';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';
import { emptyTask, nudgeFor, NUDGE_SKILL, THRESHOLDS, updateTask } from '../skill-nudge.mjs';
import { shellCommandText } from './docs-access.mjs';
import { commandLeaves } from './guard.mjs';
import { updateHookSession } from './hook-state.mjs';
import { patchPaths } from './transcript.mjs';

const MAX_TURNS = 8;
const MAX_TOOLS_PER_TURN = 256;
const IDENTIFIER = /^[A-Za-z0-9._:-]{1,128}$/;
const SKILL_FILE = /(?:^|\/)(?:aw-workspace-)?subagent-orchestration\/SKILL\.md$/;
const CONTENT_READ = /^(?:cat|head|tail|less|sed)$/;

function validId(value) {
  return typeof value === 'string' && IDENTIFIER.test(value);
}

function bashCall(toolInput) {
  const leaves = commandLeaves(shellCommandText(toolInput));
  if (leaves.length !== 1) return [];
  const [executable, ...args] = leaves[0];
  const name = basename(executable);
  const command = [name, ...args].join(' ');
  const call = { tool_name: 'Bash', tool_input: { command } };
  if (updateTask(emptyTask(), [call]).searchesBeforeFirstEdit === 0) return [];
  if (CONTENT_READ.test(name) && args.some((arg) => SKILL_FILE.test(arg.replaceAll('\\', '/')))) {
    return [{ tool_name: 'Skill', tool_input: { skill: NUDGE_SKILL } }];
  }
  return [call];
}

function patchCall(input, pathRoot) {
  const response = input.tool_response;
  const output = typeof response === 'string' ? response : response?.output;
  if (typeof output !== 'string' || !/^Success\.(?:\s|$)/.test(output.trimStart())) return [];
  const patch = input.tool_input?.command ?? input.tool_input?.input ?? input.tool_input?.patch;
  if (typeof patch !== 'string') return [];
  const cwd = typeof input.cwd === 'string' && isAbsolute(input.cwd) ? input.cwd : pathRoot;
  const paths = new Set();
  let hasExternalPath = false;
  for (const { path } of patchPaths(patch)) {
    const name = relative(pathRoot, resolve(cwd, path));
    if (!name || name === '..' || name.startsWith(`..${sep}`) || isAbsolute(name)) {
      hasExternalPath = true;
    } else if (paths.size < THRESHOLDS.wideFiles) {
      paths.add(name);
    }
  }
  const calls = [...paths].map((path) => ({
    tool_name: 'Edit',
    tool_input: { file_path: createHash('sha256').update(path).digest('hex') },
  }));
  // Count aggregate lines only when every patch section belongs to the project.
  if (calls.length > 0 && !hasExternalPath) {
    const changed = Math.min(THRESHOLDS.deepLines, patch.match(/^[+-]/gm)?.length ?? 0);
    // updateTask counts lines in new_string. Use synthetic line text, never the patch body.
    calls[0].tool_input.new_string = changed > 0 ? `x${'\n'.repeat(changed - 1)}` : '';
  }
  return calls;
}

function normalizedCalls(input, pathRoot) {
  const response = input.tool_response;
  const exitCode = response?.metadata?.exit_code ?? response?.exit_code;
  if (input.is_error === true || response?.is_error === true || response?.success === false || (Number.isInteger(exitCode) && exitCode !== 0)) return [];
  if (input.tool_name === 'Bash') return bashCall(input.tool_input);
  if (input.tool_name === 'apply_patch') return patchCall(input, pathRoot);
  return [];
}

export async function codexRoutingNudge(root, input, { pathRoot, now, env }) {
  const { session_id: session, turn_id: turn, tool_use_id: tool } = input;
  if (env.AW_SKILLS_NUDGE === 'off' || input.agent_id || input.hook_event_name !== 'PostToolUse'
    || ![session, turn, tool].every(validId)) return null;
  const calls = normalizedCalls(input, pathRoot);
  if (calls.length === 0) return null;

  let nudge;
  const saved = await updateHookSession(root, session, (entry) => {
    const turns = Array.isArray(entry?.codex_routing) ? entry.codex_routing.slice(-MAX_TURNS) : [];
    const prior = turns.find((item) => item?.turn === turn);
    const tools = Array.isArray(prior?.tools) ? prior.tools : [];
    if (prior?.task?.nudged || prior?.task?.skillLoaded || tools.includes(tool) || tools.length >= MAX_TOOLS_PER_TURN) return null;

    const previous = prior?.task ?? emptyTask();
    if (calls[0].tool_name === 'Bash'
      && (previous.firstEditSeen || previous.searchesBeforeFirstEdit >= THRESHOLDS.researchReads)) return null;

    const task = updateTask(previous, calls);
    nudge = nudgeFor(task);
    if (nudge) task.nudged = true;
    const next = { turn, tools: task.nudged || task.skillLoaded ? [] : [...tools, tool], task };
    return { ...entry, codex_routing: [...turns.filter((item) => item?.turn !== turn), next].slice(-MAX_TURNS) };
  }, { now });
  return saved && nudge ? nudge.text : null;
}
