// Tests for the Sonnet-main + Opus-advisor split: pure lib, settings CLI, and the hook (with a stub claude).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import {
  SONNET_GUIDE, buildBrief, isDecisionPrompt, isHeadless, isSonnet, mergeModelSplit, modelFromArgs, modelFromTranscript,
  modelSplitCommand, modelSplitStatus, packetContext, removeModelSplit, resolveModel,
} from './lib/model-split.mjs';

const CLI = new URL('./aw-model-split.mjs', import.meta.url).pathname;
const HOOK = new URL('./model-split-hook.mjs', import.meta.url).pathname;
const roots = [];
const temp = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aw-model-split-')));
  roots.push(dir);
  return dir;
};
after(() => roots.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe('lib', () => {
  test('decision prompts', () => {
    assert.ok(isDecisionPrompt('Please review this patch'));
    assert.ok(isDecisionPrompt('Which approach should we take?'));
    assert.ok(!isDecisionPrompt('what time is it'));
    assert.ok(!isDecisionPrompt('<task-notification> review done'));
  });
  test('model from args and headless', () => {
    assert.equal(modelFromArgs('claude --model=claude-sonnet-5-5 --x'), 'claude-sonnet-5-5');
    assert.equal(modelFromArgs('claude --model opus'), 'opus');
    assert.equal(modelFromArgs('claude'), null);
    assert.ok(isHeadless('claude -p hi'));
    assert.ok(isHeadless('claude --print hi'));
    assert.ok(!isHeadless('claude --plugin-dir x'));
  });
  test('model from transcript uses the last real assistant entry', () => {
    const line = (model) => JSON.stringify({ type: 'assistant', message: { model } });
    assert.equal(modelFromTranscript([line('a'), line('b'), line('<synthetic>'), '{partial'].join('\n')), 'b');
    assert.equal(modelFromTranscript(''), null);
  });
  test('resolveModel order', () => {
    const t = JSON.stringify({ type: 'assistant', message: { model: 'T' } });
    assert.equal(resolveModel({ transcriptText: t, parentArgs: '--model A', envModel: 'E', settingsModels: ['S'] }), 'T');
    assert.equal(resolveModel({ parentArgs: '--model A', envModel: 'E', settingsModels: ['S'] }), 'A');
    assert.equal(resolveModel({ envModel: 'E', settingsModels: ['S'] }), 'E');
    assert.equal(resolveModel({ settingsModels: [null, 'S'] }), 'S');
    assert.equal(resolveModel({}), null);
    assert.ok(isSonnet('claude-sonnet-5-5') && !isSonnet('opus') && !isSonnet(null));
  });
  test('texts', () => {
    assert.ok(SONNET_GUIDE.length < 2200 && SONNET_GUIDE.includes('code, not docs'));
    const brief = buildBrief('review it', ['x'.repeat(3000)]);
    assert.ok(brief.includes('review it') && brief.length < 2200);
    assert.ok(packetContext('P').includes('\nP\n'));
  });
  test('settings merge and removal keep foreign entries', () => {
    const base = { theme: 'dark', hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'other' }] }] } };
    const merged = mergeModelSplit(base, modelSplitCommand('/p/hook.mjs'));
    assert.equal(merged.model, 'sonnet');
    assert.deepEqual(modelSplitStatus(merged).hooks, { SessionStart: true, UserPromptSubmit: true });
    assert.deepEqual(mergeModelSplit(merged, modelSplitCommand('/p/hook.mjs')), merged);
    assert.deepEqual(removeModelSplit(merged, { modelSetByAw: 'sonnet' }), base);
    assert.equal(mergeModelSplit({ model: 'opus' }).model, 'opus');
    assert.equal(removeModelSplit({ model: 'opus' }, { modelSetByAw: 'sonnet' }).model, 'opus');
  });
});

