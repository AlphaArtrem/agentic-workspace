// Pace estimate for a plan-limit window, in the spirit of Usage Monitor's burn rate but only the maths.
// A window of known length started at (resetsAt - length). The average pace since then is
// usedPct / elapsed; at that pace the limit is reached after (100 - usedPct) / pace more time.
// It is an average over the window, not a forecast: the page words it as "at this pace".

const HOUR = 3600e3;
// The only window lengths the apps report (Claude 5-hour and weekly, Codex primary and secondary, agy).
const LENGTHS = [
  [/(^|\b)(5|five)[- ]?h(our)?/i, 5 * HOUR],
  [/(week|7[- ]?d|seven)/i, 7 * 24 * HOUR],
];

export function windowLengthMs(label) {
  const text = String(label ?? '');
  for (const [re, ms] of LENGTHS) if (re.test(text)) return ms;
  return null;
}

// -> { paceLabel, untilLimitMs, beforeReset } or null when it cannot be told honestly.
export function limitEta({ usedPct, resetsAtMs, label, now = Date.now() }) {
  const length = windowLengthMs(label);
  if (!length || !Number.isFinite(usedPct) || !Number.isFinite(resetsAtMs)) return null;
  if (usedPct <= 0 || usedPct >= 100) return null;
  const elapsed = now - (resetsAtMs - length);
  // Too early in the window, or a reset time in the past or beyond one window: the average is noise.
  if (elapsed < 0.05 * length || elapsed > length || resetsAtMs <= now) return null;
  const pctPerHour = usedPct / (elapsed / HOUR);
  const untilLimitMs = ((100 - usedPct) / pctPerHour) * HOUR;
  return { pctPerHour: Math.round(pctPerHour * 10) / 10, untilLimitMs, beforeReset: untilLimitMs < resetsAtMs - now };
}

export function formatSpan(ms) {
  const minutes = Math.max(1, Math.round(ms / 60e3));
  if (minutes < 90) return `${minutes} min`;
  const hours = minutes / 60;
  if (hours < 48) return `${Math.round(hours * 10) / 10} h`;
  return `${Math.round(hours / 24)} days`;
}

// One line for the bar, or null. Never claims a limit will run out when the window resets first.
export function etaText(args) {
  const eta = limitEta(args);
  if (!eta) return null;
  return eta.beforeReset
    ? `at this pace, runs out in ${formatSpan(eta.untilLimitMs)} (before it resets)`
    : 'at this pace, lasts until it resets';
}
