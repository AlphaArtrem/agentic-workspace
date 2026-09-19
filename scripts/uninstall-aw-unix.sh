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

USER_TARGETS=(
  "${AW_HOME}/.agents/skills"
  "${AW_HOME}/.agents/references"
  "${AW_HOME}/.cursor/skills"
  "${AW_HOME}/.cursor/references"
  "${AW_HOME}/.claude/skills"
  "${AW_HOME}/.claude/references"
  "${AW_HOME}/.codex/AGENTS.md"
  "${AW_HOME}/.claude/CLAUDE.md"
)

for target_path in "${USER_TARGETS[@]}"; do
  remove_path_if_present "${target_path}"
done

remove_path_if_present "${REPO_ROOT}/AGENTS.md"
remove_path_if_present "${REPO_ROOT}/CLAUDE.md"
remove_path_if_present "${REPO_ROOT}/AGENT.md"
remove_path_if_present "${REPO_ROOT}/.cursor/rules/agentic-workspace.mdc"
remove_path_if_present "${REPO_ROOT}/.agents/skills"
remove_path_if_present "${REPO_ROOT}/.agents/references"

# The installer moves pre-existing paths to <path>.aw-backup-<timestamp> rather
# than deleting them. Backups are the user's data, so list them and leave them.
backups_found=0
for target_path in "${USER_TARGETS[@]}"; do
  for backup in "${target_path}".aw-backup-*; do
    if [ -e "${backup}" ] || [ -L "${backup}" ]; then
      if [ "${backups_found}" -eq 0 ]; then
        echo "Backups made by the installer were kept. To restore one, move it back, for example:"
      fi
      backups_found=1
      echo "  mv \"${backup}\" \"${target_path}\""
    fi
  done
done
