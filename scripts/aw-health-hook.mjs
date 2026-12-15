#!/usr/bin/env node
// SessionStart hook for AW hook health. Uses only Node built-ins on the warm
// cache fast path (<24h); dynamically loads ./lib/hook-health.mjs only when the
// cache is missing, corrupt, or stale. Always exits 0 and emits user-only
// notices (0 model context tokens).
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DAY_MS = 24 * 60 * 60 * 1000;

function resolveCachePath(env) {
  if (typeof env.AW_HEALTH_CACHE_PATH === 'string' && env.AW_HEALTH_CACHE_PATH.trim() !== '') {
    return env.AW_HEALTH_CACHE_PATH;
  }
  const home = env.AW_HOME || env.HOME || homedir();
  return join(home, '.cache', 'aw-skills', 'health.json');
}

function writeCacheBestEffort(cachePath, data) {
  try {
    mkdirSync(dirname(cachePath), { recursive: true });
    const tmp = `${cachePath}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(data)}\n`, 'utf8');
    renameSync(tmp, cachePath);
  } catch (error) {
    // Fail-open: an unwritable cache path must never break SessionStart.
    void error;
  }
}

function readCacheBestEffort(cachePath) {
  try {
    const parsed = JSON.parse(readFileSync(cachePath, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {
    return null;
  }
  return null;
}

function formatNoticeForHarness(notice, harness) {
  const safeNotice = String(notice ?? '').slice(0, 300);
  // Cursor and Copilot sessionStart have no user-only channel; the notice goes to the
  // model as context (same shapes mnema uses), so it can tell the user.
  if (harness === 'cursor') return `${JSON.stringify({ additional_context: safeNotice })}\n`;
  if (harness === 'copilot') return `${JSON.stringify({ additionalContext: safeNotice })}\n`;
  const isAntigravity = harness === 'antigravity';
  if (isAntigravity) {
    return `${JSON.stringify({
      injectSteps: [{
        systemMessage: {
          systemMessage: '',
          metadata: { user_markdown: safeNotice },
        },
      }],
    })}\n`;
  }
  return `${JSON.stringify({ systemMessage: safeNotice })}\n`;
}

export async function runHealthHookSessionStart({
  argv = process.argv.slice(2),
  env = process.env,
  stdinText,
  now = Date.now(),
  healthOptions = {},
} = {}) {
  let raw = '';
  if (stdinText !== undefined) {
    raw = String(stdinText);
  } else {
    try {
      raw = readFileSync(0, 'utf8');
    } catch {
      raw = '';
    }
  }

  const isAntigravity = !argv.includes('--cursor') && !argv.includes('--copilot') && (argv.includes('--antigravity')
    || /"(?:conversationId|hookEventName|toolCall)"/.test(raw));
  // Explicit flags win; --codex keeps the default systemMessage shape.
  const harness = argv.includes('--cursor') ? 'cursor'
    : argv.includes('--copilot') ? 'copilot'
      : isAntigravity ? 'antigravity'
        : argv.includes('--codex') ? 'codex' : 'claude';
  // Antigravity, Cursor and Copilot expect a JSON object even when silent (as mnema prints).
  const emptyOut = ['antigravity', 'cursor', 'copilot'].includes(harness) ? '{}\n' : '';

  if (env.AW_HOOK_HEALTH === 'off') {
    return { stdout: emptyOut, exitCode: 0 };
  }

  try {
    const cachePath = resolveCachePath(env);
    const cached = readCacheBestEffort(cachePath);
    const hasFreshCache = cached
      && typeof cached.checkedAtMs === 'number'
      && typeof cached.healthy === 'boolean'
      && (now - cached.checkedAtMs >= 0)
      && (now - cached.checkedAtMs < DAY_MS);

    if (hasFreshCache) {
      if (cached.healthy && !(typeof cached.notice === 'string' && cached.notice.length > 0)) {
        return { stdout: emptyOut, exitCode: 0 };
      }
      const lastNotified = typeof cached.lastNotifiedAtMs === 'number' ? cached.lastNotifiedAtMs : null;
      const due = !lastNotified || (now - lastNotified >= DAY_MS);
      const notice = typeof cached.notice === 'string' ? cached.notice : '';
      if (due && notice.length > 0) {
        writeCacheBestEffort(cachePath, { ...cached, lastNotifiedAtMs: now });
        return { stdout: formatNoticeForHarness(notice, harness), exitCode: 0 };
      }
      return { stdout: emptyOut, exitCode: 0 };
    }

    const prevLastNotified = cached && typeof cached.lastNotifiedAtMs === 'number'
      ? cached.lastNotifiedAtMs
      : null;

    const { runHookHealth, formatHealthNotice } = await import('./lib/hook-health.mjs');
    const home = env.AW_HOME || env.HOME || homedir();
    const report = await runHookHealth({ home, env, timeBudgetMs: 2000, ...healthOptions });
    const notice = formatHealthNotice(report);
    const notRecentlyNotified = !prevLastNotified || (now - prevLastNotified >= DAY_MS);
    const shouldNotify = notice.length > 0 && notRecentlyNotified;

    writeCacheBestEffort(cachePath, {
      checkedAtMs: now,
      healthy: report.healthy,
      notice,
      lastNotifiedAtMs: shouldNotify ? now : prevLastNotified,
      issueCount: (report.issues?.length ?? 0) + (report.activeTranscriptErrors?.length ?? 0),
    });

    if (shouldNotify) {
      return { stdout: formatNoticeForHarness(notice, harness), exitCode: 0 };
    }
    return { stdout: emptyOut, exitCode: 0 };
  } catch (error) {
    void error;
    return { stdout: emptyOut, exitCode: 0 };
  }
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  const scriptPath = fileURLToPath(import.meta.url);
  try {
    return realpathSync(process.argv[1]) === realpathSync(scriptPath);
  } catch {
    return resolve(process.argv[1]) === resolve(scriptPath);
  }
}

if (isDirectRun()) {
  const result = await runHealthHookSessionStart();
  if (result.stdout) process.stdout.write(result.stdout);
  process.exitCode = result.exitCode;
}
