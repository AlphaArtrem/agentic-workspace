#!/usr/bin/env node
// Claude Code status line wrapper: saves the plan limits from the status line input, then runs the user's
// own status line command with the same input so what they see does not change. The saved file is what the
// usage-fallback hook reads (hooks get no limit data). Never fails the status line: any error is swallowed
// after the original command has run.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { configPath, limitsPath, readJsonOrNull } from './lib/usage-fallback.mjs';

export function limitsFromInput(input, now = Date.now()) {
  const rl = input?.rate_limits;
  if (!rl || typeof rl !== 'object') return null;
  const pick = (w) => (w && Number.isFinite(w.used_percentage) && Number.isFinite(w.resets_at)
    ? { used_percentage: w.used_percentage, resets_at: w.resets_at } : undefined);
  const out = { writtenAt: now, five_hour: pick(rl.five_hour), seven_day: pick(rl.seven_day) };
  return out.five_hour || out.seven_day ? out : null;
}

function saveLimits(file, limits) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(limits)}\n`, 'utf8');
  renameSync(tmp, file); // atomic: the hook never reads a half-written file
}

function main() {
  const raw = readFileSync(0, 'utf8');
  const original = readJsonOrNull(process.env.AW_USAGE_CONFIG || configPath(homedir()))?.statusLineOriginal;
  if (typeof original === 'string' && original) {
    const run = spawnSync(original, { input: raw, shell: true, encoding: 'utf8', timeout: 5000 });
    if (run.stdout) process.stdout.write(run.stdout);
  }
  try {
    const limits = limitsFromInput(JSON.parse(raw));
    if (limits) saveLimits(process.env.AW_USAGE_LIMITS || limitsPath(homedir()), limits);
  } catch (error) {
    process.stderr.write(`statusline-tap: ${error.message}\n`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try { main(); } catch (error) { process.stderr.write(`statusline-tap: ${error.message}\n`); }
}