describe('cli', () => {
  const run = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 20000 });

  test('install, status, uninstall round trip', () => {
    const dir = temp();
    const file = join(dir, 'settings.json');
    const foreign = { hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'keep-me' }] }] }, env: { A: '1' } };
    writeFileSync(file, JSON.stringify(foreign));
    assert.equal(run(['install', '--user', '--settings', file]).status, 0);
    const installed = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(installed.model, 'sonnet');
    assert.ok(installed.hooks.UserPromptSubmit.some((g) => g.hooks.some((h) => h.command === 'keep-me')));
    assert.ok(readdirSync(dir).some((name) => name.includes('.aw-backup-')));
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'aw-model-split.json'), 'utf8')), { modelSetByAw: 'sonnet' });
    assert.match(run(['install', '--user', '--settings', file]).stdout, /No change/);
    const status = JSON.parse(run(['status', '--user', '--json', '--settings', file]).stdout);
    assert.deepEqual([status.hooks.SessionStart, status.hooks.UserPromptSubmit, status.modelSetByAw, status.model], [true, true, true, 'sonnet']);
    assert.equal(run(['uninstall', '--user', '--settings', file]).status, 0);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), foreign);
    assert.ok(!existsSync(join(dir, 'aw-model-split.json')));
  });

  test('a user-set model is never overwritten or removed', () => {
    const dir = temp();
    const file = join(dir, 'settings.json');
    writeFileSync(file, JSON.stringify({ model: 'opus' }));
    run(['install', '--user', '--settings', file]);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).model, 'opus');
    run(['uninstall', '--user', '--settings', file]);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { model: 'opus' });
  });

  test('uninstall leaves a model the user changed after install', () => {
    const dir = temp();
    const file = join(dir, 'settings.json');
    run(['install', '--user', '--settings', file]);
    const edited = JSON.parse(readFileSync(file, 'utf8'));
    edited.model = 'opus';
    writeFileSync(file, JSON.stringify(edited));
    run(['uninstall', '--user', '--settings', file]);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).model, 'opus');
  });

  test('invalid JSON is refused and untouched; dry run writes nothing', () => {
    const dir = temp();
    const file = join(dir, 'settings.json');
    writeFileSync(file, '{nope');
    const result = run(['install', '--user', '--settings', file]);
    assert.notEqual(result.status, 0);
    assert.equal(readFileSync(file, 'utf8'), '{nope');
    const fresh = join(dir, 'new.json');
    assert.match(run(['install', '--user', '--dry-run', '--settings', fresh]).stdout, /Would update/);
    assert.ok(!existsSync(fresh));
  });
});

