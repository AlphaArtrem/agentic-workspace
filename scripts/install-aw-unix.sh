#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
AW_HOME="${AW_HOME:-${HOME}}"

require_command() {
  local command_name="$1"

  if ! command -v "${command_name}" >/dev/null 2>&1; then
    echo "Missing required command: ${command_name}" >&2
    exit 1
  fi
}

force_symlink_path() {
  local source_path="$1"
  local target_path="$2"

  mkdir -p "$(dirname "${target_path}")"
  rm -rf "${target_path}"
  ln -s "${source_path}" "${target_path}"
}

require_command node

cd "${REPO_ROOT}"
node scripts/sync-rules.mjs
node scripts/sync-instructions.mjs
node scripts/sync-skills.mjs

AGENTS_SKILLS_SOURCE="${REPO_ROOT}/.agents/skills"
AGENTS_REFERENCES_SOURCE="${REPO_ROOT}/.agents/references"
CODEX_INSTRUCTIONS_SOURCE="${REPO_ROOT}/AGENTS.md"
CLAUDE_INSTRUCTIONS_SOURCE="${REPO_ROOT}/CLAUDE.md"
AGENTS_SKILLS_TARGET="${AW_HOME}/.agents/skills"
AGENTS_REFERENCES_TARGET="${AW_HOME}/.agents/references"
CURSOR_SKILLS_TARGET="${AW_HOME}/.cursor/skills"
CURSOR_REFERENCES_TARGET="${AW_HOME}/.cursor/references"
CLAUDE_SKILLS_TARGET="${AW_HOME}/.claude/skills"
CLAUDE_REFERENCES_TARGET="${AW_HOME}/.claude/references"
CODEX_INSTRUCTIONS_TARGET="${AW_HOME}/.codex/AGENTS.md"
CLAUDE_INSTRUCTIONS_TARGET="${AW_HOME}/.claude/CLAUDE.md"

force_symlink_path "${AGENTS_SKILLS_SOURCE}" "${AGENTS_SKILLS_TARGET}"
force_symlink_path "${AGENTS_REFERENCES_SOURCE}" "${AGENTS_REFERENCES_TARGET}"
force_symlink_path "${AGENTS_SKILLS_SOURCE}" "${CURSOR_SKILLS_TARGET}"
force_symlink_path "${AGENTS_REFERENCES_SOURCE}" "${CURSOR_REFERENCES_TARGET}"
force_symlink_path "${AGENTS_SKILLS_SOURCE}" "${CLAUDE_SKILLS_TARGET}"
force_symlink_path "${AGENTS_REFERENCES_SOURCE}" "${CLAUDE_REFERENCES_TARGET}"
force_symlink_path "${CODEX_INSTRUCTIONS_SOURCE}" "${CODEX_INSTRUCTIONS_TARGET}"
force_symlink_path "${CLAUDE_INSTRUCTIONS_SOURCE}" "${CLAUDE_INSTRUCTIONS_TARGET}"

cat <<EOF
Installed Agentic Workspace links:
  ${AGENTS_SKILLS_TARGET} -> ${AGENTS_SKILLS_SOURCE}
  ${AGENTS_REFERENCES_TARGET} -> ${AGENTS_REFERENCES_SOURCE}
  ${CURSOR_SKILLS_TARGET} -> ${AGENTS_SKILLS_SOURCE}
  ${CURSOR_REFERENCES_TARGET} -> ${AGENTS_REFERENCES_SOURCE}
  ${CLAUDE_SKILLS_TARGET} -> ${AGENTS_SKILLS_SOURCE}
  ${CLAUDE_REFERENCES_TARGET} -> ${AGENTS_REFERENCES_SOURCE}
  ${CODEX_INSTRUCTIONS_TARGET} -> ${CODEX_INSTRUCTIONS_SOURCE}
  ${CLAUDE_INSTRUCTIONS_TARGET} -> ${CLAUDE_INSTRUCTIONS_SOURCE}
EOF

# Printed only: MCP registration writes per-harness config, so it stays opt-in.
cat <<EOF
Optional project memory MCP server (not registered automatically):
  node ${REPO_ROOT}/scripts/aw-memory-mcp.mjs
  See website/docs/project-memory/project-memory-mcp.md for Claude Code and Codex setup.
EOF
