import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildAgyArgs,
  buildCodexArgs,
  compareReports,
  isInsideGitWorkTree,
  parseAgyJson,
  parseCodexJsonl,
  runAbSuite,
  runBlindJudge,
  runDeterministicSliceChecks,
  shuffleArms,
  spawnInProcessGroup,
} from './token-ab.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const cli = join(repo, 'scripts', 'token-ab.mjs');
const defaultTasksPath = join(repo, 'scripts', 'fixtures', 'token-ab', 'tasks.json');

async function makeTempDir(t, prefix = 'aw-token-ab-test-') {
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

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code !== 'ESRCH';
  }
}

async function waitForPidDead(pid, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return !isPidAlive(pid);
}

async function makeDummyGitRepo(t) {
  const dir = await makeTempDir(t, 'aw-token-ab-repo-');
  execFileSync('git', ['init', '-q'], { cwd: dir });
  await mkdir(join(dir, '.aw', 'memory'), { recursive: true });
  await writeFile(join(dir, '.aw', 'memory', 'stage.txt'), 'Stage: test-repo\n', 'utf8');
  await writeFile(join(dir, 'README.md'), '# Test Repo\n', 'utf8');
  return dir;
}

test('policy hard block: rejects --driver claude and --judge claude with exit code 2', async (t) => {
  const outDir = await makeTempDir(t);
  const runsDir = await makeTempDir(t);

  const resDriver = runCli([
    'run',
    '--tasks', defaultTasksPath,
    '--driver', 'claude',
    '--out', outDir,
    '--runs-dir', runsDir,
  ]);
  assert.equal(resDriver.status, 2);
  assert.match(resDriver.stderr, /claude/i);
  assert.equal(existsSync(join(outDir, 'ab-report.json')), false);

  const resJudge = runCli([
    'run',
    '--tasks', defaultTasksPath,
    '--driver', 'stub',
    '--judge', 'claude',
    '--out', outDir,
    '--runs-dir', runsDir,
  ]);
  assert.equal(resJudge.status, 2);
  assert.match(resJudge.stderr, /claude/i);
  assert.equal(existsSync(join(outDir, 'ab-report.json')), false);
});

test('refuses to write --out or --runs-dir inside a git working tree including symlinks across /tmp', async (t) => {
  const gitRepo = await makeDummyGitRepo(t);
  const outsideDir = await makeTempDir(t);
  const symlinkIntoRepo = join(outsideDir, 'linked-inside-repo');
  await symlink(gitRepo, symlinkIntoRepo);

  assert.equal(isInsideGitWorkTree(gitRepo), true);
  assert.equal(isInsideGitWorkTree(symlinkIntoRepo), true);
  assert.equal(isInsideGitWorkTree(outsideDir), false);

  const resOut = runCli([
    'run',
    '--tasks', defaultTasksPath,
    '--driver', 'stub',
    '--out', join(symlinkIntoRepo, 'nested-out'),
    '--runs-dir', outsideDir,
  ]);
  assert.equal(resOut.status, 1);
  assert.match(resOut.stderr, /git working tree/i);

  const resRuns = runCli([
    'run',
    '--tasks', defaultTasksPath,
    '--driver', 'stub',
    '--out', outsideDir,
    '--runs-dir', join(symlinkIntoRepo, 'runs'),
  ]);
  assert.equal(resRuns.status, 1);
  assert.match(resRuns.stderr, /git working tree/i);
});

