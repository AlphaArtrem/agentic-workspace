import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, rm, symlink, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  copilotStatus,
  cursorStatus,
  readAntigravityTranscripts,
  readClaudeTranscripts,
  readCodexTranscripts,
  readCopilotTranscripts,
  readOpenCodeTranscripts,
} from './lib/token-bench/readers.mjs';
import { buildReport, formatHumanReport, simulateCompactionCaps } from './lib/token-bench/report.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const cli = join(repo, 'scripts', 'token-bench.mjs');
const fixturesRoot = join(repo, 'scripts', 'fixtures', 'token-bench');
const claudeFixture = join(fixturesRoot, 'claude');
const codexFixture = join(fixturesRoot, 'codex');
const antigravityFixture = join(fixturesRoot, 'antigravity');

const CANARY_STRINGS = [
  'CANARY_CLAUDE_USER_PROMPT_ALPHA',
  'CANARY_CLAUDE_ASSISTANT_TEXT_BETA',
  'CANARY_CLAUDE_THINKING_GAMMA',
  'CANARY_CLAUDE_BASH_CMD_DELTA',
  'CANARY_CLAUDE_TOOL_RESULT_EPSILON',
  'CANARY_CLAUDE_HOOK_BODY_ZETA',
  'CANARY_CLAUDE_HOOK_SUCCESS_SHOULD_NOT_COUNT',
  'CANARY_CLAUDE_SKILL_DESC_ETA',
  'CANARY_CLAUDE_SUBAGENT_PROMPT',
  'CANARY_CODEX_PROMPT_THETA',
  'CANARY_CODEX_MSG_IOTA',
  'CANARY_AG_PROMPT_KAPPA',
  'CANARY_AG_RESPONSE_LAMBDA',
  'READ_ONLY_NOT_BASH_999',
  'aw-success-ignored',
];

