#!/usr/bin/env node
// Launcher for `aw-skills find`. The skill dir may be reached through a symlink
// (~/.claude/skills -> repo/.agents/skills), so resolve the real path first and
// walk up to the repo root instead of assuming a fixed relative depth.
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

let dir = dirname(realpathSync(fileURLToPath(import.meta.url)));
while (!existsSync(join(dir, 'scripts', 'aw-skills.mjs'))) {
  const parent = dirname(dir);
  if (parent === dir) {
    console.error('skill-find: cannot locate scripts/aw-skills.mjs above the launcher');
    process.exit(1);
  }
  dir = parent;
}

const result = spawnSync(process.execPath, [join(dir, 'scripts', 'aw-skills.mjs'), 'find', ...process.argv.slice(2)], {
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
