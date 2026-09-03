#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
AW_HOME="${AW_HOME:-${HOME}}"

remove_path_if_present() {
  local target_path="$1"

  if [ -e "${target_path}" ] || [ -L "${target_path}" ]; then
    rm -rf "${target_path}"
    echo "Removed ${target_path}"
  fi
}

remove_path_if_present "${AW_HOME}/.agents/skills"
remove_path_if_present "${AW_HOME}/.agents/references"
remove_path_if_present "${AW_HOME}/.cursor/skills"
remove_path_if_present "${AW_HOME}/.cursor/references"
remove_path_if_present "${AW_HOME}/.claude/skills"
remove_path_if_present "${AW_HOME}/.claude/references"
remove_path_if_present "${AW_HOME}/.codex/AGENTS.md"
remove_path_if_present "${AW_HOME}/.claude/CLAUDE.md"

remove_path_if_present "${REPO_ROOT}/AGENTS.md"
remove_path_if_present "${REPO_ROOT}/CLAUDE.md"
remove_path_if_present "${REPO_ROOT}/AGENT.md"
remove_path_if_present "${REPO_ROOT}/.cursor/rules/agentic-workspace.mdc"
remove_path_if_present "${REPO_ROOT}/.agents/skills"
remove_path_if_present "${REPO_ROOT}/.agents/references"