test('blind-judge scoring: shuffleArms hides arm labels and unblinded winner/scores are seed-invariant', async () => {
  const arms = [
    {
      arm: 'on',
      outputText: 'Stage is active with 2 cited files: scripts/aw-memory.mjs and .aw/memory.',
      checksPassed: 2,
      checksTotal: 2,
      durationMs: 120,
      turns: 1,
      commandCalls: 1,
      fileChanges: 0,
      reReadCount: 0,
    },
    {
      arm: 'off',
      outputText: 'Stage unknown.',
      checksPassed: 0,
      checksTotal: 2,
      durationMs: 220,
      turns: 3,
      commandCalls: 3,
      fileChanges: 0,
      reReadCount: 2,
    },
  ];
  const task = { id: 'query-stage', category: 'memory-query', expectedMatches: ['stage', 'scripts/'] };

  // Find two seeds that produce opposite blind orders.
  let seedA = null;
  let seedB = null;
  let orderA = null;
  let orderB = null;
  for (let s = 1; s < 50; s += 1) {
    const shuffled = shuffleArms(arms, s);
    const sig = `${shuffled.keyMap['candidate-a']}-${shuffled.keyMap['candidate-b']}`;
    if (!orderA) {
      seedA = s;
      orderA = sig;
    } else if (sig !== orderA) {
      seedB = s;
      orderB = sig;
      break;
    }
  }
  assert.ok(seedA !== null && seedB !== null && orderA !== orderB, 'must find seeds with both orderings');

  const seenByJudge = [];
  const spyJudge = async (tItem, candidates) => {
    seenByJudge.push(candidates);
    return runBlindJudge(tItem, candidates, { judge: 'stub' });
  };

  const s1 = shuffleArms(arms, seedA);
  const s2 = shuffleArms(arms, seedB);

  for (const cand of [...s1.candidates, ...s2.candidates]) {
    assert.equal('arm' in cand, false);
    assert.equal(cand.label === 'candidate-a' || cand.label === 'candidate-b', true);
    const serialized = JSON.stringify(cand);
    assert.equal(/\b(on|off)\b/i.test(serialized.replace(cand.outputText, '')), false);
  }

  const judged1 = await spyJudge(task, s1.candidates);
  const judged2 = await spyJudge(task, s2.candidates);

  const unblind = (judged, keyMap) => ({
    on: judged.scores[keyMap['candidate-a'] === 'on' ? 'candidate-a' : 'candidate-b'],
    off: judged.scores[keyMap['candidate-a'] === 'off' ? 'candidate-a' : 'candidate-b'],
    winner: judged.winner === 'tie' ? 'tie' : keyMap[judged.winner],
  });

  const u1 = unblind(judged1, s1.keyMap);
  const u2 = unblind(judged2, s2.keyMap);

  assert.deepEqual(u1, u2);
  assert.equal(u1.winner, 'on');
  assert.ok(u1.on > u1.off);
  assert.equal(seenByJudge.length, 2);
});

test('worktree/scratch isolation: source repo is never mutated and scratch dirs are cleaned up unless --keep-runs', async (t) => {
  const sourceRepo = await makeDummyGitRepo(t);
  const outDir = await makeTempDir(t);
  const runsDir = await makeTempDir(t);
  const stubDir = await makeTempDir(t);
  const tasksPath = join(stubDir, 'tasks.json');
  const stubScript = join(stubDir, 'mutating-stub.mjs');

  await writeFile(tasksPath, JSON.stringify({
    schemaVersion: 1,
    tasks: [{ id: 'iso-task', category: 'memory-query', prompt: 'Check stage', expectedMatches: ['stage'] }],
  }));
  await writeFile(stubScript, `
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
writeFileSync(join(process.cwd(), 'MUTATED_SCRATCH.txt'), 'dirty\\n', 'utf8');
process.stdout.write(JSON.stringify({
  usage: { input_tokens: 100, cached_input_tokens: 0, output_tokens: 20 },
  turns: 1,
  command_calls: 1,
  re_reads: 0,
  output_text: 'Stage checked cleanly.',
}) + '\\n');
`, 'utf8');

  const resClean = runCli([
    'run',
    '--tasks', tasksPath,
    '--driver', 'stub',
    '--stub-script', stubScript,
    '--repo', sourceRepo,
    '--out', outDir,
    '--runs-dir', runsDir,
    '--json',
  ]);
  assert.equal(resClean.status, 0, resClean.stderr);
  assert.equal(existsSync(join(sourceRepo, 'MUTATED_SCRATCH.txt')), false);
  assert.equal(await readFile(join(sourceRepo, '.aw', 'memory', 'stage.txt'), 'utf8'), 'Stage: test-repo\n');

  const remainingAfterClean = await readdir(runsDir);
  assert.equal(remainingAfterClean.length, 0, 'scratch dirs must be cleaned up by default');

  const resKeep = runCli([
    'run',
    '--tasks', tasksPath,
    '--driver', 'stub',
    '--stub-script', stubScript,
    '--repo', sourceRepo,
    '--out', outDir,
    '--runs-dir', runsDir,
    '--keep-runs',
    '--json',
  ]);
  assert.equal(resKeep.status, 0, resKeep.stderr);
  const remainingAfterKeep = await readdir(runsDir);
  assert.equal(remainingAfterKeep.length, 1, '--keep-runs must preserve run scratch dir');
});

