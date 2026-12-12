#!/usr/bin/env node
// AW memory runs on Mnema (packages/mnema). The bridge maps AW settings, keeps
// the .aw/memory store and AW names, and reports a missing submodule.
import { prepareMnema } from './lib/mnema-bridge.mjs';

if (prepareMnema('mnema-mcp.mjs')) await import('../packages/mnema/bin/mnema-mcp.mjs');
