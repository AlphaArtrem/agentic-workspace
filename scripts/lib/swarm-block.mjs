// Pure decision logic for the native-swarm block: which tool of which app is a native
// swarm/sub-agent spawn, and what each app wants back to deny it. Node built-ins only,
// so the hook stays fast (it runs before every matching tool call).
//
// Policy (user rule 2026-12-16): swarms run through `aw-memory swarm run --plan <file>`
// (skill aw-workspace-swarm-orchestration) so they show on `aw-memory board`, isolate
// writers and get a cross-family critic. Where an app's hook can block, the native tool
// is blocked. Antigravity blocks only the tool proven to spawn agents.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const SWARM_BLOCK_MARKER = 'AW_SWARM_BLOCK_HOOK';
export const ALLOW_NATIVE_ENV = 'AW_SWARM_ALLOW_NATIVE';
export const ALLOW_NATIVE_FILE = join('.cache', 'aw-skills', 'allow-native-swarm');
export const SWARM_BLOCK_APPS = Object.freeze(['claude', 'codex', 'cursor', 'copilot', 'antigravity']);

// Tool names seen in live hook payloads (project memory mem_record_4a54edd11613).
// Codex reports `collaborationspawn_agent` in hooks and `spawn_agent` in --json.
export const CODEX_SPAWN_PATTERN = '(^|collaboration)spawn_agent$';
const CODEX_SPAWN = new RegExp(CODEX_SPAWN_PATTERN);
export const OPENCODE_SPAWN_TOOL = 'subagent';
// A single bounded helper is not a swarm (skills subagent-orchestration and swarm-orchestration): the
// workspace's own roles stay allowed. Everything else that spawns agents in these apps is blocked.
export const ALLOWED_ROLES = Object.freeze(['scout', 'runner', 'implementer', 'advisor']);
// Antigravity (live check 2026-12-16): invoke_subagent is proven to spawn and a deny reaches the model.
// `swarm` and `run_workflow` are declared as parallel-worker tools but no call was seen live, so they are
// not blocked; an allow-with-reason is NOT shown to the model there (tested on define_subagent), so there is
// no nudge tier. They rely on the global rule, which the agent was seen to honour.
export const ANTIGRAVITY_DENY_TOOLS = Object.freeze(['invoke_subagent']);

// Tool-name matchers as each app's hook config wants them (regex or alternation).
export const SWARM_MATCHERS = Object.freeze({
  claude: 'Workflow',
  codex: CODEX_SPAWN_PATTERN,
  cursor: 'Task',
  antigravity: ANTIGRAVITY_DENY_TOOLS.join('|'),
});

// 'deny' | null
export function swarmVerdict(app, toolName) {
  if (typeof toolName !== 'string' || toolName === '') return null;
  switch (app) {
    case 'claude': return toolName === 'Workflow' ? 'deny' : null;
    case 'codex': return CODEX_SPAWN.test(toolName) ? 'deny' : null;
    case 'cursor': return toolName === 'Task' ? 'deny' : null;
    case 'copilot': return toolName === 'task' ? 'deny' : null;
    case 'opencode': return toolName === OPENCODE_SPAWN_TOOL ? 'deny' : null;
    case 'antigravity':
      return ANTIGRAVITY_DENY_TOOLS.includes(toolName) ? 'deny' : null;
    default: return null;
  }
}

// True when the spawn names one of the workspace's own roles (scout, runner, implementer, advisor).
export function isAllowedRole(role) {
  return typeof role === 'string' && ALLOWED_ROLES.includes(role.trim().toLowerCase());
}

export function swarmReason(toolName) {
  return `Blocked by aw-skills: swarms run through \`aw-memory swarm run --plan <file>\` (skill aw-workspace-swarm-orchestration), not the native \`${toolName}\` tool: only that shows the run on \`aw-memory board\`, isolates writers and gets a cross-family critic. Write the plan and run it. One bounded helper is not a swarm: spawn the \`scout\`, \`runner\` or \`implementer\` subagent. If the user wants the native tool anyway they set ${ALLOW_NATIVE_ENV}=1 and restart the app; tell them, do not retry.`;
}

// The escape hatch: env var (set before the app starts) or a marker file (works for apps whose
// plugin or hook cannot see the shell's environment).
export function nativeSwarmAllowed(env = process.env, home = env.AW_HOME || env.HOME || homedir()) {
  if (/^(1|true|yes)$/i.test(String(env[ALLOW_NATIVE_ENV] ?? '').trim())) return true;
  try {
    return existsSync(join(home, ALLOW_NATIVE_FILE));
  } catch {
    return false;
  }
}

const asObject = (value) => {
  if (typeof value !== 'string') return value ?? {};
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
};

// Tool name of one PreToolUse payload; null when the shape is not recognised.
export function toolNameOf(app, payload) {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null;
  if (app === 'antigravity') {
    const call = asObject(payload.toolCall ?? payload.tool_call);
    return call.name ?? call.toolName ?? payload.tool_name ?? null;
  }
  if (app === 'copilot') return payload.toolName ?? payload.tool_name ?? null;
  return payload.tool_name ?? null;
}

// The agent role a spawn asks for, when the payload names one (`undefined` otherwise).
export function roleOf(app, payload) {
  if (payload === null || typeof payload !== 'object') return undefined;
  if (app === 'antigravity') {
    const call = asObject(payload.toolCall ?? payload.tool_call);
    const args = asObject(call.args ?? call.arguments ?? call.input);
    return args.TypeName ?? args.Role;
  }
  const input = asObject(app === 'copilot' ? (payload.toolArgs ?? payload.tool_input) : payload.tool_input);
  return input.subagent_type ?? input.agent_type ?? input.agent ?? input.role;
}

// What to write for a decision. `null` means stay silent (allow).
// Returns { stdout?: string, stderr?: string, exitCode: number }.
export function replyFor(app, verdict, toolName) {
  if (app === 'antigravity') {
    if (verdict === 'deny') return { stdout: JSON.stringify({ decision: 'deny', reason: swarmReason(toolName) }), exitCode: 0 };
    return { stdout: JSON.stringify({ decision: 'allow' }), exitCode: 0 };
  }
  if (verdict !== 'deny') return null;
  const reason = swarmReason(toolName);
  switch (app) {
    case 'claude':
      return { stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }), exitCode: 0 };
    case 'cursor':
      return { stdout: JSON.stringify({ permission: 'deny', user_message: reason, agent_message: reason }), exitCode: 0 };
    case 'copilot':
      return { stdout: JSON.stringify({ permissionDecision: 'deny', permissionDecisionReason: reason }), exitCode: 0 };
    default: // codex: exit 2 with the reason on stderr
      return { stderr: reason, exitCode: 2 };
  }
}

// One call end to end. Never throws; any doubt allows (the block is a guide, not a safety guard).
export function decide(app, payload, env = process.env) {
  try {
    const allowed = nativeSwarmAllowed(env);
    const toolName = toolNameOf(app, payload);
    let verdict = allowed ? null : swarmVerdict(app, toolName);
    // Claude's Workflow has no single-helper form; for the others a named workspace role passes.
    if (verdict === 'deny' && app !== 'claude' && isAllowedRole(roleOf(app, payload))) verdict = null;
    return replyFor(app, verdict, toolName);
  } catch {
    return app === 'antigravity' ? { stdout: JSON.stringify({ decision: 'allow' }), exitCode: 0 } : null;
  }
}