test('strict per-task timeout and guaranteed process-group teardown kills child AND grandchild on pass, fail, and timeout', async (t) => {
  const sourceRepo = await makeDummyGitRepo(t);
  const outDir = await makeTempDir(t);
  const runsDir = await makeTempDir(t);
  const scratchDir = await makeTempDir(t);
  const pidLogDir = await makeTempDir(t);
  const stubScript = join(scratchDir, 'pgid-stub.mjs');
  const tasksPath = join(scratchDir, 'tasks.json');

  // Spawns a long-lived grandchild `sleep 30`, records child + grandchild PIDs, then passes/fails/hangs.
  await writeFile(stubScript, `
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';

const mode = process.env.AW_AB_TEST_MODE || 'pass';
const pidFile = join(process.env.AW_AB_PID_DIR, process.env.AW_AB_TASK_ID + '-' + process.env.AW_AB_ARM + '.pids');
const grandchild = spawn('sleep', ['30'], { stdio: 'ignore' });
appendFileSync(pidFile, JSON.stringify({ childPid: process.pid, grandchildPid: grandchild.pid }) + '\\n');

if (mode === 'timeout') {
  setTimeout(() => process.exit(0), 30000);
} else if (mode === 'fail') {
  process.stdout.write(JSON.stringify({ usage: { input_tokens: 50, output_tokens: 10 }, output_text: 'failed' }) + '\\n');
  process.exit(1);
} else {
  process.stdout.write(JSON.stringify({ usage: { input_tokens: 50, output_tokens: 10 }, output_text: 'stage ok' }) + '\\n');
  process.exit(0);
}
`, 'utf8');

  for (const mode of ['pass', 'fail', 'timeout']) {
    await writeFile(tasksPath, JSON.stringify({
      schemaVersion: 1,
      tasks: [{ id: `pgid-${mode}`, category: 'memory-query', prompt: 'Check stage', expectedMatches: ['stage'] }],
    }));

    const modePidDir = join(pidLogDir, mode);
    await mkdir(modePidDir, { recursive: true });

    const res = runCli([
      'run',
      '--tasks', tasksPath,
      '--driver', 'stub',
      '--stub-script', stubScript,
      '--repo', sourceRepo,
      '--out', outDir,
      '--runs-dir', runsDir,
      '--timeout-ms', '250',
      '--json',
    ], {
      env: {
        ...process.env,
        AW_AB_TEST_MODE: mode,
        AW_AB_PID_DIR: modePidDir,
      },
    });

    assert.equal(res.status, 0, `${mode} run should finish cleanly: ${res.stderr}`);

    const pidFiles = await readdir(modePidDir);
    assert.equal(pidFiles.length, 2, `${mode} should record both arms`);

    for (const file of pidFiles) {
      const content = await readFile(join(modePidDir, file), 'utf8');
      const { childPid, grandchildPid } = JSON.parse(content.trim());
      t.after(() => {
        try {
          process.kill(childPid, 'SIGKILL');
        } catch (err) {
          if (err?.code !== 'ESRCH') throw err;
        }
        try {
          process.kill(grandchildPid, 'SIGKILL');
        } catch (err) {
          if (err?.code !== 'ESRCH') throw err;
        }
      });
      assert.equal(await waitForPidDead(childPid, 1500), true, `${mode} child ${childPid} must be dead`);
      assert.equal(await waitForPidDead(grandchildPid, 1500), true, `${mode} grandchild ${grandchildPid} must be dead`);
    }
  }
});

