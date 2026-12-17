#!/usr/bin/env node
// aw-vm-guard hook: one entry point for every supported app.
//   node scripts/aw-vm-guard-hook.mjs [--harness claude|codex|cursor|copilot|opencode|antigravity] [notice]
// notice: SessionStart context (byte-identical on every call). Otherwise reads one tool call
// from stdin and denies it in the harness's own format. Unparsable input or any internal
// error denies (fail closed), and so does empty stdin.
// The guard library is imported dynamically inside the try block: a failed import must reach the
// fail-closed deny path (exit 2 / deny JSON), not crash with exit 1, which apps treat as non-blocking.
const FAIL_CLOSED_REASON = 'aw-vm-guard: could not inspect the call';

const HARNESSES = new Set(['claude', 'codex', 'cursor', 'copilot', 'opencode', 'antigravity']);
const QUIET_NOTICE = new Set(['cursor', 'copilot', 'opencode', 'antigravity']);

function parseArgs(argv) {
  let harness = 'claude';
  let notice = false;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === 'notice') notice = true;
    else if (a === '--harness') harness = argv[++i] ?? harness;
    else if (a.startsWith('--harness=')) harness = a.slice('--harness='.length);
  }
  return { harness: HARNESSES.has(harness) ? harness : 'claude', notice };
}

function readStdin() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    process.stdin.on('data', (c) => chunks.push(c));
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    process.stdin.on('error', reject);
  });
}

const SHELL_TOOL_NAMES = new Set(['bash', 'shell', 'run_command', 'run_shell_command', 'exec_command', 'local_shell', 'terminal']);
const COMMAND_KEYS = ['command', 'cmd', 'commandline', 'script'];
// A command is a non-empty string, or a non-empty array (Codex passes argv), at any command key.
const hasCommand = (input) => {
  if (typeof input === 'string') return input.trim() !== '';
  if (input === null || typeof input !== 'object') return false;
  return Object.entries(input).some(([k, v]) => COMMAND_KEYS.includes(k.toLowerCase())
    && ((typeof v === 'string' && v.trim() !== '') || (Array.isArray(v) && v.length > 0)));
};

const asObject = (v) => {
  if (typeof v !== 'string') return v ?? {};
  try { return JSON.parse(v); } catch { return v; }
};

// Returns { toolName, toolInput, cwd } for the harness payload.
function normalize(harness, p) {
  const cwd = p.cwd || p.directory || (Array.isArray(p.workspace_roots) ? p.workspace_roots[0] : undefined);
  switch (harness) {
    case 'cursor':
      if (p.tool_name) return { toolName: p.tool_name, toolInput: p.tool_input ?? {}, cwd };
      if (typeof p.command === 'string') return { toolName: 'Shell', toolInput: { command: p.command }, cwd };
      if (typeof p.file_path === 'string') return { toolName: 'Read', toolInput: { file_path: p.file_path }, cwd };
      return { toolName: p.hook_event_name, toolInput: p, cwd };
    case 'copilot':
      if (p.toolName) return { toolName: p.toolName, toolInput: asObject(p.toolArgs), cwd };
      return { toolName: p.tool_name, toolInput: asObject(p.tool_input), cwd };
    case 'opencode':
      return { toolName: p.tool ?? p.tool_name, toolInput: asObject(p.args ?? p.tool_input), cwd };
    case 'antigravity': {
      const tc = p.toolCall || p.tool_call;
      if (tc && typeof tc === 'object') {
        return { toolName: tc.name ?? tc.toolName ?? p.tool_name, toolInput: asObject(tc.args ?? tc.arguments ?? tc.input), cwd };
      }
      return { toolName: p.tool_name, toolInput: asObject(p.tool_input), cwd };
    }
    default:
      return { toolName: p.tool_name, toolInput: asObject(p.tool_input), cwd };
  }
}

function emitDeny(harness, reason) {
  switch (harness) {
    case 'cursor':
      process.stdout.write(`${JSON.stringify({ permission: 'deny', user_message: reason, agent_message: reason })}\n`);
      break;
    case 'copilot':
      process.stdout.write(`${JSON.stringify({ permissionDecision: 'deny', permissionDecisionReason: reason })}\n`);
      break;
    case 'opencode':
    case 'antigravity':
      process.stdout.write(`${JSON.stringify({ decision: 'deny', reason })}\n`);
      break;
    default:
      process.stderr.write(`${reason}\n`);
      process.exitCode = 2;
  }
}

async function main() {
  const { harness, notice } = parseArgs(process.argv.slice(2));
  if (notice) {
    let out = {};
    try {
      if (!QUIET_NOTICE.has(harness)) {
        const { VM_GUARD_NOTICE } = await import('./lib/vm-guard.mjs');
        out = { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: VM_GUARD_NOTICE } };
      }
    } catch (error) {
      process.stderr.write(`aw-vm-guard: notice unavailable: ${error.message}\n`);
    }
    process.stdout.write(`${JSON.stringify(out)}\n`);
    return;
  }
  try {
    const text = await readStdin();
    // Empty stdin means the harness did not hand us the call: fail closed.
    if (!text.trim()) throw new Error('empty stdin');
    const payload = JSON.parse(text);
    if (payload === null || typeof payload !== 'object') throw new Error('payload is not an object');
    const { checkToolCall } = await import('./lib/vm-guard.mjs');
    // Every harness gets the same matcher: what the call does, never what its text mentions.
    const call = normalize(harness, payload);
    // A call with no tool name, or a shell call with no command, cannot be judged: fail closed
    // instead of letting an empty or renamed payload through.
    if (typeof call.toolName !== 'string' || !call.toolName.trim()) throw new Error('no tool name');
    if (SHELL_TOOL_NAMES.has(call.toolName.toLowerCase()) && !hasCommand(call.toolInput)) throw new Error('shell call without a command');
    const verdict = checkToolCall(call);
    if (verdict.deny) emitDeny(harness, verdict.reason);
    else if (harness === 'cursor') process.stdout.write('{"permission":"allow"}\n');
  } catch {
    emitDeny(harness, FAIL_CLOSED_REASON);
  }
}

main();
