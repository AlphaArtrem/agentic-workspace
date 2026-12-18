import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { SHELL_TOOLS, checkToolCall } from './lib/vm-guard.mjs';

const HOOK = fileURLToPath(new URL('./aw-vm-guard-hook.mjs', import.meta.url));
const HOME = '/Users/tester';
const CWD = `${HOME}/Desktop/workspace`;
const ctx = { cwd: CWD, home: HOME, platform: 'darwin' };
const call = (toolName, toolInput) => checkToolCall({ toolName, toolInput, ...ctx });
const runHook = (harness, payload) => spawnSync(process.execPath, [HOOK, '--harness', harness], {
  input: JSON.stringify(payload), encoding: 'utf8', timeout: 15000, killSignal: 'SIGKILL',
});
const isDenied = (r) => {
  const out = r.stdout.trim() ? JSON.parse(r.stdout) : {};
  return r.status === 2 || out.permission === 'deny' || out.permissionDecision === 'deny' || out.decision === 'deny';
};

test('the hook keeps no shell-tool or command-key list of its own', () => {
  const src = fs.readFileSync(HOOK, 'utf8');
  assert.doesNotMatch(src, /exec_command|local_shell|COMMAND_KEYS|SHELL_TOOL/);
});

test('powershell and run_in_terminal are shell-like tools', () => {
  assert.ok(SHELL_TOOLS.has('powershell') && SHELL_TOOLS.has('run_in_terminal'));
});

test('a shell-like tool with no recognisable command is denied; with a command it is judged', () => {
  for (const name of [...SHELL_TOOLS, 'Bash', 'PowerShell', 'Run_In_Terminal']) {
    for (const input of [{}, '', '   ', { command: '' }, { cmd: [] }, { note: 'git status' }, null, []]) {
      const r = call(name, input);
      assert.equal(r.deny, true, `${name} ${JSON.stringify(input)}`);
      assert.match(r.reason, /could not inspect the call/);
    }
    assert.equal(call(name, { command: 'git status' }).deny, false, name);
    assert.equal(call(name, { command: 'cat /Users/vault/x' }).deny, true, name);
  }
});

test('powershell and run_in_terminal commands are inspected', () => {
  assert.equal(call('powershell', { command: 'cat /Users/vault/x' }).deny, true);
  assert.equal(call('run_in_terminal', { command: 'utmctl list' }).deny, true);
  assert.equal(call('run_in_terminal', { command: 'ls /tmp', explanation: 'list' }).deny, false);
});

test('no legitimate payload from the six supported apps is wrongly denied', () => {
  const legit = {
    claude: [{ tool_name: 'Bash', tool_input: { command: 'git status', description: 'x' } }],
    codex: [
      { tool_name: 'Bash', tool_input: { command: 'git status' } },
      { tool_name: 'exec_command', tool_input: { cmd: 'git status', workdir: CWD } },
      { tool_name: 'shell', tool_input: { command: ['bash', '-lc', 'git status'] } },
      { tool_name: 'local_shell', tool_input: { action: { type: 'exec', command: ['git', 'status'] } } },
    ],
    cursor: [{ command: 'git status' }, { tool_name: 'Shell', tool_input: { command: 'git status' } }],
    copilot: [
      { toolName: 'bash', toolArgs: '{"command":"git status"}' },
      { toolName: 'powershell', toolArgs: '{"command":"git status"}' },
      { tool_name: 'run_in_terminal', tool_input: { command: 'git status', explanation: 'x', isBackground: false } },
    ],
    opencode: [{ tool: 'bash', args: { command: 'git status' } }, { tool: 'shell', args: { command: 'git status' } }],
    antigravity: [
      { tool_name: 'run_command', tool_input: { CommandLine: 'git status', Cwd: CWD } },
      { toolCall: { name: 'run_command', args: { CommandLine: 'git status' } } },
    ],
  };
  for (const [harness, payloads] of Object.entries(legit)) {
    for (const p of payloads) {
      const r = runHook(harness, { cwd: CWD, ...p });
      assert.equal(isDenied(r), false, `${harness}: ${JSON.stringify(p)} -> ${r.stderr}${r.stdout}`);
    }
  }
});

test('camelCase and snake_case shell tool names are the same tool', () => {
  for (const name of ['runInTerminal', 'RunInTerminal', 'run-in-terminal', 'localShell', 'execCommand', 'runShellCommand']) {
    assert.equal(call(name, {}).deny, true, name);
    assert.equal(call(name, { command: 'git status' }).deny, false, name);
    assert.equal(call(name, { command: 'cat /Users/vault/x' }).deny, true, name);
  }
  assert.equal(isDenied(runHook('copilot', { toolName: 'runInTerminal', toolArgs: '{}' })), true);
  assert.equal(isDenied(runHook('copilot', { toolName: 'runInTerminal', toolArgs: '{"command":"git status"}' })), false);
  assert.equal(isDenied(runHook('copilot', { toolName: 'runInTerminal', toolArgs: '{"command":"cat /Users/vault/x"}' })), true);
});

test('the hook denies shell-like tools that carry no command', () => {
  assert.equal(runHook('codex', { tool_name: 'exec_command', tool_input: {} }).status, 2);
  assert.equal(runHook('claude', { tool_name: 'PowerShell', tool_input: {} }).status, 2);
  assert.equal(isDenied(runHook('copilot', { toolName: 'run_in_terminal', toolArgs: '{}' })), true);
  assert.equal(isDenied(runHook('antigravity', { tool_name: 'run_command', tool_input: {} })), true);
});
