#!/usr/bin/env node
// AW memory runs on Mnema (packages/mnema). The bridge maps AW settings, keeps
// the .aw/memory store and AW names, and reports a missing submodule.
// `aw-memory swarm ...` is AW's own multi-app worker fleet (scripts/aw-swarm.mjs)
// and never reaches Mnema. `aw-memory board` is the read-only live view of those runs (scripts/aw-board.mjs).
import { prepareMnema } from './lib/mnema-bridge.mjs';

if (process.argv[2] === 'swarm') {
  const { main } = await import('./aw-swarm.mjs');
  process.exitCode = await main(process.argv.slice(3));
} else if (process.argv[2] === 'board') {
  const { main } = await import('./aw-board.mjs');
  process.exitCode = await main(process.argv.slice(3));
} else if (prepareMnema('mnema.mjs')) {
  await import('../packages/mnema/bin/mnema.mjs');
}