describe('hook', () => {
  const dir = temp();
  const stub = join(dir, 'claude-stub.mjs');
  // Stub claude: records argv/cwd/env; STUB_MODE picks ok, fail or hang (hang leaves a child whose pid is recorded).
  writeFileSync(stub, `#!${process.execPath}
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
appendFileSync(process.env.STUB_LOG, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), inner: process.env.AW_MODEL_SPLIT_INNER }) + '\\n');
if (process.env.STUB_MODE === 'fail') { process.stderr.write('boom'); process.exit(3); }
if (process.env.STUB_MODE === 'hang') {
  const child = spawn('sleep', ['300'], { stdio: 'ignore' });
  appendFileSync(process.env.STUB_LOG + '.pid', child.pid + '\\n');
  setInterval(() => {}, 1000);
} else {
  process.stdout.write(JSON.stringify({ result: 'Verdict: ship it', total_cost_usd: 0.25 }));
}
`);
  chmodSync(stub, 0o755);
  const sonnetTranscript = join(dir, 'sonnet.jsonl');
  const opusTranscript = join(dir, 'opus.jsonl');
  const entry = (type, extra) => JSON.stringify({ type, ...extra });
  writeFileSync(sonnetTranscript, [
    entry('user', { message: { content: 'earlier question' } }),
    entry('assistant', { message: { model: 'claude-sonnet-5-5', content: [{ type: 'text', text: 'earlier answer' }] } }),
  ].join('\n'));
  writeFileSync(opusTranscript, entry('assistant', { message: { model: 'claude-opus-5-5', content: 'x' } }));
  const pids = [];
  after(() => {
    for (const pid of pids) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    }
  });

  function runHook(input, { env = {}, parentArgs = 'claude --model=claude-sonnet-5-5' } = {}) {
    const state = temp();
    const log = join(state, 'stub.log');
    const cwd = temp();
    const result = spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ cwd, session_id: 's1', transcript_path: sonnetTranscript, ...input }),
      encoding: 'utf8',
      timeout: 20000,
      env: {
        ...process.env, HOME: state, ANTHROPIC_MODEL: '', AW_MODEL_SPLIT: '', AW_MODEL_SPLIT_INNER: '',
        AW_MODEL_SPLIT_PARENT_ARGS: parentArgs, AW_MODEL_SPLIT_STATE_DIR: join(state, 'st'),
        AW_MODEL_SPLIT_CLAUDE_BIN: stub, STUB_LOG: log, ...env,
      },
    });
    if (existsSync(`${log}.pid`)) pids.push(...readFileSync(`${log}.pid`, 'utf8').split('\n').filter(Boolean).map(Number));
    const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
    return { ...result, calls, state: join(state, 'st'), cwd };
  }
  const additional = (result) => JSON.parse(result.stdout).hookSpecificOutput.additionalContext;
  const start = { hook_event_name: 'SessionStart' };
  const submit = (prompt) => ({ hook_event_name: 'UserPromptSubmit', prompt });

  test('SessionStart prints the guide only for Sonnet', () => {
    const sonnet = runHook(start);
    assert.equal(sonnet.status, 0);
    assert.equal(JSON.parse(sonnet.stdout).hookSpecificOutput.hookEventName, 'SessionStart');
    assert.equal(additional(sonnet), SONNET_GUIDE);
    const opus = runHook({ ...start, transcript_path: opusTranscript }, { parentArgs: 'claude --model=claude-opus-5-5' });
    assert.deepEqual([opus.status, opus.stdout], [0, '']);
    const unknown = runHook({ ...start, transcript_path: join(dir, 'missing.jsonl') }, { parentArgs: 'claude' });
    assert.deepEqual([unknown.status, unknown.stdout], [0, '']);
  });

  test('skips for headless, off switch, and inner runs', () => {
    for (const result of [
      runHook(start, { parentArgs: 'claude -p hi --model=sonnet' }),
      runHook(start, { env: { AW_MODEL_SPLIT: 'off' } }),
      runHook(submit('please review'), { env: { AW_MODEL_SPLIT_INNER: '1' } }),
    ]) {
      assert.deepEqual([result.status, result.stdout, result.calls.length], [0, '', 0]);
    }
  });

  test('decision prompt runs the advisor read-only and injects the packet', () => {
    const result = runHook(submit('please review this patch'));
    assert.equal(result.status, 0);
    assert.equal(result.calls.length, 1);
    const [call] = result.calls;
    assert.equal(call.cwd, realpathSync(result.cwd));
    assert.equal(call.inner, '1');
    assert.ok(call.args.includes('opus') && !call.args.includes('bypassPermissions'));
    assert.ok(call.args[1].includes('please review this patch') && call.args[1].includes('earlier answer'));
    const text = additional(result);
    assert.match(text, /Advisor decision packet/);
    assert.match(text, /Verdict: ship it/);
    const runs = readFileSync(join(result.state, 'runs.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual([runs.length, runs[0].ok, runs[0].cost, runs[0].session], [1, true, 0.25, 's1']);
  });

  test('non-decision prompts and Opus sessions do not run the advisor', () => {
    assert.equal(runHook(submit('what is the time')).calls.length, 0);
    const opus = runHook({ ...submit('please review'), transcript_path: opusTranscript }, { parentArgs: 'claude --model=opus' });
    assert.deepEqual([opus.stdout, opus.calls.length], ['', 0]);
  });

  test('fails open with exit 0 when the advisor fails', () => {
    const result = runHook(submit('please review'), { env: { STUB_MODE: 'fail' } });
    assert.deepEqual([result.status, result.stdout, result.calls.length], [0, '', 1]);
    assert.match(readFileSync(join(result.state, 'runs.jsonl'), 'utf8'), /"ok":false/);
  });

  test('a hung advisor is killed with its children at the timeout', () => {
    const result = runHook(submit('please review'), { env: { STUB_MODE: 'hang', AW_MODEL_SPLIT_TIMEOUT_MS: '700' } });
    assert.deepEqual([result.status, result.stdout], [0, '']);
    assert.match(readFileSync(join(result.state, 'hook.log'), 'utf8'), /timed out/);
    assert.ok(pids.length > 0);
    // The child of the stub must be gone (group kill); ESRCH means it no longer exists.
    for (const pid of pids) {
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    }
  });

  test('invalid stdin fails open', () => {
    const result = spawnSync(process.execPath, [HOOK], {
      input: 'not json', encoding: 'utf8', timeout: 20000,
      env: { ...process.env, AW_MODEL_SPLIT_PARENT_ARGS: 'claude', AW_MODEL_SPLIT_STATE_DIR: join(temp(), 'st') },
    });
    assert.deepEqual([result.status, result.stdout], [0, '']);
  });
});