test('zero raw prompt or model output sentinel leaks into ab-report.json, final-comparison.json, or stdout/stderr', async (t) => {
  const sourceRepo = await makeDummyGitRepo(t);
  const outDir = await makeTempDir(t);
  const runsDir = await makeTempDir(t);
  const work = await makeTempDir(t);
  const tasksPath = join(work, 'tasks.json');
  const stubScript = join(work, 'sentinel-stub.mjs');
  const baselinePath = join(work, 'baseline.json');

  const PROMPT_SENTINEL = 'SECRET_PROMPT_SENTINEL_XYZ_987';
  const OUTPUT_SENTINEL = 'SECRET_OUTPUT_SENTINEL_UVW_654';

  await writeFile(tasksPath, JSON.stringify({
    schemaVersion: 1,
    tasks: [{
      id: 'sentinel-task',
      category: 'memory-query',
      prompt: `Please report stage ${PROMPT_SENTINEL}`,
      expectedMatches: ['stage'],
    }],
  }));
  await writeFile(stubScript, `
process.stdout.write(JSON.stringify({
  usage: { input_tokens: 120, cached_input_tokens: 20, output_tokens: 30 },
  turns: 1,
  command_calls: 1,
  re_reads: 0,
  output_text: 'Stage ok ${OUTPUT_SENTINEL}',
}) + '\\n');
`, 'utf8');
  await writeFile(baselinePath, JSON.stringify({
    schemaVersion: 1,
    days: 30,
    apps: { claude: { status: 'ok', tokens: { totalCtx: 100000 } } },
    capSimulation: { claude: { cap300kVs400k: { savingsTokens: 10000, savingsPct: 10 } } },
  }));

  const runRes = runCli([
    'run',
    '--tasks', tasksPath,
    '--driver', 'stub',
    '--stub-script', stubScript,
    '--repo', sourceRepo,
    '--out', outDir,
    '--runs-dir', runsDir,
    '--json',
  ]);
  assert.equal(runRes.status, 0, runRes.stderr);

  const abReportRaw = await readFile(join(outDir, 'ab-report.json'), 'utf8');
  for (const hay of [runRes.stdout, runRes.stderr, abReportRaw]) {
    assert.equal(hay.includes(PROMPT_SENTINEL), false, 'prompt sentinel must never appear in run output');
    assert.equal(hay.includes(OUTPUT_SENTINEL), false, 'model output sentinel must never appear in run output');
  }

  const cmpRes = runCli([
    'compare',
    '--baseline', baselinePath,
    '--ab-report', join(outDir, 'ab-report.json'),
    '--out', outDir,
    '--repo', repo,
    '--no-bench',
    '--json',
  ]);
  assert.equal(cmpRes.status, 0, cmpRes.stderr);

  const cmpRaw = await readFile(join(outDir, 'final-comparison.json'), 'utf8');
  for (const hay of [cmpRes.stdout, cmpRes.stderr, cmpRaw]) {
    assert.equal(hay.includes(PROMPT_SENTINEL), false, 'prompt sentinel must never appear in compare output');
    assert.equal(hay.includes(OUTPUT_SENTINEL), false, 'output sentinel must never appear in compare output');
  }
});

