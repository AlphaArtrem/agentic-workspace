// Which memory hooks get per-file domain rules (MNEMA_PATH_RULES). Only apps
// without path-scoped rule files: Claude Code and Antigravity already load
// ~/.claude/rules and ~/.gemini/config/rules by path. No side effects on import,
// so the bridge can use it before it maps AW_MEMORY_* onto MNEMA_*.
import { join } from 'node:path';

const PATH_RULES_HARNESS_FLAGS = new Set(['--codex-user', '--cursor', '--cursor-user', '--copilot', '--copilot-user', '--opencode', '--opencode-user']);

export function wantsPathRules(argv = process.argv) {
  return argv.some((arg) => PATH_RULES_HARNESS_FLAGS.has(arg));
}

export function pathRulesFile(awRoot) {
  return join(awRoot, '.agents', 'rules-compact.json');
}
