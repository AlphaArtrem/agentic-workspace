#!/usr/bin/env node
// PreToolUse hook: denies a native swarm tool and points to `aw-memory swarm run --plan <file>`.
//   node scripts/swarm-block-hook.mjs --app claude|codex|cursor|copilot|antigravity
// Reads one tool call from stdin. Fail open: unparsable input or any error allows the call
// (silent, exit 0; Antigravity gets {"decision":"allow"}). Only a deliberate Codex deny exits 2.
import { readFileSync } from 'node:fs';
import { SWARM_BLOCK_APPS, decide } from './lib/swarm-block.mjs';

function main() {
  const at = process.argv.indexOf('--app');
  const app = at === -1 ? 'claude' : process.argv[at + 1];
  if (!SWARM_BLOCK_APPS.includes(app)) return;
  let payload = null;
  try {
    payload = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    payload = null;
  }
  const reply = decide(app, payload);
  if (!reply) return;
  if (reply.stdout) process.stdout.write(`${reply.stdout}\n`);
  if (reply.stderr) process.stderr.write(`${reply.stderr}\n`);
  process.exitCode = reply.exitCode;
}

main();