async function makeTempDir(t, prefix = 'aw-token-bench-') {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function runCli(args, options = {}) {
  return spawnSync('node', [cli, ...args], {
    encoding: 'utf8',
    cwd: repo,
    ...options,
  });
}

test('Claude reader deduplicates requestId across files, classifies /subagents/, counts malformedLines, Bash tool_results, and excludes hook_success', async () => {
  const res = await readClaudeTranscripts({ rootDir: claudeFixture, days: 0 });
  assert.equal(res.app, 'claude');
  assert.equal(res.status, 'ok');
  assert.equal(res.filesScanned, 4);
  assert.equal(res.malformedLines, 1);

  // 6 main requests (req_dup_shared counted once across sess-main-1 and sess-main-2) + 3 subagent requests
  assert.equal(res.requests.length, 9);
  const mainReqs = res.requests.filter((r) => !r.isSubagent);
  const subReqs = res.requests.filter((r) => r.isSubagent);
  assert.equal(mainReqs.length, 6);
  assert.equal(subReqs.length, 3);

  // Check duplicate requestId appeared only once
  assert.equal(res.requests.filter((r) => r.requestId === 'req_dup_shared').length, 1);

  // Check subagent sessions classified via /subagents/ path
  assert.equal(res.subagentSessions.length, 2);
  assert.equal(res.sessions.length, 2);

  // Total ctx tokens: 50000+180000+320000+420000+50000+10000 + 2000+5000+3000 = 1040000
  const totalCtx = res.requests.reduce((acc, r) => acc + r.ctxTokens, 0);
  assert.equal(totalCtx, 1040000);

  // Bash tool results only (Read tool_result excluded)
  assert.deepEqual(res.bashToolResults.slice().sort((a, b) => a - b), [44, 20500]);

  // hook_additional_context only; hook_success must NOT be present
  assert.ok('SessionStart:aw-memory' in res.hookContext);
  assert.equal('SessionStart:aw-success-ignored' in res.hookContext, false);
  assert.deepEqual(res.hookContext['SessionStart:aw-memory'].slice().sort((a, b) => a - b), [11, 30]);

  // Compactions
  assert.equal(res.compactions.length, 1);
  assert.equal(res.compactions[0].preTokens, 420000);
  assert.equal(res.compactions[0].postTokens, 48000);
});

test('Codex reader applies cached_input_tokens subset math, deduplicates consecutive total_token_usage, and counts malformedLines', async () => {
  const res = await readCodexTranscripts({ rootDir: codexFixture, days: 0 });
  assert.equal(res.app, 'codex');
  assert.equal(res.status, 'ok');
  assert.equal(res.filesScanned, 1);
  assert.equal(res.malformedLines, 1);
  assert.equal(res.requests.length, 2);

  // ctxTokens = input_tokens (cached_input_tokens is a subset, not additive)
  const totalCtx = res.requests.reduce((acc, r) => acc + r.ctxTokens, 0);
  const totalUncached = res.requests.reduce((acc, r) => acc + r.uncachedInputTokens, 0);
  const totalCacheRead = res.requests.reduce((acc, r) => acc + r.cacheReadTokens, 0);
  assert.equal(totalCtx, 35000);
  assert.equal(totalUncached, 8000);
  assert.equal(totalCacheRead, 27000);
});

test('Antigravity reader applies additive cache_read_tokens math, deduplicates step_index, and tracks missing roots', async () => {
  const res = await readAntigravityTranscripts({ geminiDir: antigravityFixture, days: 0 });
  assert.equal(res.app, 'antigravity');
  assert.equal(res.status, 'ok');
  assert.equal(res.rootsChecked.length, 3);
  assert.equal(res.rootsFound.length, 1);
  assert.equal(res.rootsMissing.length, 2);
  assert.ok(res.rootsMissing.some((p) => p.includes('antigravity-ide')));
  assert.equal(res.filesScanned, 1);
  assert.equal(res.malformedLines, 1);
  assert.equal(res.requests.length, 2);

  // Additive math: (4000 + 6000) + (2000 + 10000) = 22000
  const totalCtx = res.requests.reduce((acc, r) => acc + r.ctxTokens, 0);
  const totalUncached = res.requests.reduce((acc, r) => acc + r.uncachedInputTokens, 0);
  const totalCacheRead = res.requests.reduce((acc, r) => acc + r.cacheReadTokens, 0);
  assert.equal(totalCtx, 22000);
  assert.equal(totalUncached, 6000);
  assert.equal(totalCacheRead, 16000);
});

test('Report computes subagent p50/p95, Bash tool_result p50/p95, skillListings, hookContext, and capSimulation (150K/200K/300K/400K + cap300kVs400k)', async () => {
  const claude = await readClaudeTranscripts({ rootDir: claudeFixture, days: 0 });
  const codex = await readCodexTranscripts({ rootDir: codexFixture, days: 0 });
  const antigravity = await readAntigravityTranscripts({ geminiDir: antigravityFixture, days: 0 });
  const opencode = await readOpenCodeTranscripts({ include: false });
  const copilot = copilotStatus();
  const cursor = cursorStatus();

  const report = buildReport({
    appResults: [claude, codex, antigravity, opencode, copilot, cursor],
    days: 30,
    generatedAt: '2026-12-13T00:00:00Z',
  });
  assert.equal(report.apps.cursor.status, 'not_measurable');

  // Subagent p50/p95 stats
  const sub = report.apps.claude.subagents;
  assert.equal(sub.sessionCount, 2);
  assert.equal(sub.turns.p50, 1);
  assert.equal(sub.turns.p95, 2);
  assert.equal(sub.lastRequestCtx.p50, 3000);
  assert.equal(sub.lastRequestCtx.p95, 5000);

  // Bash tool_result p50/p95 char sizes (excluding hook_success and Read tool_result)
  const bash = report.apps.claude.bashToolResults;
  assert.equal(bash.count, 2);
  assert.equal(bash.p50Chars, 44);
  assert.equal(bash.p95Chars, 20500);
  assert.equal(bash.maxChars, 20500);
  assert.equal(bash.over20kCount, 1);

  // hookContext excludes hook_success
  assert.equal(report.apps.claude.hookContext['SessionStart:aw-memory'].count, 2);
  assert.equal(report.apps.claude.hookContext['SessionStart:aw-memory'].totalChars, 41);
  assert.equal('SessionStart:aw-success-ignored' in report.apps.claude.hookContext, false);

  // skillListings prefix breakdown
  assert.equal(report.apps.claude.skillListings.samples, 1);
  assert.equal(report.apps.claude.skillListings.byPrefix['aw-'].count, 1);
  assert.equal(report.apps.claude.skillListings.byPrefix['anthropic-skills:'].count, 1);
  assert.equal(report.apps.claude.skillListings.byPrefix.other.count, 1);

  // capSimulation 150K, 200K, 300K, 400K and cap300kVs400k delta
  const capSim = report.capSimulation.claude;
  for (const cap of ['150000', '200000', '300000', '400000']) {
    assert.ok(cap in capSim.caps, `missing cap ${cap}`);
    assert.ok(capSim.caps[cap].triggeredCompactions >= 1);
  }
  assert.ok(capSim.cap300kVs400k.ctx300k < capSim.cap300kVs400k.ctx400k);
  assert.equal(
    capSim.cap300kVs400k.savingsTokens,
    capSim.cap300kVs400k.ctx400k - capSim.cap300kVs400k.ctx300k,
  );
  assert.ok(capSim.cap300kVs400k.savingsPct > 0);

  // Direct test of simulateCompactionCaps helper
  const syntheticSim = simulateCompactionCaps([
    {
      requests: [
        { ctxTokens: 50000 },
        { ctxTokens: 160000 },
        { ctxTokens: 260000 },
        { ctxTokens: 360000 },
        { ctxTokens: 460000 },
      ],
    },
  ]);
  assert.equal(syntheticSim.caps['300000'].triggeredCompactions, 1);
  assert.equal(syntheticSim.caps['400000'].triggeredCompactions, 1);
  assert.ok(syntheticSim.cap300kVs400k.savingsTokens > 0);

  // Human report renders cleanly without throwing
  const human = formatHumanReport(report);
  assert.ok(human.includes('claude'));
  assert.ok(human.includes('300k'));
});

test('CLI --json output contains ZERO fixture prompt/message/command/tool_result canary text and default --app all marks missing opencode/copilot missing', async (t) => {
  const outDir = await makeTempDir(t, 'aw-tb-out-');
  const missingCopilotDir = join(outDir, 'no-copilot-state');
  const missingOpenCodeDb = join(outDir, 'no-opencode.db');
  const res = runCli([
    'report',
    '--days',
    '3650',
    '--app',
    'all',
    '--json',
    '--out',
    outDir,
    '--claude-dir',
    claudeFixture,
    '--codex-dir',
    codexFixture,
    '--copilot-dir',
    missingCopilotDir,
    '--gemini-dir',
    antigravityFixture,
    '--opencode-db',
    missingOpenCodeDb,
  ]);

  assert.equal(res.status, 0, `CLI failed: ${res.stderr}`);
  const parsed = JSON.parse(res.stdout);

  assert.equal(parsed.apps.opencode.status, 'missing');
  assert.equal(parsed.apps.copilot.status, 'missing');
  assert.equal(parsed.apps.cursor.status, 'not_measurable');
  assert.equal(parsed.apps.claude.requests.total, 9);
  assert.equal(parsed.apps.codex.requests.total, 2);
  assert.equal(parsed.apps.antigravity.requests.total, 2);

  // Atomic file written matches stdout
  const writtenPath = join(outDir, 'latest.json');
  assert.equal(existsSync(writtenPath), true);
  const written = JSON.parse(await readFile(writtenPath, 'utf8'));
  assert.deepEqual(written, parsed);

  // Zero canary leaks in stdout or written file or stderr
  for (const canary of CANARY_STRINGS) {
    assert.equal(res.stdout.includes(canary), false, `Canary leaked to stdout: ${canary}`);
    assert.equal(res.stderr.includes(canary), false, `Canary leaked to stderr: ${canary}`);
  }

  // Also check human report leaks zero canary strings
  const humanRes = runCli([
    'report',
    '--days',
    '3650',
    '--no-write',
    '--claude-dir',
    claudeFixture,
    '--codex-dir',
    codexFixture,
    '--copilot-dir',
    missingCopilotDir,
    '--gemini-dir',
    antigravityFixture,
    '--opencode-db',
    missingOpenCodeDb,
  ]);
  assert.equal(humanRes.status, 0, `Human CLI failed: ${humanRes.stderr}`);
  for (const canary of CANARY_STRINGS) {
    assert.equal(humanRes.stdout.includes(canary), false, `Canary leaked to human stdout: ${canary}`);
  }
});

test('CLI refuses --out inside a git working tree, exits non-zero, and writes nothing', async (t) => {
  const gitRoot = await makeTempDir(t, 'aw-tb-git-');
  execFileSync('git', ['init'], { cwd: gitRoot, stdio: 'ignore' });
  const nestedTarget = join(gitRoot, 'nonexistent-sub', 'bench-out');

  const res = runCli([
    'report',
    '--days',
    '3650',
    '--json',
    '--out',
    nestedTarget,
    '--claude-dir',
    claudeFixture,
    '--codex-dir',
    codexFixture,
    '--gemini-dir',
    antigravityFixture,
  ]);

  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /git/i);
  assert.equal(existsSync(nestedTarget), false);
  assert.equal(existsSync(join(gitRoot, 'nonexistent-sub')), false);

  // Also refuse writing into the current repo worktree itself
  const worktreeOut = join(repo, 'tmp-should-never-write');
  const res2 = runCli([
    'report',
    '--days',
    '3650',
    '--out',
    worktreeOut,
    '--claude-dir',
    claudeFixture,
    '--codex-dir',
    codexFixture,
    '--gemini-dir',
    antigravityFixture,
  ]);
  assert.notEqual(res2.status, 0);
  assert.equal(existsSync(worktreeOut), false);
});

