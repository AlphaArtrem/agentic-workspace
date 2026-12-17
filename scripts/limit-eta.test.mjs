import assert from 'node:assert/strict';
import test from 'node:test';
import { etaText, formatSpan, limitEta, windowLengthMs } from './assets/limit-eta.mjs';

const H = 3600e3;
const now = Date.UTC(2026, 11, 16, 12, 0, 0);

test('window length is read from the labels the apps use', () => {
  assert.equal(windowLengthMs('5-hour window'), 5 * H);
  assert.equal(windowLengthMs('5h'), 5 * H);
  assert.equal(windowLengthMs('Weekly window'), 7 * 24 * H);
  assert.equal(windowLengthMs('monthly'), null);
});

test('a fast pace runs out before the reset, a slow one lasts', () => {
  // 3 of 5 hours gone, 60% used: 20%/h, 2 h to the limit, reset in 2 h -> not before reset (equal), use 70%.
  const fast = limitEta({ usedPct: 70, resetsAtMs: now + 2 * H, label: '5-hour window', now });
  assert.equal(fast.pctPerHour, 23.3);
  assert.equal(fast.beforeReset, true);
  assert.equal(formatSpan(fast.untilLimitMs), '77 min');
  const slow = limitEta({ usedPct: 10, resetsAtMs: now + 2 * H, label: '5-hour window', now });
  assert.equal(slow.beforeReset, false);
  assert.equal(etaText({ usedPct: 10, resetsAtMs: now + 2 * H, label: '5-hour window', now }), 'at this pace, lasts until it resets');
  assert.match(etaText({ usedPct: 70, resetsAtMs: now + 2 * H, label: '5-hour window', now }), /runs out in 77 min \(before it resets\)/);
});

test('no estimate when it would be a guess', () => {
  const base = { usedPct: 50, resetsAtMs: now + 2 * H, label: '5-hour window', now };
  assert.equal(limitEta({ ...base, usedPct: 0 }), null, 'nothing used yet');
  assert.equal(limitEta({ ...base, usedPct: 100 }), null, 'already at the limit');
  assert.equal(limitEta({ ...base, resetsAtMs: now + 4.9 * H }), null, 'window just started');
  assert.equal(limitEta({ ...base, resetsAtMs: now - H }), null, 'reset time in the past');
  assert.equal(limitEta({ ...base, resetsAtMs: now + 6 * H }), null, 'reset beyond one window');
  assert.equal(limitEta({ ...base, label: 'monthly' }), null, 'unknown window length');
  assert.equal(limitEta({ ...base, usedPct: NaN }), null);
});

test('spans read plainly', () => {
  assert.equal(formatSpan(30 * 60e3), '30 min');
  assert.equal(formatSpan(5 * H), '5 h');
  assert.equal(formatSpan(5 * 24 * H), '5 days');
});
