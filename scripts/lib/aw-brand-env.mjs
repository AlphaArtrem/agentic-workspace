// Sets AW brand defaults on Mnema environment variables before Mnema modules
// evaluate, so upstream packages/mnema/lib/memory/ emits AW CLI names, bins,
// and user-facing paths without needing runtime module-resolution hooks.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const AW_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const AW_DEFAULT_BIN = join(AW_ROOT, 'scripts', 'aw-memory.mjs');
export const AW_DEFAULT_MCP_BIN = join(AW_ROOT, 'scripts', 'aw-memory-mcp.mjs');

export function applyAwBrandDefaults(env = process.env) {
  env.MNEMA_CLI_NAME ??= 'aw-memory';
  env.MNEMA_DEFAULT_BIN ??= AW_DEFAULT_BIN;
  env.MNEMA_DEFAULT_MCP_BIN ??= AW_DEFAULT_MCP_BIN;
  return env;
}

applyAwBrandDefaults(process.env);