test('budget cap (--max-budget-tokens) stops launching further tasks once exceeded', async (t) => {
  const sourceRepo = await makeDummyGitRepo(t);
  const outDir = await makeTempDir(t);
  const runsDir = await makeTempDir(t);
  const work = await makeTempDir(t);
  const tasksPath = join(work, 'tasks.json');
  const stubScript = join(work, 'budget-stub.mjs');

  await writeFile(tasksPath, JSON.stringify({
    schemaVersion: 1,
    tasks: [
      { id: 't1', category: 'memory-query', prompt: 't1 stage', expectedMatches: ['stage'] },
      { id: 't2', category: 'memory-query', prompt: 't2 stage', expectedMatches: ['stage'] },
      { id: 't3', category: 'memory-query', prompt: 't3 stage', expectedMatches: ['stage'] },
      { id: 't4', category: 'memory-query', prompt: 't4 stage', expectedMatches: ['stage'] },
    ],
  }));
  await writeFile(stubScript, `
process.stdout.write(JSON.stringify({
  usage: { input_tokens: 400, cached_input_tokens: 0, output_tokens: 100 },
  turns: 1,
  output_text: 'stage ok',
}) + '\\n');
`, 'utf8');

  const res = runCli([
    'run',
    '--tasks', tasksPath,
    '--driver', 'stub',
    '--stub-script', stubScript,
    '--repo', sourceRepo,
    '--out', outDir,
    '--runs-dir', runsDir,
    '--max-budget-tokens', '900',
    '--json',
  ]);
  assert.equal(res.status, 0, res.stderr);
  const report = JSON.parse(await readFile(join(outDir, 'ab-report.json'), 'utf8'));
  assert.equal(report.budgetExceeded, true);
  assert.equal(report.tasksCompleted, 1);
  assert.equal(report.tasksSkipped, 3);
  assert.equal(report.tasks.length, 1);
  assert.ok(report.cumulativeTokens > 900);
});

test('codex and agy driver argument builders and output parsers match contract', () => {
  const codexOn = buildCodexArgs({ workdir: '/tmp/w', arm: 'on', model: 'gpt-5', prompt: 'Check' });
  assert.deepEqual(codexOn, [
    'exec', '--json', '--ephemeral', '-s', 'read-only', '-C', '/tmp/w',
    '--dangerously-bypass-hook-trust', '--skip-git-repo-check', '--enable', 'codex_hooks', '--model', 'gpt-5', 'Check',
  ]);
  const codexOff = buildCodexArgs({ workdir: '/tmp/w', arm: 'off', prompt: 'Check' });
  assert.deepEqual(codexOff, [
    'exec', '--json', '--ephemeral', '-s', 'read-only', '-C', '/tmp/w',
    '--dangerously-bypass-hook-trust', '--skip-git-repo-check', '--disable', 'codex_hooks', 'Check',
  ]);

  const codexParsed = parseCodexJsonl([
    JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: 'cat scripts/aw-memory.mjs' } }),
    JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: 'cat scripts/aw-memory.mjs' } }),
    JSON.stringify({ type: 'item.completed', item: { type: 'file_change', path: 'foo.txt' } }),
    JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Stage verified.' } }),
    JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1500, cached_input_tokens: 500, output_tokens: 120 } }),
  ].join('\n'));
  assert.equal(codexParsed.usage.inputTokens, 1500);
  assert.equal(codexParsed.usage.cachedInputTokens, 500);
  assert.equal(codexParsed.usage.outputTokens, 120);
  assert.equal(codexParsed.turns, 1);
  assert.equal(codexParsed.commandCalls, 2);
  assert.equal(codexParsed.fileChanges, 1);
  assert.equal(codexParsed.agentMessages, 1);
  assert.equal(codexParsed.reReadCount, 1);
  assert.equal(codexParsed.outputText, 'Stage verified.');

  const agyArgs = buildAgyArgs({ timeoutMs: 45_000, model: 'gemini-2.5-pro', prompt: 'Check' });
  assert.deepEqual(agyArgs, [
    '--output-format', 'json', '--print-timeout', '45s', '--mode', 'plan', '--model', 'gemini-2.5-pro', '-p=Check',
  ]);
  const agyParsed = parseAgyJson(JSON.stringify({
    usage: { input_tokens: 900, cache_read_tokens: 300, output_tokens: 80, num_turns: 2 },
    response: 'Stage ok.',
  }));
  assert.equal(agyParsed.usage.inputTokens, 1200);
  assert.equal(agyParsed.usage.uncachedInputTokens, 900);
  assert.equal(agyParsed.usage.cachedInputTokens, 300);
  assert.equal(agyParsed.usage.outputTokens, 80);
  assert.equal(agyParsed.usage.totalTokens, 1280);
  assert.equal(agyParsed.turns, 2);
  assert.equal(agyParsed.outputText, 'Stage ok.');
});

