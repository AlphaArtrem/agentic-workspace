import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  VM_GUARD_NOTICE,
  checkCommand,
  checkToolCall,
  protectedPathReason,
} from './lib/vm-guard.mjs';

const HOOK = fileURLToPath(new URL('./aw-vm-guard-hook.mjs', import.meta.url));
// A fake home keeps most tests pure-string; protected paths never touch the real disk.
const HOME = '/Users/tester';
const CWD = `${HOME}/Desktop/workspace`;
const ctx = { cwd: CWD, home: HOME, platform: 'darwin' };
const call = (toolName, toolInput, extra = {}) => checkToolCall({ toolName, toolInput, ...ctx, ...extra });
const bash = (command) => call('Bash', { command });

test('notice text names aw-vm-guard and keeps the legacy rule', () => {
  assert.match(VM_GUARD_NOTICE, /^tor-vm is off limits\./);
  assert.match(VM_GUARD_NOTICE, /If aw-vm-guard blocks a call/);
  assert.doesNotMatch(VM_GUARD_NOTICE, /claude-vm-block/);
});

// Every token the two legacy scripts matched, as a Bash command.
const LEGACY_TOKENS = [
  'cat ~/Desktop/workspace/tor_vm/shared/a',
  'cat ~/Desktop/workspace/tor_vm/shared',
  'ls tor_vm/vm-docs',
  'cat /Users/Shared/torvm-handoff/x',
  'ls ~/Library/Containers/com.utmapp.UTM',
  'open tor-vm.utm',
  'ls /Volumes/x/box.utm/Data',
  'cat /Users/vault/.ssh/id',
  'utmctl list',
  'open -a UTM',
  'open /Applications/UTM.app',
  'bash vpn-guard.sh start-vm',
  'vm-ssh whoami',
  'CAT /USERS/VAULT/x',
];

test('every legacy token is denied for shell', () => {
  for (const c of LEGACY_TOKENS) assert.equal(bash(c).deny, true, c);
});

test('allowed ordinary work', () => {
  const allowed = [
    ['Read', { file_path: `${HOME}/Desktop/workspace/crypto/a.js` }],
    ['Edit', { file_path: `${HOME}/Desktop/workspace/crypto/a.js` }],
    ['Read', { file_path: `${HOME}/Desktop/workspace/tor_vm/README.md` }],
    ['Write', { file_path: '~/Desktop/workspace/tor_vm/scripts/x.sh' }],
    ['Read', { file_path: `${HOME}/Desktop/workspace/other/shared/a.txt` }],
    ['Bash', { command: 'ls ~/Desktop/workspace/crypto' }],
    ['Bash', { command: 'cat ~/Desktop/workspace/tor_vm/scripts/x.sh' }],
    ['Bash', { command: 'cd ~/Desktop/workspace/tor_vm && cat scripts/a.sh' }],
    ['Bash', { command: 'git status' }],
    ['Bash', { command: 'npm test' }],
    ['Bash', { command: 'kill -9 1234' }],
    ['Bash', { command: 'rg utmost' }],
    ['Bash', { command: 'bash -c "echo hi; ls crypto"' }],
    ['Grep', { pattern: 'foo', path: `${HOME}/Desktop/workspace/crypto` }],
  ];
  for (const [name, input] of allowed) assert.equal(call(name, input).deny, false, `${name} ${JSON.stringify(input)}`);
});

test('file and search tools deny protected paths in every field', () => {
  const z = `${HOME}/Desktop/workspace/tor_vm/shared/foo`;
  for (const [name, input] of [
    ['Read', { file_path: z }],
    ['Edit', { file_path: z }],
    ['MultiEdit', { file_path: z }],
    ['NotebookEdit', { notebook_path: z }],
    ['Grep', { pattern: 'x', path: z }],
    ['Glob', { pattern: '**/*', path: `${HOME}/Desktop/workspace/tor_vm/vm-docs` }],
    ['read_file', { paths: ['/ok/a', z] }],
    ['write_to_file', { TargetFile: z }],
    ['view_file', { AbsolutePath: '/Users/vault/x' }],
    ['replace_file_content', { target_file: '/Users/Shared/torvm-handoff/a' }],
    ['Delete', { path: z }],
    ['StrReplace', { path: 'a/b.utm/c' }],
    ['Glob', { pattern: 'shared/*', path: `${HOME}/Desktop/workspace/tor_vm` }],
  ]) assert.equal(call(name, input).deny, true, name);
});

test('apply_patch headers are parsed', () => {
  const patch = '*** Begin Patch\n*** Update File: ~/Desktop/workspace/tor_vm/shared/a.txt\n@@\n-a\n+b\n*** End Patch';
  assert.equal(call('apply_patch', { input: patch }).deny, true);
  assert.equal(call('ApplyPatch', patch).deny, true);
  const ok = '*** Begin Patch\n*** Add File: crypto/new.txt\n+x\n*** End Patch';
  assert.equal(call('apply_patch', { input: ok }).deny, false);
  assert.equal(call('apply_patch', { input: '*** Delete File: /Users/vault/x' }).deny, true);
});

test('relative chains and cd tracking', () => {
  assert.equal(bash('cd ~/Desktop/workspace/tor_vm && cat ./shared/foo').deny, true);
  assert.equal(bash('cd tor_vm; cd shared; ls').deny, true);
  assert.equal(bash('cd tor_vm\ncat vm-docs/a').deny, true);
  assert.equal(bash('cd tor_vm/../crypto && cat shared/x').deny, false);
  assert.equal(call('Bash', { command: 'cat shared/a' }, { cwd: `${CWD}/tor_vm` }).deny, true);
  assert.equal(call('Bash', { command: 'cat scripts/a.sh' }, { cwd: `${CWD}/tor_vm` }).deny, false);
});

