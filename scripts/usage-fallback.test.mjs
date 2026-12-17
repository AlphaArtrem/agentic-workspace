// Claude-only usage fallback: decision rule, status line tap, hook note, and installer wrap/unwrap.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import {
  fallbackContext, parseConfig, shouldFallback, tapCommand, unwrapStatusLine, wrapStatusLine,
} from './lib/usage-fallback.mjs';
import { limitsFromInput } from './statusline-tap.mjs';

const HOOK = new URL('./model-split-hook.mjs', import.meta.url).pathname;
const TAP = new URL('./statusline-tap.mjs', import.meta.url).pathname;
const CLI = new URL('./aw-model-split.mjs', import.meta.url).pathname;
const roots = [];
const temp = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aw-usage-fallback-')));
  roots.push(dir);
  return dir;
};
after(() => roots.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const RAW = {
  enabled: true,
  models: {
    high: { model: 'nano-gpt/TEE/deepseek-v4.1-flash-1214:thinking', variant: 'high' },
    low: { model: 'nano-gpt/qwen/qwen4-35b-a3b', variant: 'low' },
  },
};
const config = parseConfig(RAW);
const NOW = 1_800_000_000_000;
const sec = NOW / 1000;
const limits = (five, week) => ({
  writtenAt: NOW - 60_000,
  five_hour: { used_percentage: five[0], resets_at: sec + five[1] * 3600 },
  seven_day: { used_percentage: week[0], resets_at: sec + week[1] * 86_400 },
});

describe('shouldFallback', () => {
  test('weekly: over 70% with 2 or more days left', () => {
    assert.equal(shouldFallback({ limits: limits([10, 4], [71, 2]), config, now: NOW }).active, true);
    assert.equal(shouldFallback({ limits: limits([10, 4], [70, 5]), config, now: NOW }).active, false); // not "more than" 70
    assert.equal(shouldFallback({ limits: limits([10, 4], [90, 1.9]), config, now: NOW }).active, false); // renews soon
  });
  test('five hour: over 70% with more than 1 hour left', () => {
    assert.equal(shouldFallback({ limits: limits([71, 1.01], [10, 5]), config, now: NOW }).active, true);
    assert.equal(shouldFallback({ limits: limits([99, 1], [10, 5]), config, now: NOW }).active, false);
    assert.equal(shouldFallback({ limits: limits([50, 4], [10, 5]), config, now: NOW }).active, false);
  });
  test('either window is enough and both are reported', () => {
    const verdict = shouldFallback({ limits: limits([80, 3], [80, 3]), config, now: NOW });
    assert.equal(verdict.reasons.length, 2);
  });
  test('fails open: no config, stale, malformed or missing limits', () => {
    const hot = limits([99, 4], [99, 5]);
    assert.equal(shouldFallback({ limits: hot, config: null, now: NOW }).active, false);
    assert.equal(shouldFallback({ limits: { ...hot, writtenAt: NOW - 11 * 60_000 }, config, now: NOW }).active, false);
    assert.equal(shouldFallback({ limits: { writtenAt: NOW, five_hour: { used_percentage: 'x' } }, config, now: NOW }).active, false);
    assert.equal(shouldFallback({ limits: null, config, now: NOW }).active, false);
  });
});

describe('parseConfig and context', () => {
  test('needs enabled true and both models', () => {
    assert.equal(parseConfig({ ...RAW, enabled: false }), null);
    assert.equal(parseConfig({ enabled: true, models: { high: RAW.models.high } }), null);
    assert.equal(parseConfig({ ...RAW, models: { ...RAW.models, low: { model: 'a b', variant: 'low' } } }), null);
    assert.equal(config.thresholdPct, 70);
  });
  test('context names both models and passes the brief through memory', () => {
    const text = fallbackContext({ reasons: ['weekly'], config });
    assert.match(text, /nano-gpt\/TEE\/deepseek-v4\.1-flash-1214:thinking#high/);
    assert.match(text, /nano-gpt\/qwen\/qwen4-35b-a3b#low/);
    assert.match(text, /thread note/);
  });
});

describe('statusline tap', () => {
  test('keeps only the limit fields', () => {
    const saved = limitsFromInput({ rate_limits: { five_hour: { used_percentage: 5, resets_at: 9, extra: 1 } }, secret: 'x' }, 7);
    assert.deepEqual(saved, { writtenAt: 7, five_hour: { used_percentage: 5, resets_at: 9 }, seven_day: undefined });
    assert.equal(limitsFromInput({ model: 'x' }), null);
  });
  test('saves limits and passes the original status line through', () => {
    const dir = temp();
    writeFileSync(join(dir, 'cfg.json'), JSON.stringify({ ...RAW, statusLineOriginal: 'cat' }));
    const input = JSON.stringify({ hello: 1, rate_limits: { seven_day: { used_percentage: 80, resets_at: 99 } } });
    const run = spawnSync(process.execPath, [TAP], {
      input, encoding: 'utf8',
      env: { ...process.env, AW_USAGE_CONFIG: join(dir, 'cfg.json'), AW_USAGE_LIMITS: join(dir, 'sub', 'limits.json') },
    });
    assert.equal(run.status, 0);
    assert.equal(run.stdout, input); // `cat` echoed the same input
    assert.equal(JSON.parse(readFileSync(join(dir, 'sub', 'limits.json'), 'utf8')).seven_day.used_percentage, 80);
  });
  test('bad input never fails the status line', () => {
    const run = spawnSync(process.execPath, [TAP], { input: 'not json', encoding: 'utf8', env: { ...process.env, AW_USAGE_CONFIG: join(temp(), 'none.json') } });
    assert.equal(run.status, 0);
  });
});

describe('hook', () => {
  function runHook(input, { cfg, lim, home = temp() } = {}) {
    const state = join(home, 'st');
    if (cfg) writeFileSync(join(home, 'cfg.json'), JSON.stringify(cfg));
    if (lim) writeFileSync(join(home, 'lim.json'), JSON.stringify(lim));
    const transcript = join(home, 't.jsonl');
    writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { model: 'claude-sonnet-5-5', content: [] } })}\n`);
    const result = spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ cwd: home, session_id: 's1', transcript_path: transcript, ...input }), encoding: 'utf8', timeout: 20000,
      env: {
        ...process.env, HOME: home, CLAUDE_CODE_ENTRYPOINT: 'cli', ANTHROPIC_MODEL: '', AW_MODEL_SPLIT: '', AW_MODEL_SPLIT_INNER: '',
        AW_MODEL_SPLIT_PARENT_ARGS: 'claude --model=claude-sonnet-5-5', AW_MODEL_SPLIT_STATE_DIR: state,
        AW_USAGE_CONFIG: join(home, 'cfg.json'), AW_USAGE_LIMITS: join(home, 'lim.json'),
      },
    });
    return { ...result, home };
  }
  const hot = () => ({ ...limits([10, 4], [90, 5]), writtenAt: Date.now() });
  const ctx = (r) => (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : '');

  test('SessionStart adds the fallback note after the guide when limits are tight', () => {
    const r = runHook({ hook_event_name: 'SessionStart', source: 'startup' }, { cfg: RAW, lim: hot() });
    assert.equal(r.status, 0);
    assert.match(ctx(r), /Model routing/);
    assert.match(ctx(r), /usage fallback is ON/);
  });
  test('no config, or calm limits: no fallback text', () => {
    assert.doesNotMatch(ctx(runHook({ hook_event_name: 'SessionStart', source: 'startup' }, { lim: hot() })), /fallback/);
    const calm = { ...limits([10, 4], [10, 5]), writtenAt: Date.now() };
    assert.doesNotMatch(ctx(runHook({ hook_event_name: 'SessionStart', source: 'startup' }, { cfg: RAW, lim: calm })), /fallback/);
  });
  test('a prompt says it once, not on every prompt', () => {
    const first = runHook({ hook_event_name: 'UserPromptSubmit', prompt: 'hello there' }, { cfg: RAW, lim: hot() });
    assert.match(ctx(first), /usage fallback is ON/);
    const stale = runHook({ hook_event_name: 'UserPromptSubmit', prompt: 'after idle' }, { home: first.home, lim: { ...hot(), writtenAt: Date.now() - 3_600_000 } });
    assert.equal(stale.stdout, ''); // stale limits: no OFF flap
    const second = runHook({ hook_event_name: 'UserPromptSubmit', prompt: 'and again' }, { home: first.home });
    assert.equal(second.stdout, ''); // same state, already said
  });
});

describe('status line wrap', () => {
  test('wraps once, remembers the original, and restores it', () => {
    const settings = { statusLine: { type: 'command', command: 'python3 sl.py' }, other: 1 };
    const wrapped = wrapStatusLine(settings, RAW);
    assert.equal(wrapped.settings.statusLine.command, tapCommand());
    assert.equal(wrapped.config.statusLineOriginal, 'python3 sl.py');
    const again = wrapStatusLine(wrapped.settings, wrapped.config);
    assert.deepEqual(again, wrapped); // idempotent
    const back = unwrapStatusLine(wrapped.settings, wrapped.config);
    assert.deepEqual(back.settings, settings);
    assert.equal('statusLineOriginal' in back.config, false);
  });
  test('no status line before: the wrap is removed again; disabled config changes nothing', () => {
    const wrapped = wrapStatusLine({}, RAW);
    assert.equal(unwrapStatusLine(wrapped.settings, wrapped.config).settings.statusLine, undefined);
    const off = wrapStatusLine({ a: 1 }, { ...RAW, enabled: false });
    assert.deepEqual(off.settings, { a: 1 });
  });
  test('disabled or emptied config takes the tap out and keeps the original command', () => {
    const wrapped = wrapStatusLine({ statusLine: { type: 'command', command: 'echo hi' } }, RAW);
    const off = unwrapStatusLine(wrapped.settings, { ...wrapped.config, enabled: false });
    assert.equal(off.settings.statusLine.command, 'echo hi');
    // config file gone: the original is unknown, so the tap stays instead of dropping the user's command
    assert.deepEqual(unwrapStatusLine(wrapped.settings, {}).settings, wrapped.settings);
  });
  test('installer CLI wraps only when the local config exists', () => {
    const dir = temp();
    mkdirSync(dir, { recursive: true });
    const settings = join(dir, 'settings.json');
    writeFileSync(settings, JSON.stringify({ statusLine: { type: 'command', command: 'echo hi' } }));
    const run = (action) => spawnSync(process.execPath, [CLI, action, '--user', '--settings', settings], { encoding: 'utf8' });
    run('install');
    assert.equal(JSON.parse(readFileSync(settings, 'utf8')).statusLine.command, 'echo hi'); // no config: untouched
    writeFileSync(join(dir, 'aw-usage-fallback.json'), JSON.stringify(RAW));
    run('install');
    assert.match(JSON.parse(readFileSync(settings, 'utf8')).statusLine.command, /statusline-tap\.mjs/);
    assert.equal(JSON.parse(readFileSync(join(dir, 'aw-usage-fallback.json'), 'utf8')).statusLineOriginal, 'echo hi');
    assert.match(run('install').stdout, /No change/);
    run('uninstall');
    assert.equal(JSON.parse(readFileSync(settings, 'utf8')).statusLine.command, 'echo hi');
  });
});