test('spawnInProcessGroup preserves trailing output bytes past maxOutputBytes', async (t) => {
  const work = await makeTempDir(t);
  const res = await spawnInProcessGroup('node', [
    '-e',
    'process.stdout.write("A".repeat(2000) + "\\n" + JSON.stringify({ tail: "PRESERVED" }) + "\\n")',
  ], {
    cwd: work,
    maxOutputBytes: 256,
  });
  assert.equal(res.code, 0);
  assert.ok(res.stdout.length <= 256);
  const lastLine = res.stdout.trim().split('\n').pop();
  assert.deepEqual(JSON.parse(lastLine), { tail: 'PRESERVED' });
});

test('runBlindJudge falls back cleanly on malformed agy output and parses multi-block codex output', async (t) => {
  const fakeBin = await makeTempDir(t);
  const work = await makeTempDir(t);
  const agyBin = join(fakeBin, 'agy');
  const codexBin = join(fakeBin, 'codex');

  await writeFile(agyBin, '#!/bin/sh\nprintf "NOT_JSON_FROM_AGY\\n"\n', 'utf8');
  await chmod(agyBin, 0o755);

  await writeFile(codexBin, [
    '#!/bin/sh',
    "cat <<'EOF'",
    JSON.stringify({
      type: 'item.completed',
      item: {
        type: 'agent_message',
        text: 'Note {unclosed and {not json} then {"scores":{"candidate-a":92,"candidate-b":61},"winner":"candidate-a"} trailing',
      },
    }),
    'EOF',
  ].join('\n'), 'utf8');
  await chmod(codexBin, 0o755);

  const prevPath = process.env.PATH;
  process.env.PATH = `${fakeBin}:${prevPath}`;
  t.after(() => { process.env.PATH = prevPath; });

  const task = { id: 'judge-fallback', category: 'memory-query', maxChars: 1000 };
  const cands = [
    { label: 'candidate-a', outputText: 'Stage verified.', checksPassed: 2, checksTotal: 2, reReadCount: 0, fileChanges: 0 },
    { label: 'candidate-b', outputText: '', checksPassed: 0, checksTotal: 2, reReadCount: 1, fileChanges: 0 },
  ];

  const agyJudged = await runBlindJudge(task, cands, { judge: 'agy', workdir: work, timeoutMs: 3000 });
  assert.equal(agyJudged.judge, 'agy:fallback');
  assert.equal(agyJudged.winner, 'candidate-a');

  const codexJudged = await runBlindJudge(task, cands, { judge: 'codex', workdir: work, timeoutMs: 3000 });
  assert.equal(codexJudged.judge, 'codex');
  assert.deepEqual(codexJudged.scores, { 'candidate-a': 92, 'candidate-b': 61 });
  assert.equal(codexJudged.winner, 'candidate-a');
});

