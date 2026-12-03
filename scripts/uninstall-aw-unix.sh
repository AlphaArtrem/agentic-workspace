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

# Removes target_path only when it is the link the installer made: a symlink whose
# readlink matches source_path exactly, the same check the installer uses. Anything
# else (the user's own file or folder, or a link elsewhere) is left in place.
# rm -f on the link itself never follows it into the clone.
remove_workspace_link() {
  local source_path="$1"
  local target_path="$2"

  if [ ! -e "${target_path}" ] && [ ! -L "${target_path}" ]; then
    return
  fi

  if [ -L "${target_path}" ] && [ "$(readlink "${target_path}")" = "${source_path}" ]; then
    rm -f "${target_path}"
    echo "Removed ${target_path}"
  else
    echo "Skipped ${target_path}: not a link to this workspace"
  fi
}

# USER_SOURCES[i] is what the installer links USER_TARGETS[i] to.
USER_TARGETS=(
  "${AW_HOME}/.agents/skills"
  "${AW_HOME}/.agents/references"
  "${AW_HOME}/.cursor/skills"
  "${AW_HOME}/.cursor/references"
  "${AW_HOME}/.claude/skills"
  "${AW_HOME}/.claude/references"
  "${AW_HOME}/.codex/AGENTS.md"
  "${AW_HOME}/.claude/CLAUDE.md"
  "${AW_HOME}/.claude/rules"
)
USER_SOURCES=(
  "${REPO_ROOT}/.agents/skills"
  "${REPO_ROOT}/.agents/references"
  "${REPO_ROOT}/.agents/skills"
  "${REPO_ROOT}/.agents/references"
  "${REPO_ROOT}/.agents/skills"
  "${REPO_ROOT}/.agents/references"
  "${REPO_ROOT}/.agents/global/AGENTS.md"
  "${REPO_ROOT}/.agents/global/CLAUDE.md"
  "${REPO_ROOT}/.agents/rules"
)

for index in "${!USER_TARGETS[@]}"; do
  remove_workspace_link "${USER_SOURCES[${index}]}" "${USER_TARGETS[${index}]}"
done

# Agents are linked file by file; remove only the links that point into this clone.
# Their targets join the backup listing below.
for agent_source in "${REPO_ROOT}/.agents/agents"/*.md; do
  [ -e "${agent_source}" ] || continue
  remove_workspace_link "${agent_source}" "${AW_HOME}/.claude/agents/$(basename "${agent_source}")"
  USER_TARGETS+=("${AW_HOME}/.claude/agents/$(basename "${agent_source}")")
done
for role_source in "${REPO_ROOT}/.agents/codex-agents"/*.toml; do
  [ -e "${role_source}" ] || continue
  remove_workspace_link "${role_source}" "${AW_HOME}/.codex/agents/$(basename "${role_source}")"
  USER_TARGETS+=("${AW_HOME}/.codex/agents/$(basename "${role_source}")")
done

# Drop the aw-* skill overrides the installer merged into the user's settings.
if command -v node >/dev/null 2>&1; then
  node "${REPO_ROOT}/scripts/aw-skills.mjs" apply --user --remove --settings "${AW_HOME}/.claude/settings.json"
  node "${REPO_ROOT}/scripts/aw-memory.mjs" hooks uninstall --user --settings "${AW_HOME}/.claude/settings.json"
  node "${REPO_ROOT}/scripts/aw-skills.mjs" hooks uninstall --user --settings "${AW_HOME}/.claude/settings.json"
else
  echo "Skipped skill override cleanup: node not found"
fi

# Remove the command shims the installer wrote (only files carrying its marker).
for tool in aw-memory aw-skills; do
  shim="${AW_HOME}/.agents/bin/${tool}"
  if [ -f "${shim}" ] && grep -q "aw command shim" "${shim}"; then
    remove_path_if_present "${shim}"
  fi
done
rmdir "${AW_HOME}/.agents/bin" 2>/dev/null || true

# Repo-local generated outputs live inside the clone, so they are always removed.
remove_path_if_present "${REPO_ROOT}/AGENTS.md"
remove_path_if_present "${REPO_ROOT}/CLAUDE.md"
remove_path_if_present "${REPO_ROOT}/AGENT.md"
remove_path_if_present "${REPO_ROOT}/.cursor/rules/agentic-workspace.mdc"
remove_path_if_present "${REPO_ROOT}/.agents/skills"
remove_path_if_present "${REPO_ROOT}/.agents/references"
remove_path_if_present "${REPO_ROOT}/.agents/global"
remove_path_if_present "${REPO_ROOT}/.agents/rules"
remove_path_if_present "${REPO_ROOT}/.agents/agents"
remove_path_if_present "${REPO_ROOT}/.agents/codex-agents"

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