test('CLI validates flags and --help exits 0', () => {
  const helpRes = runCli(['--help']);
  assert.equal(helpRes.status, 0);
  assert.match(helpRes.stdout, /token-bench/);

  const badDays = runCli(['report', '--days', '0', '--no-write']);
  assert.notEqual(badDays.status, 0);

  const badApp = runCli(['report', '--app', 'unknown', '--no-write']);
  assert.notEqual(badApp.status, 0);
});

test('OpenCode reader reads only numeric columns when --app opencode is specified and excludes title/message text', async (t) => {
  const dir = await makeTempDir(t, 'aw-tb-oc-');
  const dbPath = join(dir, 'opencode.db');
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE session_v2 (
      id TEXT PRIMARY KEY,
      parent_id TEXT,
      title TEXT,
      time_updated INTEGER,
      tokens_input INTEGER,
      tokens_output INTEGER,
      tokens_reasoning INTEGER,
      tokens_cache_read INTEGER,
      tokens_cache_write INTEGER,
      cost REAL
    );
    CREATE TABLE message (id TEXT PRIMARY KEY, body TEXT);
  `);
  const now = Date.now();
  db.prepare(
    'INSERT INTO session_v2 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run('oc-1', null, 'CANARY_OPENCODE_TITLE_SECRET', now, 1200, 300, 100, 4000, 500, 0.05);
  db.prepare(
    'INSERT INTO session_v2 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run('oc-sub', 'oc-1', 'CANARY_OPENCODE_SUB_TITLE', now, 200, 50, 0, 800, 0, 0.01);
  db.prepare('INSERT INTO message VALUES (?, ?)').run('m1', 'CANARY_OPENCODE_MSG_SECRET');
  db.close();

  const res = runCli([
    'report',
    '--app',
    'opencode',
    '--days',
    '30',
    '--json',
    '--no-write',
    '--opencode-db',
    dbPath,
  ]);
  assert.equal(res.status, 0, `OpenCode CLI failed: ${res.stderr}`);
  assert.equal(res.stdout.includes('CANARY_OPENCODE_TITLE_SECRET'), false);
  assert.equal(res.stdout.includes('CANARY_OPENCODE_SUB_TITLE'), false);
  assert.equal(res.stdout.includes('CANARY_OPENCODE_MSG_SECRET'), false);

  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.apps.opencode.status, 'ok');
  assert.equal(parsed.apps.opencode.sessions.main, 1);
  assert.equal(parsed.apps.opencode.sessions.subagent, 1);
  assert.equal(parsed.apps.opencode.tokens.totalCtx, (1200 + 4000 + 500) + (200 + 800));

  // --app all also reads opencode.db by default when present
  const allRes = runCli([
    'report',
    '--app',
    'all',
    '--days',
    '30',
    '--json',
    '--no-write',
    '--claude-dir',
    claudeFixture,
    '--codex-dir',
    codexFixture,
    '--gemini-dir',
    antigravityFixture,
    '--opencode-db',
    dbPath,
  ]);
  assert.equal(allRes.status, 0, `OpenCode --app all failed: ${allRes.stderr}`);
  const allParsed = JSON.parse(allRes.stdout);
  assert.equal(allParsed.apps.opencode.status, 'ok');
  assert.equal(allParsed.apps.opencode.sessions.main, 1);
});

test('CLI refuses --out through a symlink pointing into a git working tree', async (t) => {
  const gitRoot = await makeTempDir(t, 'aw-tb-git-target-');
  execFileSync('git', ['init'], { cwd: gitRoot, stdio: 'ignore' });
  const outerDir = await makeTempDir(t, 'aw-tb-symlink-host-');
  const linkPath = join(outerDir, 'link-into-git');
  await symlink(gitRoot, linkPath);

  const res = runCli([
    'report',
    '--days',
    '3650',
    '--out',
    join(linkPath, 'nested-out'),
    '--claude-dir',
    claudeFixture,
    '--codex-dir',
    codexFixture,
    '--gemini-dir',
    antigravityFixture,
  ]);
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /git/i);
  assert.equal(existsSync(join(gitRoot, 'nested-out')), false);
});

test('Claude streaming requestId dedup keeps highest usage in place and ignores /subagents/ outside rootDir', async (t) => {
  const outer = await makeTempDir(t, 'aw-tb-stream-');
  const rootDir = join(outer, 'subagents', 'projects-root');
  await mkdir(rootDir, { recursive: true });
  const file = join(rootDir, 'sess-stream.jsonl');
  await writeFile(
    file,
    [
      JSON.stringify({
        type: 'assistant',
        sessionId: 'sess-stream',
        entrypoint: 'cli',
        requestId: 'req_stream_1',
        message: {
          id: 'msg_1',
          model: 'claude-sonnet-4-6',
          usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 },
        },
      }),
      JSON.stringify({
        type: 'assistant',
        sessionId: 'sess-stream',
        entrypoint: 'cli',
        requestId: 'req_stream_1',
        message: {
          id: 'msg_1',
          model: 'claude-sonnet-4-6',
          usage: { input_tokens: 2000, cache_creation_input_tokens: 0, cache_read_input_tokens: 10000, output_tokens: 250 },
        },
      }),
      JSON.stringify({
        type: 'assistant',
        sessionId: 'sess-stream',
        entrypoint: 'cli',
        requestId: 'req_stream_1',
        message: {
          id: 'msg_1',
          model: 'claude-sonnet-4-6',
          usage: { input_tokens: 500, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 5 },
        },
      }),
    ].join('\n') + '\n',
  );

  const res = await readClaudeTranscripts({ rootDir, days: 0 });
  assert.equal(res.requests.length, 1);
  assert.equal(res.sessions.length, 1);
  assert.equal(res.subagentSessions.length, 0);
  assert.equal(res.requests[0].ctxTokens, 12000);
  assert.equal(res.requests[0].outputTokens, 250);
  assert.equal(res.sessions[0].requests.length, 1);
  assert.equal(res.sessions[0].requests[0].ctxTokens, 12000);
  assert.equal(res.sessions[0].requests[0].outputTokens, 250);
});

test('Codex classifies codex_exec as headless and handles object payload.source without throwing', async (t) => {
  const dir = await makeTempDir(t, 'aw-tb-codex-exec-');
  await writeFile(
    join(dir, 'rollout-exec.jsonl'),
    [
      JSON.stringify({
        type: 'session_meta',
        payload: { id: 'exec-1', originator: 'codex_exec', source: { subagent: 'review' } },
      }),
      JSON.stringify({
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: { last_token_usage: { input_tokens: 5000, cached_input_tokens: 2000, output_tokens: 150 } },
        },
      }),
    ].join('\n') + '\n',
  );
  await writeFile(
    join(dir, 'rollout-obj-source.jsonl'),
    [
      JSON.stringify({
        type: 'session_meta',
        payload: { id: 'obj-1', source: { subagent: 'worker' } },
      }),
      JSON.stringify({
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: { last_token_usage: { input_tokens: 3000, cached_input_tokens: 0, output_tokens: 80 } },
        },
      }),
    ].join('\n') + '\n',
  );

  const codex = await readCodexTranscripts({ rootDir: dir, days: 0 });
  const report = buildReport({ appResults: [codex], days: 30 });
  const ep = report.apps.codex.entrypoints;
  assert.equal(ep.interactiveVsHeadless.headless.sessions, 1);
  assert.equal(ep.interactiveVsHeadless.headless.requests, 1);
  assert.equal(ep.interactiveVsHeadless.headless.totalCtx, 5000);
  assert.equal(ep.interactiveVsHeadless.unknown.sessions, 1);
  assert.equal(ep.interactiveVsHeadless.unknown.totalCtx, 3000);
});

test('Antigravity supports created_at timestamp and keeps highest usage for duplicate step_index', async (t) => {
  const geminiDir = await makeTempDir(t, 'aw-tb-ag-');
  const logDir = join(geminiDir, 'antigravity', 'brain', 'sess-ag-dup', '.system_generated', 'logs');
  await mkdir(logDir, { recursive: true });
  await writeFile(
    join(logDir, 'transcript.jsonl'),
    [
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        step_index: 3,
        created_at: '2026-12-12T10:00:00Z',
        input_tokens: 100,
        cache_read_tokens: 0,
        output_tokens: 5,
      }),
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        step_index: 3,
        created_at: '2026-12-12T10:00:05Z',
        input_tokens: 2000,
        cache_read_tokens: 8000,
        output_tokens: 300,
      }),
    ].join('\n') + '\n',
  );

  const res = await readAntigravityTranscripts({ geminiDir, days: 0 });
  assert.equal(res.requests.length, 1);
  assert.equal(res.requests[0].ctxTokens, 10000);
  assert.equal(res.requests[0].outputTokens, 300);
  assert.equal(res.requests[0].timestampMs, Date.parse('2026-12-12T10:00:05Z'));
});

test('cursorStatus and --app cursor report not_measurable status cleanly', () => {
  const status = cursorStatus();
  assert.equal(status.app, 'cursor');
  assert.equal(status.status, 'not_measurable');
  assert.match(status.reason, /store\.db/);

  const res = runCli(['report', '--app', 'cursor', '--no-write', '--json']);
  assert.equal(res.status, 0, res.stderr);
  const parsed = JSON.parse(res.stdout);
  assert.deepEqual(Object.keys(parsed.apps), ['cursor']);
  assert.equal(parsed.apps.cursor.status, 'not_measurable');
});

test('Copilot reader parses events.jsonl, applies inputTokens>=cacheReadTokens invariant, deduplicates usageId, handles compaction & shutdown fallback', async (t) => {
  const copilotDir = await makeTempDir(t, 'aw-tb-copilot-');
  const sess1 = join(copilotDir, 'cop-sess-1');
  const sess2 = join(copilotDir, 'cop-sess-2');
  await mkdir(sess1, { recursive: true });
  await mkdir(sess2, { recursive: true });

  await writeFile(
    join(sess1, 'events.jsonl'),
    [
      JSON.stringify({
        type: 'session.start',
        data: { sessionId: 'cop-sess-1', producer: 'copilot-agent', startTime: '2026-12-13T10:00:00Z' },
      }),
      JSON.stringify({
        type: 'user.message',
        data: { content: 'CANARY_COPILOT_USER_PROMPT_SECRET' },
      }),
      JSON.stringify({
        id: 'rec-1',
        type: 'session.usage_record',
        timestamp: '2026-12-13T10:01:00Z',
        data: {
          accounting: { usageId: 'usage-1' },
          usage: {
            model: 'claude-sonnet-4.6',
            inputTokens: 456239,
            outputTokens: 200,
            reasoningTokens: 50,
            cacheReadTokens: 455040,
            cacheWriteTokens: 0,
          },
        },
      }),
      // Duplicate usageId should deduplicate cleanly
      JSON.stringify({
        id: 'rec-1-dup',
        type: 'session.usage_record',
        timestamp: '2026-12-13T10:01:00Z',
        data: {
          accounting: { usageId: 'usage-1' },
          usage: {
            model: 'claude-sonnet-4.6',
            inputTokens: 456239,
            outputTokens: 200,
            reasoningTokens: 50,
            cacheReadTokens: 455040,
            cacheWriteTokens: 0,
          },
        },
      }),
      JSON.stringify({
        type: 'session.compaction_complete',
        data: { success: false, preCompactionTokens: 999999, postCompactionTokens: 111111 },
      }),
      JSON.stringify({
        type: 'session.compaction_complete',
        data: { success: true, trigger: 'auto', preCompactionTokens: 456239, postCompactionTokens: 82000 },
      }),
      // Shutdown metrics must NOT double-count when usage_record exists
      JSON.stringify({
        type: 'session.shutdown',
        data: {
          modelMetrics: {
            'claude-sonnet-4.6': {
              usage: { inputTokens: 456239, outputTokens: 200, cacheReadTokens: 455040, cacheWriteTokens: 0 },
            },
          },
        },
      }),
      '{malformed json line',
    ].join('\n') + '\n',
    'utf8',
  );

  // Session 2 has only session.shutdown modelMetrics and zero usage_records
  await writeFile(
    join(sess2, 'events.jsonl'),
    [
      JSON.stringify({
        type: 'session.start',
        data: { sessionId: 'cop-sess-2', producer: 'copilot', startTime: '2026-12-13T11:00:00Z' },
      }),
      JSON.stringify({
        type: 'session.shutdown',
        timestamp: '2026-12-13T11:05:00Z',
        data: {
          modelMetrics: {
            'gpt-5': {
              usage: { inputTokens: 10000, outputTokens: 400, reasoningTokens: 100, cacheReadTokens: 8000, cacheWriteTokens: 500 },
            },
          },
        },
      }),
    ].join('\n') + '\n',
    'utf8',
  );

  const res = await readCopilotTranscripts({ rootDir: copilotDir, days: 0 });
  assert.equal(res.app, 'copilot');
  assert.equal(res.status, 'ok');
  assert.equal(res.filesScanned, 2);
  assert.equal(res.malformedLines, 1);
  assert.equal(res.sessions.length, 2);
  assert.equal(res.requests.length, 2);
  assert.equal(res.compactions.length, 1);
  assert.equal(res.compactions[0].preTokens, 456239);
  assert.equal(res.compactions[0].postTokens, 82000);

  const r1 = res.requests.find((r) => r.sessionId === 'cop-sess-1');
  assert.equal(r1.ctxTokens, 456239);
  assert.equal(r1.uncachedInputTokens, 456239 - 455040);
  assert.equal(r1.cacheReadTokens, 455040);
  assert.equal(r1.outputTokens, 250);
  assert.equal(r1.entrypoint, 'copilot-agent');

  const r2 = res.requests.find((r) => r.sessionId === 'cop-sess-2');
  assert.equal(r2.ctxTokens, 10000);
  assert.equal(r2.uncachedInputTokens, 1500);
  assert.equal(r2.cacheReadTokens, 8000);
  assert.equal(r2.cacheCreationTokens, 500);
  assert.equal(r2.outputTokens, 500);

  const cliRes = runCli(['report', '--app', 'copilot', '--copilot-dir', copilotDir, '--days', '3650', '--no-write', '--json']);
  assert.equal(cliRes.status, 0, cliRes.stderr);
  assert.equal(cliRes.stdout.includes('CANARY_COPILOT_USER_PROMPT_SECRET'), false);
  const parsed = JSON.parse(cliRes.stdout);
  assert.equal(parsed.apps.copilot.status, 'ok');
  assert.equal(parsed.apps.copilot.sessions.total, 2);
  assert.equal(parsed.apps.copilot.requests.total, 2);
  assert.equal(parsed.apps.copilot.tokens.totalCtx, 456239 + 10000);
  assert.equal(parsed.apps.copilot.tokens.totalUncachedInput, 1199 + 1500);
  assert.equal(parsed.apps.copilot.tokens.totalOutput, 250 + 500);
  assert.equal(parsed.apps.copilot.compactions.count, 1);
});

async function writeCopilotFixture(copilotDir, {
  sessionId = 'cop-6app-1',
  inputTokens = 210000,
  cacheReadTokens = 180000,
  outputTokens = 300,
  canary = 'CANARY_COPILOT_USER_PROMPT_SECRET',
} = {}) {
  const sessDir = join(copilotDir, sessionId);
  await mkdir(sessDir, { recursive: true });
  await writeFile(
    join(sessDir, 'events.jsonl'),
    [
      JSON.stringify({
        type: 'session.start',
        data: { sessionId, producer: 'copilot-agent', startTime: '2026-12-13T10:00:00Z' },
      }),
      JSON.stringify({
        type: 'user.message',
        data: { content: canary },
      }),
      JSON.stringify({
        id: 'rec-cop-1',
        type: 'session.usage_record',
        timestamp: '2026-12-13T10:01:00Z',
        data: {
          accounting: { usageId: `${sessionId}-usage-1` },
          usage: {
            model: 'claude-sonnet-4.6',
            inputTokens,
            outputTokens,
            reasoningTokens: 0,
            cacheReadTokens,
            cacheWriteTokens: 0,
          },
        },
      }),
    ].join('\n') + '\n',
    'utf8',
  );
}

function writeOpenCodeFixture(dbPath, {
  sessionId = 'oc-6app-1',
  inputTokens = 1200,
  cacheReadTokens = 4000,
  cacheWriteTokens = 500,
  outputTokens = 300,
  titleCanary = 'CANARY_OPENCODE_TITLE_SECRET',
  msgCanary = 'CANARY_OPENCODE_MSG_SECRET',
} = {}) {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE session_v2 (
      id TEXT PRIMARY KEY,
      parent_id TEXT,
      title TEXT,
      time_updated INTEGER,
      tokens_input INTEGER,
      tokens_output INTEGER,
      tokens_reasoning INTEGER,
      tokens_cache_read INTEGER,
      tokens_cache_write INTEGER,
      cost REAL
    );
    CREATE TABLE message (id TEXT PRIMARY KEY, body TEXT);
  `);
  db.prepare(
    'INSERT INTO session_v2 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(sessionId, null, titleCanary, Date.now(), inputTokens, outputTokens, 0, cacheReadTokens, cacheWriteTokens, 0.05);
  db.prepare('INSERT INTO message VALUES (?, ?)').run('m1', msgCanary);
  db.close();
}

test('CLI --app all --no-write --json populates all 6 apps, includes copilot in capSimulation, and leaks zero canaries', async (t) => {
  const sandbox = await makeTempDir(t, 'aw-tb-6app-');
  const copilotDir = join(sandbox, 'copilot-state');
  const opencodeDir = join(sandbox, 'opencode');
  await mkdir(opencodeDir, { recursive: true });
  const opencodeDb = join(opencodeDir, 'opencode.db');

  await writeCopilotFixture(copilotDir);
  writeOpenCodeFixture(opencodeDb);

  const res = runCli([
    'report',
    '--days',
    '3650',
    '--app',
    'all',
    '--no-write',
    '--json',
    '--claude-dir',
    claudeFixture,
    '--codex-dir',
    codexFixture,
    '--copilot-dir',
    copilotDir,
    '--gemini-dir',
    antigravityFixture,
    '--opencode-db',
    opencodeDb,
  ]);

  assert.equal(res.status, 0, `6-app CLI failed: ${res.stderr}`);
  const parsed = JSON.parse(res.stdout);

  assert.deepEqual(
    Object.keys(parsed.apps).sort(),
    ['antigravity', 'claude', 'codex', 'copilot', 'cursor', 'opencode'],
  );
  assert.equal(parsed.apps.claude.status, 'ok');
  assert.equal(parsed.apps.codex.status, 'ok');
  assert.equal(parsed.apps.antigravity.status, 'ok');
  assert.equal(parsed.apps.copilot.status, 'ok');
  assert.equal(parsed.apps.opencode.status, 'ok');
  assert.equal(parsed.apps.cursor.status, 'not_measurable');

  assert.ok('copilot' in parsed.capSimulation, 'capSimulation should include copilot');
  assert.equal(parsed.capSimulation.copilot.caps['150000'].triggeredCompactions, 1);
  assert.equal(parsed.capSimulation.copilot.caps['200000'].triggeredCompactions, 1);

  const allCanaries = [
    ...CANARY_STRINGS,
    'CANARY_COPILOT_USER_PROMPT_SECRET',
    'CANARY_OPENCODE_TITLE_SECRET',
    'CANARY_OPENCODE_MSG_SECRET',
  ];
  for (const canary of allCanaries) {
    assert.equal(res.stdout.includes(canary), false, `Canary leaked to stdout: ${canary}`);
    assert.equal(res.stderr.includes(canary), false, `Canary leaked to stderr: ${canary}`);
  }
});

test('AW_HOME isolates default app data reads and latest.json output from HOME', async (t) => {
  const root = await makeTempDir(t, 'aw-tb-awhome-');
  const awHome = join(root, 'aw-home');
  const fakeHome = join(root, 'fake-home');

  await cp(claudeFixture, join(awHome, '.claude', 'projects'), { recursive: true });
  await cp(codexFixture, join(awHome, '.codex', 'sessions'), { recursive: true });
  await cp(antigravityFixture, join(awHome, '.gemini'), { recursive: true });
  await writeCopilotFixture(join(awHome, '.copilot', 'session-state'));
  await mkdir(join(awHome, '.local', 'share', 'opencode'), { recursive: true });
  writeOpenCodeFixture(join(awHome, '.local', 'share', 'opencode', 'opencode.db'));

  // Populate fake HOME with distinct canary data that must NOT be read
  await writeCopilotFixture(join(fakeHome, '.copilot', 'session-state'), {
    sessionId: 'home-canary-sess',
    inputTokens: 999999,
    cacheReadTokens: 0,
    outputTokens: 1,
    canary: 'CANARY_HOME_ISOLATION_LEAK',
  });
  await mkdir(join(fakeHome, '.local', 'share', 'opencode'), { recursive: true });
  writeOpenCodeFixture(join(fakeHome, '.local', 'share', 'opencode', 'opencode.db'), {
    sessionId: 'oc-home-canary',
    inputTokens: 777777,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 1,
    titleCanary: 'CANARY_HOME_OC_TITLE',
    msgCanary: 'CANARY_HOME_OC_MSG',
  });

  const res = runCli(['report', '--app', 'all', '--json'], {
    env: { ...process.env, AW_HOME: awHome, HOME: fakeHome },
  });

  assert.equal(res.status, 0, `AW_HOME CLI failed: ${res.stderr}`);
  const parsed = JSON.parse(res.stdout);

  assert.equal(parsed.apps.claude.status, 'ok');
  assert.equal(parsed.apps.claude.requests.total, 9);
  assert.equal(parsed.apps.codex.status, 'ok');
  assert.equal(parsed.apps.codex.requests.total, 2);
  assert.equal(parsed.apps.antigravity.status, 'ok');
  assert.equal(parsed.apps.antigravity.requests.total, 2);
  assert.equal(parsed.apps.copilot.status, 'ok');
  assert.equal(parsed.apps.copilot.tokens.totalCtx, 210000);
  assert.equal(parsed.apps.opencode.status, 'ok');
  assert.equal(parsed.apps.opencode.tokens.totalCtx, 5700);
  assert.equal(parsed.apps.cursor.status, 'not_measurable');

  const expectedOut = join(awHome, '.cache', 'aw-token-bench', 'latest.json');
  assert.equal(existsSync(expectedOut), true, 'expected latest.json under AW_HOME/.cache/aw-token-bench/');
  const written = JSON.parse(await readFile(expectedOut, 'utf8'));
  assert.deepEqual(written, parsed);

  assert.equal(existsSync(join(fakeHome, '.cache')), false, 'HOME/.cache must not be created when AW_HOME is set');
  assert.equal(res.stdout.includes('CANARY_HOME_ISOLATION_LEAK'), false);
  assert.equal(res.stdout.includes('CANARY_HOME_OC_TITLE'), false);
  assert.equal(res.stdout.includes('CANARY_HOME_OC_MSG'), false);
});