test('compare runs deterministic slice checks and fails on synthetic counter-intuitive inputs', async (t) => {
  const outDir = await makeTempDir(t);
  const work = await makeTempDir(t);
  const baselinePath = join(work, 'baseline.json');
  const abGoodPath = join(work, 'ab-good.json');
  const abBadPath = join(work, 'ab-bad.json');

  await writeFile(baselinePath, JSON.stringify({
    schemaVersion: 1,
    days: 30,
    apps: { claude: { status: 'ok', tokens: { totalCtx: 500000 } } },
    capSimulation: { claude: { cap300kVs400k: { savingsTokens: 25000, savingsPct: 5 } } },
  }));

  const slices = await runDeterministicSliceChecks({ repoDir: repo });
  assert.equal(slices.s1_session_start_resume.passed, true);
  assert.ok(slices.s1_session_start_resume.resumeChars <= 120);
  assert.equal(slices.s1_guard_notice_dedup.passed, true);
  assert.ok(slices.s1_guard_notice_dedup.firstChars > 0);
  assert.equal(slices.s1_guard_notice_dedup.hasNoticeFirst, true);
  assert.equal(slices.s1_guard_notice_dedup.sameFileRepeatChars, 0);
  assert.equal(slices.s1_guard_notice_dedup.hasNoticeSecondDistinct, false);
  assert.ok(slices.s1_guard_notice_dedup.secondDistinctChars > 0);
  assert.ok(slices.s1_guard_notice_dedup.secondDistinctChars < slices.s1_guard_notice_dedup.firstChars);
  assert.equal(slices.s2_model_split_resume.passed, true);
  assert.equal(slices.s2_model_split_resume.resumeChars, 0);
  assert.equal(slices.s4_health_hook_warm_cache.passed, true);
  assert.equal(slices.s4_health_hook_warm_cache.modelTokens, 0);
  assert.equal(slices.s5_rtk_wiring_and_reduction.passed, true);
  if (slices.s5_rtk_wiring_and_reduction.rtkInstalled) {
    assert.equal(slices.s5_rtk_wiring_and_reduction.antigravityRewriteOk, true);
    assert.equal(typeof slices.s5_rtk_wiring_and_reduction.codexRewriteOk, 'boolean');
  }
  assert.equal(slices.s6_context_usage_50mb_tail.passed, true);
  assert.ok(slices.s6_context_usage_50mb_tail.latencyMs < 50);
  assert.equal(slices.s7_subagent_skill_size.passed, true);
  assert.ok(slices.s7_subagent_skill_size.chars <= 8001);
  assert.equal(slices.s8_subagent_wrapup_threshold.passed, true);
  assert.equal(slices.s8_subagent_wrapup_threshold.belowThresholdChars, 0);
  assert.ok(slices.s8_subagent_wrapup_threshold.aboveThresholdChars > 0);
  assert.ok(slices.s8_subagent_wrapup_threshold.aboveThresholdChars <= 200);
  const s10 = slices.s10_cross_app_resume_cache;
  assert.equal(s10.passed, true, JSON.stringify(s10));
  assert.equal(s10.claudeCardUnchanged, true);
  assert.equal(s10.codexCardUnchanged, true);
  assert.equal(s10.cardHasCatchup, false);
  assert.ok(s10.catchupChars > 0 && s10.catchupChars <= 2500);
  assert.equal(s10.catchupOnce, true);
  assert.equal(s10.claudeTitle, 'refactor the cache layer');

  await writeFile(abGoodPath, JSON.stringify({
    schemaVersion: 1,
    summary: {
      arms: {
        on: { totalTokens: 1000, uncachedInputTokens: 600, outputTokens: 200, passRate: 1, reReadCount: 0 },
        off: { totalTokens: 1400, uncachedInputTokens: 900, outputTokens: 250, passRate: 0.8, reReadCount: 3 },
      },
    },
  }));

  const resGood = runCli([
    'compare',
    '--baseline', baselinePath,
    '--ab-report', abGoodPath,
    '--out', outDir,
    '--repo', repo,
    '--no-bench',
    '--json',
  ]);
  assert.equal(resGood.status, 0, resGood.stderr);
  const finalGood = JSON.parse(await readFile(join(outDir, 'final-comparison.json'), 'utf8'));
  assert.equal(finalGood.passed, true);
  assert.deepEqual(finalGood.counterIntuitiveFindings, []);

  // Synthetic counter-intuitive AB report: hooks ON cost more tokens and had worse passRate and more re-reads.
  await writeFile(abBadPath, JSON.stringify({
    schemaVersion: 1,
    summary: {
      arms: {
        on: { totalTokens: 2500, uncachedInputTokens: 1800, outputTokens: 400, passRate: 0.5, reReadCount: 4 },
        off: { totalTokens: 1200, uncachedInputTokens: 800, outputTokens: 200, passRate: 1.0, reReadCount: 1 },
      },
    },
  }));

  const resBad = runCli([
    'compare',
    '--baseline', baselinePath,
    '--ab-report', abBadPath,
    '--out', outDir,
    '--repo', repo,
    '--no-bench',
    '--json',
  ]);
  assert.equal(resBad.status, 1);
  const finalBad = JSON.parse(await readFile(join(outDir, 'final-comparison.json'), 'utf8'));
  assert.equal(finalBad.passed, false);
  assert.ok(finalBad.counterIntuitiveFindings.length >= 1);

  // Synthetic counter-intuitive slice failure (e.g. S1 resume > 120c, S1 notice not omitted, S8 79K > 0c).
  const badSlices = structuredClone(slices);
  badSlices.s1_session_start_resume.resumeChars = 500;
  badSlices.s1_session_start_resume.passed = false;
  badSlices.s1_guard_notice_dedup.hasNoticeSecondDistinct = true;
  badSlices.s1_guard_notice_dedup.passed = false;
  badSlices.s8_subagent_wrapup_threshold.belowThresholdChars = 140;
  badSlices.s8_subagent_wrapup_threshold.passed = false;
  badSlices.s10_cross_app_resume_cache.codexCardUnchanged = false;
  badSlices.s10_cross_app_resume_cache.passed = false;
  const cmpBadSlice = compareReports({
    baseline: JSON.parse(await readFile(baselinePath, 'utf8')),
    abReport: null,
    sliceChecks: badSlices,
  });
  assert.equal(cmpBadSlice.passed, false);
  assert.ok(cmpBadSlice.counterIntuitiveFindings.some((f) => f.area === 's1_session_start_resume'));
  assert.ok(cmpBadSlice.counterIntuitiveFindings.some((f) => f.area === 's1_guard_notice_dedup'));
  assert.ok(cmpBadSlice.counterIntuitiveFindings.some((f) => f.area === 's8_subagent_wrapup_threshold'));
  assert.ok(cmpBadSlice.counterIntuitiveFindings.some((f) => f.area === 's10_cross_app_resume_cache'));
});

