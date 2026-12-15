#!/usr/bin/env node
// AW memory runs on Mnema (packages/mnema). The bridge maps AW settings, keeps
// the .aw/memory store and AW names, and reports a missing submodule.
// The server adds AW's read-only tools (skills, rules, advisor, health) on top
// of the memory tools; Mnema keeps the root and root-origin handling, so a
// root the client picked never triggers a self-heal.
import { prepareMnema } from './lib/mnema-bridge.mjs';

if (prepareMnema('mnema-mcp.mjs')) {
  const { startMcpServer, usage } = await import('../packages/mnema/lib/memory/mcp-server.mjs');
  const { createAwOverlay } = await import('./lib/aw-mcp-overlay.mjs');
  try {
    await startMcpServer({ overlay: createAwOverlay() });
  } catch (error) {
    process.stderr.write(`${error.message}\n\n${usage()}\n`);
    process.exit(1);
  }
}
