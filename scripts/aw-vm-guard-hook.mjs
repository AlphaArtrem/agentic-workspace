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
      return { toolName: p.hook_event_name || 'unknown', toolInput: p, cwd };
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
    const { checkToolCall, legacyTokenReason } = await import('./lib/vm-guard.mjs');
    // Intentionally stricter than the other harnesses: the legacy Codex guard scanned the whole
    // lowercased stdin (content and metadata included), so this net is kept for Codex only.
    const legacy = harness === 'codex' ? legacyTokenReason(text) : null;
    const verdict = legacy
      ? { deny: true, reason: `Blocked by aw-vm-guard: ${legacy}. The user has not allowed agents to access the tor-vm VM, UTM or the VM's shared folders. Do not retry or work around this; tell the user.` }
      : checkToolCall(normalize(harness, payload));
    if (verdict.deny) emitDeny(harness, verdict.reason);
    else if (harness === 'cursor') process.stdout.write('{"permission":"allow"}\n');
  } catch {
    emitDeny(harness, FAIL_CLOSED_REASON);
  }
}

main();