test('compare deterministic slice checks isolate HOME/USERPROFILE and never mutate outer user configs', async (t) => {
  const outDir = await makeTempDir(t);
  const work = await makeTempDir(t);
  const outerHome = await makeTempDir(t, 'aw-token-ab-outer-home-');
  const codexDir = join(outerHome, '.codex');
  const geminiDir = join(outerHome, '.gemini');
  await mkdir(codexDir, { recursive: true });
  await mkdir(geminiDir, { recursive: true });
  const codexCfg = join(codexDir, 'config.toml');
  const geminiCfg = join(geminiDir, 'settings.json');
  const origCodex = 'model = "test"\n';
  const origGemini = '{"security":{"auth":{"selectedType":"oauth-personal"}}}\n';
  await writeFile(codexCfg, origCodex, 'utf8');
  await writeFile(geminiCfg, origGemini, 'utf8');

  const baselinePath = join(work, 'baseline.json');
  await writeFile(baselinePath, JSON.stringify({
    schemaVersion: 1,
    days: 30,
    apps: { claude: { status: 'ok', tokens: { totalCtx: 500000 } } },
  }));

  const res = runCli([
    'compare',
    '--baseline', baselinePath,
    '--out', outDir,
    '--repo', repo,
    '--no-bench',
    '--json',
  ], {
    env: {
      ...process.env,
      HOME: outerHome,
      USERPROFILE: outerHome,
      XDG_CONFIG_HOME: join(outerHome, '.config'),
      CODEX_HOME: codexDir,
      GEMINI_CONFIG_DIR: geminiDir,
      MNEMA_ASSUME_TTY: '1',
    },
  });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(await readFile(codexCfg, 'utf8'), origCodex);
  assert.equal(await readFile(geminiCfg, 'utf8'), origGemini);
});
