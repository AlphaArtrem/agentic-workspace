// Claude-only, user-local usage fallback (pure helpers, no I/O beyond the two small readers).
// When the Claude plan is mostly used AND the window has a long way to run, the Sonnet session is told to
// send Sonnet-tier work to OpenCode (high) and Haiku-tier work to OpenCode (low). Off unless the user has a
// local config file; every doubt (no file, stale, malformed) means "no fallback" so Claude behaves as usual.
//
// Limits come from the Claude status line input (`rate_limits.five_hour|seven_day`: used_percentage 0-100,
// resets_at epoch seconds), saved by scripts/statusline-tap.mjs. Hooks get no limit data of their own.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FALLBACK_CONFIG_NAME = 'aw-usage-fallback.json';
export const LIMITS_STALE_MS = 10 * 60 * 1000;
const HOUR_S = 3600;
const DAY_S = 86_400;

export const configPath = (home = homedir()) => join(home, '.claude', FALLBACK_CONFIG_NAME);
export const limitsPath = (home = homedir()) => join(home, '.cache', 'aw-usage', 'claude-limits.json');

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const text = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
const positive = (v, fallback) => (Number.isFinite(v) && v >= 0 ? v : fallback);

// A model entry is `{ model: "provider/model", variant: "high" }`; both must be plain strings or the config is unusable.
function parseModel(entry) {
  if (!isObject(entry)) return null;
  const model = text(entry.model);
  const variant = text(entry.variant);
  return model && variant && !/[\s"'`$\\]/.test(model + variant) ? { model, variant } : null;
}

// Returns a normalised config, or null when disabled or unusable.
export function parseConfig(value) {
  if (!isObject(value) || value.enabled !== true) return null;
  const high = parseModel(value.models?.high);
  const low = parseModel(value.models?.low);
  if (!high || !low) return null;
  return {
    thresholdPct: positive(value.thresholdPct, 70),
    weeklyMinDaysLeft: positive(value.weeklyMinDaysLeft, 2),
    fiveHourMinHoursLeft: positive(value.fiveHourMinHoursLeft, 1),
    models: { high, low },
    statusLineOriginal: text(value.statusLineOriginal),
  };
}

function window(limits, key) {
  const w = limits?.[key];
  if (!isObject(w) || !Number.isFinite(w.used_percentage) || !Number.isFinite(w.resets_at)) return null;
  return { used: w.used_percentage, resetsAt: w.resets_at };
}

export const limitsFresh = (limits, now = Date.now()) => isObject(limits) && Number.isFinite(limits.writtenAt) && now - limits.writtenAt <= LIMITS_STALE_MS;

// Fallback is active when a window is used past the threshold and its reset is still far away:
// weekly: >= weeklyMinDaysLeft days left; 5-hour: > fiveHourMinHoursLeft hours left. `now` is epoch ms.
export function shouldFallback({ limits, config, now = Date.now() } = {}) {
  if (!config || !isObject(limits)) return { active: false, reasons: [] };
  if (!Number.isFinite(limits.writtenAt) || now - limits.writtenAt > LIMITS_STALE_MS) return { active: false, reasons: [] };
  const reasons = [];
  const week = window(limits, 'seven_day');
  if (week && week.used > config.thresholdPct && week.resetsAt - now / 1000 >= config.weeklyMinDaysLeft * DAY_S) {
    reasons.push(`weekly limit ${Math.round(week.used)}% used, ${((week.resetsAt - now / 1000) / DAY_S).toFixed(1)} days to reset`);
  }
  const five = window(limits, 'five_hour');
  if (five && five.used > config.thresholdPct && five.resetsAt - now / 1000 > config.fiveHourMinHoursLeft * HOUR_S) {
    reasons.push(`5-hour limit ${Math.round(five.used)}% used, ${((five.resetsAt - now / 1000) / HOUR_S).toFixed(1)} h to reset`);
  }
  return { active: reasons.length > 0, reasons };
}

// The instruction injected into the Sonnet session. The brief travels through project memory, so the
// OpenCode prompt is a short pointer, not the whole task.
export function fallbackContext({ reasons, config }) {
  const { high, low } = config.models;
  const run = (m) => `opencode run -m ${m.model}#${m.variant}`;
  return [
    `Claude usage fallback is ON (${reasons.join('; ')}). Spend less Claude quota:`,
    `- Work you would give a Sonnet-tier helper (builders, reviewers, diagnosis): \`${run(high)} "aw-memory resume <thread-id>"\`.`,
    `- Work you would give a Haiku-tier helper (search, summaries, test runs): \`${run(low)} "aw-memory resume <thread-id>"\`.`,
    'Write the brief first: `aw-memory thread new --title "<task>"`, then `aw-memory thread note <id> --text "<brief>"`; the opencode prompt carries only the id. Run it as one bounded Bash call with a timeout, one helper at a time (not `aw-memory swarm`: OpenCode models cannot be swarm workers). It answers by `thread note`; read that note, then check the files it names before relying on it.',
    'Keep the main session lean; the advisor and your own judgement stay on Claude. Secrets never go into a note.',
  ].join('\n');
}

export function readJsonOrNull(path, read = readFileSync) {
  try {
    return JSON.parse(read(path, 'utf8'));
  } catch {
    return null; // missing or malformed: no fallback
  }
}

// ---- status line wrapping (installer side) ----
export const TAP_PATH = fileURLToPath(new URL('../statusline-tap.mjs', import.meta.url));
export const tapCommand = () => `node ${JSON.stringify(TAP_PATH)}`;
const isTap = (settings) => String(settings?.statusLine?.command ?? '').includes('statusline-tap.mjs');

// Put the tap in front of the user's status line command and remember that command in the (raw) config so it
// can be put back. Returns new objects; nothing changes unless the config is enabled and the tap is absent.
export function wrapStatusLine(settings, rawConfig, command = tapCommand()) {
  if (!parseConfig(rawConfig) || isTap(settings)) return { settings, config: rawConfig };
  const original = typeof settings.statusLine?.command === 'string' ? settings.statusLine.command : '';
  return {
    settings: { ...settings, statusLine: { ...settings.statusLine, type: 'command', command } },
    config: { ...rawConfig, statusLineOriginal: original },
  };
}

export function unwrapStatusLine(settings, rawConfig) {
  if (!isTap(settings)) return { settings, config: rawConfig };
  // No remembered original (config file deleted or emptied): keep the tap rather than guess; it prints nothing harmful.
  if (typeof rawConfig?.statusLineOriginal !== 'string') return { settings, config: rawConfig };
  const original = typeof rawConfig?.statusLineOriginal === 'string' ? rawConfig.statusLineOriginal : '';
  const { statusLine, ...rest } = settings;
  const restored = original ? { ...rest, statusLine: { ...statusLine, command: original } } : rest;
  const { statusLineOriginal, ...config } = rawConfig ?? {};
  void statusLineOriginal;
  return { settings: restored, config };
}
