#!/usr/bin/env node
for (const [key, value] of Object.entries(process.env)) {
  if (key.startsWith('AW_MEMORY_') && value !== undefined) {
    process.env[`MNEMA_${key.slice('AW_MEMORY_'.length)}`] ??= value;
  }
}
if (process.env.AW_HOME !== undefined) process.env.MNEMA_HOME ??= process.env.AW_HOME;
if (process.env.AW_USER_SETTINGS !== undefined) process.env.MNEMA_USER_SETTINGS ??= process.env.AW_USER_SETTINGS;
process.env.MNEMA_STORE_DIR ??= '.aw/memory';
await import('../packages/mnema/bin/mnema-mcp.mjs');