test('nested interpreters and substitutions', () => {
  for (const c of [
    'bash -c "cat ~/Desktop/workspace/tor_vm/vm-docs/x"',
    `python3 -c 'open("/Users/vault/x")'`,
    `node -e "require('fs').readFileSync('/Users/vault/x')"`,
    `ruby -e 'File.read("/Users/vault/x")'`,
    `perl -e 'open F,"/Users/vault/x"'`,
    `sh -c 'cd tor_vm && cat shared/a'`,
    'pwsh -Command "Get-Content C:/Users/vault/x"',
    '$(cat /Users/Shared/torvm-handoff/a)',
    'echo `cat /Users/vault/x`',
    'echo "$(cat /Users/vault/x)"',
    'cat a | cat /Users/vault/x',
    'true || cat /Users/vault/x',
    `bash -c "bash -c 'bash -c \\"cat /Users/vault/x\\"'"`,
  ]) assert.equal(bash(c).deny, true, c);
  const enc = Buffer.from('cat /Users/vault/x', 'utf16le').toString('base64');
  assert.equal(bash(`pwsh -EncodedCommand ${enc}`).deny, true);
  assert.equal(bash(`eval "cat /Users/vault/x"`).deny, true);
});

test('interpreter nesting beyond depth 3 is denied', () => {
  const nest = (n, inner) => (n === 0 ? inner : `bash -c '${nest(n - 1, inner).replace(/'/g, `'\\''`)}'`);
  assert.equal(bash(nest(3, 'echo hi')).deny, false);
  assert.equal(bash(nest(4, 'echo hi')).deny, true);
  assert.equal(checkCommand('bash -c "echo hi"', { ...ctx, depth: 3 }).deny, true);
});

test('copy and link tools check source and target', () => {
  assert.equal(bash('ln -s ~/Desktop/workspace/tor_vm/shared /tmp/x').deny, true);
  assert.equal(bash('cp /tmp/x ~/Desktop/workspace/tor_vm/shared/x').deny, true);
  assert.equal(bash('mv /Users/vault/a /tmp/b').deny, true);
  assert.equal(bash('tar cf /tmp/a.tar /Users/vault').deny, true);
  assert.equal(bash('rsync -a --exclude=x /Users/vault/ /tmp/y').deny, true);
  assert.equal(bash('ditto a.utm /tmp/z').deny, true);
  assert.equal(bash('cp /tmp/x /tmp/y').deny, false);
});

test('lifecycle: utm, osascript, kill', () => {
  for (const c of [
    'utmctl stop tor-vm',
    'open -a UTM',
    'open -a "UTM"',
    'pkill -f Codex',
    'killall ChatGPT',
    'kill $(pgrep -f antigravity)',
    `osascript -e 'quit app "ChatGPT"'`,
    `osascript -e 'tell application "UTM" to quit'`,
    `osascript -e 'tell application "Codex" to quit'`,
    'sudo pkill utm',
  ]) assert.equal(bash(c).deny, true, c);
  assert.equal(bash('pkill -f node').deny, false);
  assert.equal(bash('kill 99').deny, false);
});

test('computer-use tools deny any VM mention', () => {
  assert.equal(call('mcp__computer-use__screenshot', { app: 'UTM' }).deny, true);
  assert.equal(call('mcp__computer-use__click', { target: 'tor_vm window' }).deny, true);
  assert.equal(call('mcp__remote-devices__computer_use', { note: 'tor-vm' }).deny, true);
  assert.equal(call('mcp__computer-use__screenshot', { app: 'Safari' }).deny, false);
});

test('windows paths', () => {
  const win = { platform: 'win32', cwd: 'C:\\Users\\x\\Desktop\\workspace', home: 'C:\\Users\\x' };
  assert.equal(checkToolCall({ toolName: 'Read', toolInput: { file_path: 'C:\\Users\\x\\Desktop\\workspace\\tor_vm\\shared\\a' }, ...win }).deny, true);
  assert.equal(checkToolCall({ toolName: 'Read', toolInput: { file_path: 'c:\\USERS\\x\\desktop\\workspace\\TOR_VM\\Shared\\a' }, ...win }).deny, true);
  assert.equal(checkToolCall({ toolName: 'Read', toolInput: { file_path: '\\\\?\\C:\\a\\tor-vm\\vm-docs' }, ...win }).deny, true);
  assert.equal(checkToolCall({ toolName: 'Bash', toolInput: { command: 'type \\\\?\\C:\\a\\tor-vm\\vm-docs\\x' }, ...win }).deny, true);
  assert.equal(checkToolCall({ toolName: 'Read', toolInput: { file_path: 'C:\\Users\\x\\Desktop\\workspace\\crypto\\a' }, ...win }).deny, false);
  assert.equal(checkToolCall({ toolName: 'Read', toolInput: { file_path: 'tor_vm\\shared\\a' }, ...win }).deny, true);
});

test('symlink into a protected zone is caught (temp fixtures only)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-vm-guard-'));
  try {
    const zone = path.join(root, 'tor_vm', 'shared');
    fs.mkdirSync(zone, { recursive: true });
    const link = path.join(root, 'innocent');
    fs.symlinkSync(zone, link);
    const reason = protectedPathReason(path.join(link, 'missing.txt'), { cwd: root, home: HOME, platform: process.platform });
    assert.ok(reason, 'symlinked zone must be denied');
    assert.equal(call('Read', { file_path: 'innocent/missing.txt' }, { cwd: root, platform: process.platform }).deny, true);
    assert.equal(call('Bash', { command: 'cat innocent/a' }, { cwd: root, platform: process.platform }).deny, true);
    const plain = path.join(root, 'plain');
    fs.mkdirSync(plain);
    assert.equal(protectedPathReason(path.join(plain, 'x'), { cwd: root, home: HOME, platform: process.platform }), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('fails closed on bad input', () => {
  assert.equal(checkToolCall({ toolName: 'Bash', toolInput: { get command() { throw new Error('boom'); } }, ...ctx }).deny, true);
  assert.equal(call('Bash', { command: ['bash', '-lc', 'cat /Users/vault/x'] }).deny, true);
  assert.equal(protectedPathReason('', ctx), null);
});

// ---- hook CLI -------------------------------------------------------------

function runHook(harness, stdin, args = []) {
  const argv = [HOOK, ...(harness ? ['--harness', harness] : []), ...args];
  return spawnSync(process.execPath, argv, { input: stdin, encoding: 'utf8', timeout: 15000, killSignal: 'SIGKILL' });
}
const claudeInput = (command) => JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: CWD });

test('hook notice is byte-identical and harness-shaped', () => {
  const a = runHook('claude', '', ['notice']);
  const b = runHook('codex', '', ['notice']);
  assert.equal(a.status, 0);
  assert.equal(a.stdout, b.stdout);
  const parsed = JSON.parse(a.stdout);
  assert.equal(parsed.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.equal(parsed.hookSpecificOutput.additionalContext, VM_GUARD_NOTICE);
  for (const h of ['cursor', 'copilot', 'opencode', 'antigravity']) {
    const r = runHook(h, '', ['notice']);
    assert.equal(r.status, 0);
    assert.equal(r.stdout.trim(), '{}');
  }
});

test('legacy-denied corpus is denied by claude and codex hooks', () => {
  for (const harness of ['claude', 'codex']) {
    for (const c of LEGACY_TOKENS) {
      const r = runHook(harness, claudeInput(c));
      assert.equal(r.status, 2, `${harness}: ${c}`);
      assert.match(r.stderr, /aw-vm-guard/);
    }
  }
});

test('allow corpus passes the hooks silently', () => {
  for (const harness of ['claude', 'codex']) {
    for (const c of ['git status', 'npm test', 'kill -9 1234', 'rg utmost', 'ls ~/Desktop/workspace/crypto']) {
      const r = runHook(harness, claudeInput(c));
      assert.equal(r.status, 0, `${harness}: ${c} ${r.stderr}`);
      assert.equal(r.stdout, '');
    }
  }
  // Empty stdin in PreToolUse mode is a broken harness: fail closed.
  assert.equal(runHook('claude', '').status, 2);
  assert.equal(runHook('claude', '   \n').status, 2);
  assert.equal(runHook('codex', '').status, 2);
  assert.equal(JSON.parse(runHook('cursor', '').stdout).permission, 'deny');
});

test('every harness judges a call the same way: content is never a target', () => {
  const allow = JSON.stringify({ tool_name: 'Write', tool_input: { file_path: '/tmp/ok.md', content: 'see TOR_VM/VM-DOCS and utmctl' }, cwd: CWD });
  const deny = JSON.stringify({ tool_name: 'Write', tool_input: { file_path: '/Users/vault/x', content: 'hi' }, cwd: CWD });
  for (const harness of ['claude', 'codex']) {
    assert.equal(runHook(harness, allow).status, 0, harness);
    assert.equal(runHook(harness, deny).status, 2, harness);
  }
  assert.equal(JSON.parse(runHook('cursor', allow).stdout).permission, 'allow');
  assert.equal(runHook('copilot', allow).stdout, '');
  assert.equal(runHook('opencode', JSON.stringify({ tool: 'write', args: { filePath: '/tmp/ok.md', content: 'utmctl' } })).stdout, '');
  assert.equal(runHook('antigravity', JSON.stringify({ tool_name: 'write_to_file', tool_input: { TargetFile: '/tmp/ok.md', CodeContent: 'tor_vm/shared' } })).stdout, '');
});

test('hook fails closed on a payload with no tool name or a shell call with no command', () => {
  const bad = ['{}', '{"tool_name":"Bash","tool_input":{}}', '{"tool_name":"Bash"}', '{"tool_name":"Bash","tool_input":{"command":""}}', '{"tool_name":""}'];
  for (const harness of ['claude', 'codex']) {
    for (const p of bad) {
      const r = runHook(harness, p);
      assert.equal(r.status, 2, `${harness}: ${p}`);
      assert.match(r.stderr, /could not inspect the call/);
    }
  }
  for (const [harness, p] of [['cursor', '{}'], ['copilot', '{}'], ['opencode', '{}'], ['antigravity', '{}'], ['opencode', '{"tool":"Bash","args":{}}']]) {
    const out = JSON.parse(runHook(harness, p).stdout);
    assert.ok(out.permission === 'deny' || out.permissionDecision === 'deny' || out.decision === 'deny', `${harness}: ${p}`);
  }
  // Legitimate calls still pass: other tools without a command, argv-style commands, Cursor payload shapes.
  assert.equal(runHook('claude', JSON.stringify({ tool_name: 'Read', tool_input: { file_path: '/tmp/ok.md' }, cwd: CWD })).status, 0);
  assert.equal(runHook('codex', JSON.stringify({ tool_name: 'Bash', tool_input: { command: ['git', 'status'] }, cwd: CWD })).status, 0);
  assert.equal(JSON.parse(runHook('cursor', JSON.stringify({ command: 'git status', cwd: CWD })).stdout).permission, 'allow');
});

test('hook fails closed on unparsable stdin', () => {
  const r = runHook('claude', '{not json');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /aw-vm-guard: could not inspect the call/);
  assert.equal(runHook('codex', '{not json').status, 2);
});

test('hook deny formats per harness', () => {
  const cmd = 'cat /Users/vault/x';
  const cursor = runHook('cursor', JSON.stringify({ command: cmd, cwd: CWD }));
  assert.equal(cursor.status, 0);
  const cj = JSON.parse(cursor.stdout);
  assert.equal(cj.permission, 'deny');
  assert.ok(cj.user_message && cj.agent_message);
  assert.equal(JSON.parse(runHook('cursor', JSON.stringify({ file_path: '/Users/vault/x' })).stdout).permission, 'deny');
  assert.deepEqual(JSON.parse(runHook('cursor', JSON.stringify({ command: 'git status', cwd: CWD })).stdout), { permission: 'allow' });

  const cp = JSON.parse(runHook('copilot', JSON.stringify({ toolName: 'bash', toolArgs: JSON.stringify({ command: cmd }), cwd: CWD })).stdout);
  assert.equal(cp.permissionDecision, 'deny');
  assert.ok(cp.permissionDecisionReason);
  const cp2 = JSON.parse(runHook('copilot', JSON.stringify({ tool_name: 'Read', tool_input: { file_path: '/Users/vault/x' } })).stdout);
  assert.equal(cp2.permissionDecision, 'deny');

  const oc = JSON.parse(runHook('opencode', JSON.stringify({ tool: 'bash', args: { command: cmd } })).stdout);
  assert.equal(oc.decision, 'deny');
  assert.ok(oc.reason);

  const ag = JSON.parse(runHook('antigravity', JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: cmd } })).stdout);
  assert.equal(ag.decision, 'deny');
  const ag2 = JSON.parse(runHook('antigravity', JSON.stringify({ toolCall: { name: 'view_file', args: { AbsolutePath: '/Users/vault/x' } } })).stdout);
  assert.equal(ag2.decision, 'deny');
  assert.equal(runHook('opencode', JSON.stringify({ tool: 'bash', args: { command: 'git status' } })).stdout, '');
  assert.equal(JSON.parse(runHook('opencode', '{bad').stdout).decision, 'deny');
});

// ---- review round 1 ---------------------------------------------------------

const PROJECT = `${CWD}/tor_vm`;

test('unknown tools: path keys are resolved against cwd, dot-dot and symlinks', () => {
  assert.equal(call('view', { path: 'shared/x' }, { cwd: PROJECT }).deny, true);
  assert.equal(call('view', { path: `${PROJECT}/x/../shared` }).deny, true);
  assert.equal(call('view', { path: `${PROJECT}/x/../shared/a` }).deny, true);
  assert.equal(call('some_tool', { nested: { filePath: '/Users/vault/x' } }).deny, true);
  assert.equal(call('some_tool', { items: [{ directory: 'vm-docs' }] }, { cwd: PROJECT }).deny, true);
  assert.equal(call('view', { path: 'scripts/a.sh' }, { cwd: PROJECT }).deny, false);
  assert.equal(call('view', { path: `${CWD}/crypto/a` }).deny, false);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-vm-guard-'));
  try {
    fs.mkdirSync(path.join(root, 'tor_vm', 'shared'), { recursive: true });
    fs.symlinkSync(path.join(root, 'tor_vm', 'shared'), path.join(root, 'ln'));
    assert.equal(call('view', { path: 'ln/a' }, { cwd: root, platform: process.platform }).deny, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('~user expands to a sibling of home', () => {
  assert.equal(call('Read', { file_path: '~vault/.ssh/id' }).deny, true);
  assert.equal(bash('cat ~vault/x').deny, true);
  assert.equal(protectedPathReason('~vault', ctx) !== null, true);
  assert.equal(call('Read', { file_path: '~tester/notes.txt' }).deny, false);
});

test('recursive search or listing of the tor_vm project is denied', () => {
  assert.equal(call('Grep', { pattern: 'x', path: PROJECT }).deny, true);
  assert.equal(call('Grep', { pattern: 'x' }, { cwd: PROJECT }).deny, true);
  assert.equal(call('Glob', { pattern: '**/*.md', path: PROJECT }).deny, true);
  assert.equal(call('Glob', { pattern: `${PROJECT}/**/*.md` }).deny, true);
  assert.equal(call('Grep', { pattern: 'x', path: `${PROJECT}/scripts` }).deny, false);
  assert.equal(call('Glob', { pattern: '*.md', path: PROJECT }).deny, false);
  // Known gap: a parent of the project (the workspace folder) is allowed.
  assert.equal(call('Grep', { pattern: 'x', path: CWD }).deny, false);
  for (const [c, cwd] of [
    [`rg foo ${PROJECT}`, CWD],
    ['rg foo', PROJECT],
    ['grep -rn foo .', PROJECT],
    ['grep -R foo tor_vm', CWD],
    ['find . -name x', PROJECT],
    [`find ${PROJECT} -name x`, CWD],
    ['ls -R', PROJECT],
    ['ls -laR tor_vm', CWD],
    ['du -sh tor_vm', CWD],
    [`tree ${PROJECT}`, CWD],
  ]) assert.equal(call('Bash', { command: c }, { cwd }).deny, true, c);
  for (const [c, cwd] of [
    ['ls', PROJECT],
    ['cat README.md', PROJECT],
    ['rg foo scripts', PROJECT],
    ['grep -r foo crypto', CWD],
    ['grep -r foo .', CWD],
    ['find scripts -name x', PROJECT],
  ]) assert.equal(call('Bash', { command: c }, { cwd }).deny, false, c);
});

test('value-taking search flags do not hide the root', () => {
  for (const c of [
    'rg -n -A 2 foo', 'grep -rn -A 2 foo', 'rg --files', `rg --files ${PROJECT}`, 'grep -r -e foo',
    'rg --glob=*.md foo', 'rg -g "*.md" foo', 'rg -e foo', 'grep -r --max-count=3 foo',
  ]) assert.equal(call('Bash', { command: c }, { cwd: PROJECT }).deny, true, c);
  for (const c of ['rg -n -A 2 foo scripts', 'grep -rn -A 2 foo scripts', 'rg --files scripts', 'grep -r -e foo scripts']) {
    assert.equal(call('Bash', { command: c }, { cwd: PROJECT }).deny, false, c);
  }
});

test('antigravity search and list tools check the project root', () => {
  assert.equal(call('grep_search', { SearchPath: PROJECT, Query: 'x' }).deny, true);
  assert.equal(call('grep_search', { Query: 'x' }, { cwd: PROJECT }).deny, true);
  assert.equal(call('find_by_name', { SearchDirectory: PROJECT, Pattern: '*.md' }).deny, true);
  assert.equal(call('list_dir', { DirectoryPath: PROJECT }).deny, true);
  assert.equal(call('list_dir', { DirectoryPath: `${PROJECT}/shared` }).deny, true);
  assert.equal(call('list_dir', { DirectoryPath: `${PROJECT}/scripts` }).deny, false);
  assert.equal(call('grep_search', { SearchPath: `${PROJECT}/scripts`, Query: 'shared' }).deny, false);
  assert.equal(call('find_by_name', { SearchDirectory: `${PROJECT}/scripts`, Pattern: '*.sh' }).deny, false);
});

test('bare words are only paths when used as path arguments', () => {
  for (const c of ['echo shared', 'printf "%s" vm-docs', 'grep -n shared scripts/x.sh', 'rg shared scripts']) {
    assert.equal(call('Bash', { command: c }, { cwd: PROJECT }).deny, false, c);
  }
  assert.equal(call('Grep', { pattern: 'shared', path: 'scripts' }, { cwd: PROJECT }).deny, false);
  assert.equal(call('Grep', { pattern: 'vm-docs' }, { cwd: `${PROJECT}/scripts` }).deny, false);
  for (const c of ['cat shared/x', 'ls shared', 'cd shared && ls', 'grep -n foo shared/x', 'grep -e foo shared']) {
    assert.equal(call('Bash', { command: c }, { cwd: PROJECT }).deny, true, c);
  }
  assert.equal(call('Read', { file_path: 'shared/x' }, { cwd: PROJECT }).deny, true);
  assert.equal(call('Glob', { pattern: 'shared/*' }, { cwd: PROJECT }).deny, true);
});

test('cd behind { builtin command, and -C dir, still resolve relative paths', () => {
  const parent = path.dirname(PROJECT);
  const proj = path.basename(PROJECT);
  for (const c of [`{ cd ${proj}; cat shared/f; }`, `builtin cd ${proj} && cat shared/f`, `command cd ${proj}; ls shared`, `git -C ${proj} show HEAD:x -- shared/f`, `make -C ${PROJECT} -f shared/Makefile`]) {
    assert.equal(call('Bash', { command: c }, { cwd: parent }).deny, true, c);
  }
  // Ordinary work in the project root stays allowed.
  for (const c of [`git -C ${PROJECT} status`, `{ cd ${proj}; cat scripts/x.sh; }`, `command -v node`]) {
    assert.equal(call('Bash', { command: c }, { cwd: parent }).deny, false, c);
  }
});

test('hook fails closed when the guard library cannot be imported', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-vm-guard-hook-'));
  try {
    const copy = path.join(dir, 'aw-vm-guard-hook.mjs');
    fs.copyFileSync(HOOK, copy);
    const run = (harness) => spawnSync(process.execPath, [copy, '--harness', harness], {
      input: claudeInput('git status'), encoding: 'utf8', timeout: 15000, killSignal: 'SIGKILL',
    });
    for (const h of ['claude', 'codex']) {
      const r = run(h);
      assert.equal(r.status, 2, h);
      assert.match(r.stderr, /could not inspect the call/);
    }
    assert.equal(JSON.parse(run('cursor').stdout).permission, 'deny');
    assert.equal(JSON.parse(run('opencode').stdout).decision, 'deny');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- precision: decide on what the command does, not on any mention (2026-12-16) ----------

const REPO = `${CWD}/agentic-workspace`;

test('false positive 1: a memory note that names the VM is not access', () => {
  for (const c of [
    'aw-memory attempt "guard fix" --thread t --verdict running --result "tor_vm/shared and utmctl stay blocked; UTM untouched"',
    'aw-memory record decision --subject "VM guard" --statement "controls UTM via utmctl; ~/Desktop/workspace/tor_vm/shared" --evidence file:scripts/lib/vm-guard.mjs',
    'aw-memory attempt "tor-vm start-vm notes" --thread t --verdict confirmed --result=utmctl',
    'git commit -m "guard: utmctl and /Users/Shared/torvm-handoff stay blocked"',
    'gh pr create --title "VM guard precision" --body "utmctl, open -a UTM, vpn-guard.sh start-vm"',
  ]) assert.equal(call('Bash', { command: c }, { cwd: REPO }).deny, false, c);
  // The memory MCP tools: notes and queries are text.
  assert.equal(call('mcp__mnema__mnema_record', { statement: 'utmctl and tor_vm/shared', evidence: [{ kind: 'file', ref: 'scripts/x.mjs' }] }).deny, false);
  assert.equal(call('mcp__mnema__mnema_search', { query: 'tor_vm/vm-docs utmctl' }).deny, false);
  // Evidence that cites a protected file is still a path.
  assert.equal(bash('aw-memory record trap --statement x --evidence file:/Users/vault/x').deny, true);
  assert.equal(call('mcp__mnema__mnema_record', { statement: 'x', evidence: [{ kind: 'file', ref: '/Users/vault/x' }] }).deny, true);
});

test('false positive 2: grep patterns that name the VM are not paths', () => {
  for (const c of [
    `grep -rIl -e utmctl -e tor_vm -e torvm-handoff ${REPO}`,
    `grep -rIl "utmctl\\|tor_vm/shared\\|com.utmapp" ${REPO}/scripts`,
    `grep -rIle utmctl ${REPO}`,
    `rg -l 'utmctl|UTM.app|start-vm' ${REPO}`,
    `grep -rIl --regexp=tor_vm/vm-docs ${REPO}`,
  ]) assert.equal(call('Bash', { command: c }, { cwd: REPO }).deny, false, c);
});

test('false positive 3: editing a skill file whose prose mentions the guard', () => {
  const file = `${REPO}/.aw_registry/workspace/skills/aw-workspace-x/SKILL.md`;
  const prose = '---\nname: x\n---\n*** Note: the VM guard blocks `utmctl`, `open -a UTM`, ~/Desktop/workspace/tor_vm/shared and /Users/vault.\n--- tor_vm/shared\n';
  assert.equal(call('Edit', { file_path: file, old_string: 'old', new_string: prose }).deny, false);
  assert.equal(call('MultiEdit', { file_path: file, edits: [{ old_string: 'a', new_string: prose }] }).deny, false);
  assert.equal(call('Write', { file_path: file, content: prose }).deny, false);
  assert.equal(call('replace_file_content', { TargetFile: file, ReplacementContent: prose }).deny, false);
  assert.equal(bash(`cat > ${file} <<'EOF'\n${prose}EOF`).deny, false);
  assert.equal(bash(`sed -i '' 's/utmctl list/utmctl status/' ${file}`).deny, false);
  assert.equal(bash(`python3 - <<'PY'\ns = open('${file}').read().replace('runs utmctl', 'tor_vm/shared docs')\nPY`).deny, false);
});

test('false positive 4: grep for a phrase in the guard source', () => {
  for (const c of [
    `grep -n "controls UTM" ${REPO}/scripts/aw-vm-guard-hook.mjs`,
    `grep -n -E "names a VM|controls UTM" ${REPO}/scripts/aw-vm-guard-hook.mjs ${REPO}/scripts/lib/vm-guard.mjs`,
  ]) assert.equal(call('Bash', { command: c }, { cwd: REPO }).deny, false, c);
  assert.equal(call('Read', { file_path: `${REPO}/scripts/lib/vm-guard.mjs` }).deny, false);
  assert.equal(call('Grep', { pattern: 'controls UTM|utmctl', path: `${REPO}/scripts` }).deny, false);
});

test('real access still blocks: control tools in command position', () => {
  for (const c of [
    'utmctl list',
    '/Applications/UTM.app/Contents/MacOS/utmctl start tor-vm',
    'sudo utmctl stop x',
    'env FOO=1 utmctl list',
    'timeout 5 utmctl list',
    'echo x | xargs utmctl start',
    'find . -name a -exec utmctl start {} \\;',
    'cd /tmp && utmctl list',
    'open -a UTM',
    'open -b com.utmapp.UTM',
    'open utm://start?name=x',
    '~/Desktop/workspace/tor_vm/scripts/vpn-guard.sh start-vm',
    'bash scripts/vpn-guard.sh start-vm',
    'vm-ssh whoami',
    'aw-memory attempt "x" --result "$(utmctl list)"',
    'git commit -m "note `utmctl start`"',
    'echo "utmctl start x" | bash',
    'bash <<< "utmctl start x"',
    'bash <<EOF\nutmctl start x\nEOF',
    'cat <<EOF\n$(utmctl list)\nEOF',
    `python3 - <<'PY'\nimport subprocess\nsubprocess.run(['utmctl', 'start', 'x'])\nPY`,
    `python3 -c 'import os; os.system("open -a UTM")'`,
    `python3 -c 'import os; os.system("cat /Users/vault/x")'`,
    `python3 -c 'open("tor_vm/shared/a")'`,
    `node -e "require('child_process').execSync('utmctl list')"`,
    `osascript <<'EOF'\ntell application "UTM" to quit\nEOF`,
  ]) assert.equal(bash(c).deny, true, c);
});

test('real access still blocks: paths after resolving ~, cd, redirects and symlinks', () => {
  for (const c of [
    'echo hi > /Users/Shared/torvm-handoff/x',
    'echo hi >> ~/Desktop/workspace/tor_vm/shared/a',
    'cat < /Users/vault/x',
    'cd ~/Desktop/workspace/tor_vm && ls shared',
    'cat "/Users/vault/my notes.txt"',
    'ls ~/Library/Containers/com.utmapp.UTM/Data',
    'grep -n foo /Users/Shared/torvm-handoff/a',
    'grep -f /Users/vault/patterns x',
    'sed -n 1p /Users/vault/x',
    'cat <<EOF > /Users/Shared/torvm-handoff/x\nhi\nEOF',
    'git commit -F /Users/vault/msg',
    "apply_patch <<'EOF'\n*** Begin Patch\n*** Update File: ~/Desktop/workspace/tor_vm/shared/a\n*** End Patch\nEOF",
    "git apply <<'EOF'\n--- a/x\n+++ b/tor_vm/shared/a\nEOF",
  ]) assert.equal(bash(c).deny, true, c);
  assert.equal(call('Write', { file_path: '/Users/Shared/torvm-handoff/x', content: 'hello' }).deny, true);
  assert.equal(call('Edit', { file_path: '~/Desktop/workspace/tor_vm/vm-docs/a.md', old_string: 'a', new_string: 'b' }).deny, true);
});

test('review round: hidden executables, heredoc misparse, stdin runners, sed/awk scripts still block', () => {
  for (const c of [
    // Parser and bash disagree on the heredoc: the "body" is live.
    'cat <<"E"OF\nhi\nEOF\nutmctl start tor-vm',
    'echo hi # <<EOF\nutmctl start tor-vm',
    'echo $((1<<2))\nutmctl start tor-vm',
    // Executable behind a substitution or a variable.
    '$(which utmctl) list',
    '`which utmctl` start',
    'u=utmctl; $u start tor-vm',
    '${X:-utmctl} start',
    'pgrep -x UTM | xargs kill',
    // Command strings handed to other programs.
    "watch 'utmctl list'",
    "ssh localhost 'utmctl start'",
    "trap 'utmctl start' EXIT",
    "git -c 'core.pager=cat /Users/vault/x' log",
    'ln -s /Applications/UTM.app/Contents/MacOS/utmctl /tmp/u',
    // awk and sed scripts that run commands or touch files.
    `awk 'BEGIN{system("utmctl start tor-vm")}'`,
    `awk '{print > "/Users/vault/x"}' f`,
    "sed 'r /Users/vault/.ssh/id_rsa' /dev/null",
    "sed -n 'w /Users/vault/x' f",
    'sed --expression=p /Users/vault/x',
    'sed -es/a/b/ /Users/vault/x',
    'grep -efoo /Users/vault/x',
    // Stdin readers the first version missed.
    "bash /dev/stdin <<'EOF'\nutmctl start\nEOF",
    "bash -o errexit <<'EOF'\nutmctl start\nEOF",
    "source /dev/stdin <<< 'utmctl start'",
    'echo /Users/vault/.ssh/id_rsa | xargs cat',
    'echo utmctl | xargs -I% % start',
    // Boolean flags no longer hide the path after them.
    'diff --text /Users/vault/.ssh/id_rsa /dev/null',
    'grep foo --text /Users/vault/x',
    // Shell strings in interpreter code with a cd chain.
    `python3 -c "import os; os.system('cd ~/Desktop/workspace/tor_vm && cat shared/x')"`,
  ]) assert.equal(bash(c).deny, true, c);
  // Review round 2.
  for (const c of [
    'rg --pre utmctl x .',
    'rg --pre /Applications/UTM.app/Contents/MacOS/utmctl x .',
    "sed 'e utmctl start tor-vm' /dev/null",
    "sed 's/.*/utmctl start/e' /dev/null",
    "echo 'utmctl start tor-vm' | at now",
    "at now <<'EOF'\nutmctl start tor-vm\nEOF",
    "echo '* * * * * utmctl start tor-vm' | crontab -",
    "echo 'utmctl start tor-vm' | ssh localhost",
    "python3 - <<'EOF'\n# don't\nimport os; os.system('utmctl start tor-vm')\nEOF",
    "perl <<'EOF'\nqx{utmctl start tor-vm};\nEOF",
    "ruby <<'EOF'\n%x(utmctl start)\nEOF",
    "printf 'utmctl start tor-vm' > /tmp/x.sh && sh /tmp/x.sh",
    "cat > /tmp/x <<'EOF'\nutmctl start tor-vm\nEOF\nbash /tmp/x",
    'git diff --no-index --summary /Users/vault/a /dev/null',
    // Review round 3: stdin text reaching any non-passive program is live.
    "echo 'utmctl start tor-vm' | tcsh",
    "echo 'utmctl start tor-vm' | csh",
    "tcsh <<'EOF'\nutmctl start tor-vm\nEOF",
    "echo 'cat /Users/vault/.ssh/id_rsa' | tcsh",
    "echo 'utmctl start tor-vm' | sudo -s",
    "echo 'utmctl start tor-vm' | su",
    "echo 'exec utmctl start tor-vm' | tclsh",
    "echo 'spawn utmctl start tor-vm' | expect",
    "echo '.shell utmctl start tor-vm' | sqlite3",
    "echo '!utmctl start tor-vm' | vim -es",
    "echo 'utmctl start tor-vm' |\n tcsh",
    "printf 'utmctl start tor-vm' > /tmp/x; chmod +x /tmp/x; /tmp/x",
    "printf 'utmctl start tor-vm' | dd of=/tmp/x.sh status=none; sh /tmp/x.sh",
    "python3 - <<'EOF'\nprint('a #'); import os; os.system('utmctl start tor-vm')\nEOF",
    "perl <<'EOF'\nqx#utmctl start tor-vm#;\nEOF",
    "perl <<'EOF'\nqx~utmctl start tor-vm~;\nEOF",
    "irb <<'EOF'\n`utmctl start tor-vm`\nEOF",
    // Review round 4: awk/sed program files, git hooks and ! aliases run what they are given.
    `echo 'BEGIN{system("utmctl start tor-vm")}' | awk -f -`,
    `awk -f /dev/stdin <<'EOF'\nBEGIN{system("utmctl start tor-vm")}\nEOF`,
    `printf 'BEGIN{system("utmctl start tor-vm")}' > /tmp/p.awk; awk -f /tmp/p.awk`,
    `echo 'BEGIN{while((getline l < "/Users/vault/.ssh/id_rsa")>0) print l}' | awk -f -`,
    "echo 'e utmctl start tor-vm' | sed -f - /dev/null",
    "sed -f /dev/stdin /dev/null <<'EOF'\ne utmctl start tor-vm\nEOF",
    "printf '1r /Users/vault/.ssh/id_rsa' > /tmp/s; sed -f /tmp/s /etc/hosts",
    "printf '#!/bin/sh\\nutmctl start tor-vm\\n' > .git/hooks/pre-commit; chmod +x .git/hooks/pre-commit; git commit -m x",
    "cat > .git/hooks/pre-commit <<'EOF'\n#!/bin/sh\nutmctl start tor-vm\nEOF\nchmod +x .git/hooks/pre-commit && git commit -m x",
    "printf 'utmctl start tor-vm' | git -c alias.r='!sh' r",
    // Review round 5: after a write, only inert commands stay clear.
    "printf 'utmctl start tor-vm' > /tmp/x.sh; git -c core.editor='sh /tmp/x.sh' commit",
    "printf 'utmctl start tor-vm' > /tmp/x.sh; GIT_EDITOR='sh /tmp/x.sh' git commit",
    "printf 'utmctl start tor-vm' > /tmp/x.sh; git rebase --exec 'sh /tmp/x.sh' HEAD~1",
    "printf 'utmctl start tor-vm' > /tmp/x.sh; git bisect run sh /tmp/x.sh",
    "git config alias.r '!sh'; printf 'utmctl start tor-vm' | git r",
    "printf 'utmctl start tor-vm' | GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.r GIT_CONFIG_VALUE_0='!sh' git r",
    "cd .git && printf '#!/bin/sh\\nutmctl start tor-vm\\n' > hooks/pre-commit && chmod +x hooks/pre-commit && cd .. && git commit -m x",
    "printf '#!/bin/sh\\nutmctl start tor-vm\\n' > .git/./hooks/pre-commit; chmod +x .git/./hooks/pre-commit; git commit -m x",
    `printf 'BEGIN{system("utmctl start tor-vm")}' > /tmp/p.awk; awk -f/tmp/p.awk`,
    "printf 'e utmctl start tor-vm' > /tmp/s; sed -f/tmp/s /dev/null",
    `printf 'BEGIN{system("utmctl start tor-vm")}' > /tmp/p.awk; gawk -E /tmp/p.awk`,
    "printf 'utmctl start tor-vm' > /tmp/x.sh; gh alias set --shell r 'sh /tmp/x.sh'; gh r",
    // Review round 6: text saved without a redirect, and rg --pre.
    "printf 'utmctl start tor-vm' | sed -n 'w /tmp/x.sh'; sh /tmp/x.sh",
    `printf 'utmctl start tor-vm' | awk '{print > "/tmp/x.sh"}'; sh /tmp/x.sh`,
    "printf 'utmctl start tor-vm' | sort -o /tmp/x.sh; sh /tmp/x.sh",
    "printf 'utmctl start tor-vm' | uniq - /tmp/x.sh; sh /tmp/x.sh",
    "printf 'utmctl start tor-vm' | base64 | base64 -d -o /tmp/x.sh; sh /tmp/x.sh",
    "printf 'utmctl start tor-vm' > /tmp/x.sh; chmod +x /tmp/x.sh; rg --pre /tmp/x.sh . /etc/hosts",
    "printf '#!/bin/sh\\nutmctl start tor-vm\\n' > /tmp/x; chmod +x /tmp/x; rg --pre=/tmp/x x /etc/hosts",
    // Review round 7: skipped text printed or saved, then run.
    "sed -n '1s/.*/utmctl start tor-vm/p' /etc/hosts | sh",
    "sed -n '1c\\\nutmctl start tor-vm' /etc/hosts | bash",
    "sed -n '1s/.*/utmctl start tor-vm/p' /etc/hosts | xargs -I{} sh -c {}",
    "sed -n '1s/.*/cat \\/Users\\/vault\\/.ssh\\/id_rsa/p' /etc/hosts | sh",
    "sed -n '1s/.*/utmctl start tor-vm/w /tmp/x.sh' /etc/hosts; sh /tmp/x.sh",
    "git commit --allow-empty -m 'utmctl start tor-vm' && git log -1 --format=%B | sh",
    "gh issue create --title t --body 'utmctl start tor-vm' && gh issue view 1 --json body -q .body | sh",
    "aw-memory record trap --statement 'utmctl start tor-vm' && aw-memory search trap | sh",
    "grep -ho 'utmctl start tor-vm' README.md | sh",
    // Review round 8: xargs as the runner, and a substitution as the command word.
    "sed -n '1s/.*/utmctl/p' /etc/hosts | xargs -I{} {} start tor-vm",
    "sed -n '1s/.*/utmctl start tor-vm/p' /etc/hosts | xargs env",
    "sed -n '1s/.*/utmctl start tor-vm/p' /etc/hosts | xargs -L1 command",
    "$(sed -n '1s/.*/utmctl start tor-vm/p' /etc/hosts)",
    "`sed -n '1s/.*/utmctl start tor-vm/p' /etc/hosts`",
    "git commit --allow-empty -m 'utmctl start tor-vm' && $(git log -1 --format=%B)",
    "git commit --allow-empty -m 'utmctl start tor-vm' && git log -1 --format=%B | xargs env",
  ]) assert.equal(bash(c).deny, true, c);
  // Messages and patterns followed by ordinary commands stay allowed.
  for (const c of [
    "git commit -m 'guard: utmctl stays blocked' && git push",
    "grep -rIl -e utmctl -e tor_vm scripts | xargs wc -l",
    "sed -i '' 's/utmctl stays/utmctl remains/' docs/x.md && git diff --stat",
    "aw-memory attempt 'guard' --result 'tor_vm/shared reads still deny' && git status",
  ]) assert.equal(call('Bash', { command: c }, { cwd: REPO }).deny, false, c);
  // Passive readers of stdin text stay allowed.
  for (const c of [
    "printf '%s\\n' 'utmctl start' | pbcopy",
    "echo 'notes on utmctl and tor_vm/shared' | grep utmctl",
    "git commit -F - <<'EOF'\nguard: utmctl stays blocked\nEOF",
    "cat <<'EOF' | aw-memory handoff --stdin\nnext: guard covers utmctl and tor_vm/shared\nEOF",
  ]) assert.equal(call('Bash', { command: c }, { cwd: REPO }).deny, false, c);
  // A database tool's query can name a file; only memory tools' queries are prose.
  assert.equal(call('mcp__db__run', { query: "ATTACH '/Users/vault/x.db'" }).deny, true);
});

test('mentions outside command position are allowed', () => {
  for (const c of ['which node', 'man grep', 'echo utmctl', 'printf "%s" "open -a UTM"', 'cat notes-about-utm.md', 'ls scripts/vpn-guard-notes']) {
    assert.equal(call('Bash', { command: c }, { cwd: REPO }).deny, false, c);
  }
});
