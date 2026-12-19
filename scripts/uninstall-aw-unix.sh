#!/usr/bin/env bash
set -euo pipefail
MCP_REMOVE_FAILED=0

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
export AW_HOME="${AW_HOME:-${HOME}}"
AW_CODEX_HOME="${CODEX_HOME:-${AW_HOME}/.codex}"
case "${AW_CODEX_HOME}" in
  /*) ;;
  *) AW_CODEX_HOME="${PWD}/${AW_CODEX_HOME}" ;;
esac
AW_GEMINI_CONFIG_DIR="${GEMINI_CONFIG_DIR:-${AW_HOME}/.gemini/config}"
case "${AW_GEMINI_CONFIG_DIR}" in
  /*) ;;
  *) AW_GEMINI_CONFIG_DIR="${PWD}/${AW_GEMINI_CONFIG_DIR}" ;;
esac
if [ -n "${AW_OPENCODE_CONFIG_DIR:-}" ]; then
  AW_OPENCODE_CONFIG_DIR="${AW_OPENCODE_CONFIG_DIR}"
elif [ -n "${OPENCODE_CONFIG_DIR:-}" ]; then
  AW_OPENCODE_CONFIG_DIR="${OPENCODE_CONFIG_DIR}"
elif [ "${AW_HOME}" != "${HOME:-}" ]; then
  AW_OPENCODE_CONFIG_DIR="${AW_HOME}/.config/opencode"
else
  AW_OPENCODE_CONFIG_DIR="${XDG_CONFIG_HOME:-${AW_HOME}/.config}/opencode"
fi
case "${AW_OPENCODE_CONFIG_DIR}" in
  /*) ;;
  *) AW_OPENCODE_CONFIG_DIR="${PWD}/${AW_OPENCODE_CONFIG_DIR}" ;;
esac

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
  local legacy_source="${3:-}"

  if [ ! -e "${target_path}" ] && [ ! -L "${target_path}" ]; then
    return
  fi

  if [ -L "${target_path}" ] && { [ "$(readlink "${target_path}")" = "${source_path}" ] || { [ -n "${legacy_source}" ] && [ "$(readlink "${target_path}")" = "${legacy_source}" ]; }; }; then
    rm -f "${target_path}"
    echo "Removed ${target_path}"
  else
    echo "Skipped ${target_path}: not a link to this workspace"
  fi
}

remove_codex_role() {
  local target_path="$1"
  local role_name="$(basename "${target_path}" .toml)"
  local expected_header="# Generated from .aw_registry/workspace/agents/${role_name}.md by scripts/sync-instructions.mjs; do not edit."
  local header=""

  if [ -L "${target_path}" ]; then
    remove_workspace_link "${REPO_ROOT}/.agents/codex-agents/${role_name}.toml" "${target_path}"
  elif [ -f "${target_path}" ] &&
      { IFS= read -r header || [ -n "${header}" ]; } < "${target_path}" &&
      [ "${header%$'\r'}" = "${expected_header}" ]; then
    rm -f "${target_path}"
    echo "Removed ${target_path}"
  fi
}

# USER_SOURCES[i] is what the installer links USER_TARGETS[i] to.
USER_TARGETS=(
  "${AW_HOME}/.agents/skills"
  "${AW_HOME}/.agents/references"
  "${AW_HOME}/.cursor/skills"
  "${AW_HOME}/.cursor/references"
  "${AW_HOME}/.copilot/copilot-instructions.md"
  "${AW_HOME}/.copilot/skills"
  "${AW_HOME}/.claude/skills"
  "${AW_HOME}/.claude/references"
  "${AW_CODEX_HOME}/AGENTS.md"
  "${AW_HOME}/.claude/CLAUDE.md"
  "${AW_HOME}/.claude/rules"
  "${AW_GEMINI_CONFIG_DIR}/AGENTS.md"
  "${AW_GEMINI_CONFIG_DIR}/references"
  "${AW_OPENCODE_CONFIG_DIR}/AGENTS.md"
  "${AW_OPENCODE_CONFIG_DIR}/references"
  "${AW_OPENCODE_CONFIG_DIR}/skills"
)
USER_SOURCES=(
  "${REPO_ROOT}/.agents/skills"
  "${REPO_ROOT}/.agents/references"
  "${REPO_ROOT}/.agents/skills"
  "${REPO_ROOT}/.agents/references"
  "${REPO_ROOT}/.agents/global/AGENTS.md"
  "${REPO_ROOT}/.agents/skills"
  "${REPO_ROOT}/.agents/skills"
  "${REPO_ROOT}/.agents/references"
  "${REPO_ROOT}/.agents/global/AGENTS.md"
  "${REPO_ROOT}/.agents/global/CLAUDE.md"
  "${REPO_ROOT}/.agents/rules"
  "${REPO_ROOT}/.agents/global/GEMINI.md"
  "${REPO_ROOT}/.agents/references"
  "${REPO_ROOT}/.agents/global/AGENTS.md"
  "${REPO_ROOT}/.agents/references"
  "${REPO_ROOT}/.agents/skills"
)

for index in "${!USER_TARGETS[@]}"; do
  remove_workspace_link "${USER_SOURCES[${index}]}" "${USER_TARGETS[${index}]}"
done

# Rules and agents are linked file by file; remove only the links that point into this clone.
# Their targets join the backup listing below.
for rule_source in "${REPO_ROOT}/.agents/antigravity-rules"/*.md; do
  [ -e "${rule_source}" ] || continue
  rule_target="${AW_GEMINI_CONFIG_DIR}/rules/$(basename "${rule_source}")"
  remove_workspace_link "${rule_source}" "${rule_target}"
  USER_TARGETS+=("${rule_target}")
done
for source_dir_kind in copilot-agents:agent.md:.copilot/agents cursor-agents:md:.cursor/agents opencode-agents:md:OPENCODE copilot-instructions:instructions.md:.copilot/instructions; do
  source_dir="${REPO_ROOT}/.agents/${source_dir_kind%%:*}"
  rest="${source_dir_kind#*:}"
  suffix="${rest%%:*}"
  target_rel="${rest#*:}"
  if [ "${target_rel}" = "OPENCODE" ]; then target_dir="${AW_OPENCODE_CONFIG_DIR}/agents"; else target_dir="${AW_HOME}/${target_rel}"; fi
  for new_source in "${source_dir}"/*."${suffix}"; do
    [ -e "${new_source}" ] || continue
    new_target="${target_dir}/$(basename "${new_source}")"
    remove_workspace_link "${new_source}" "${new_target}"
    USER_TARGETS+=("${new_target}")
  done
done
for agent_source in "${REPO_ROOT}/.agents/claude-agents"/*.md; do
  [ -e "${agent_source}" ] || continue
  agent_name="$(basename "${agent_source}")"
  remove_workspace_link "${agent_source}" "${AW_HOME}/.claude/agents/${agent_name}" "${REPO_ROOT}/.agents/agents/${agent_name}"
  USER_TARGETS+=("${AW_HOME}/.claude/agents/${agent_name}")
  remove_workspace_link "${agent_source}" "${AW_HOME}/.copilot/agents/${agent_name}" "${REPO_ROOT}/.agents/agents/${agent_name}"
  USER_TARGETS+=("${AW_HOME}/.copilot/agents/${agent_name}")
done
for agent_source in "${REPO_ROOT}/.agents/agents"/*.md; do
  [ -e "${agent_source}" ] || continue
  agent_name="$(basename "${agent_source}")"
  if [ ! -e "${REPO_ROOT}/.agents/claude-agents/${agent_name}" ]; then
    remove_workspace_link "${agent_source}" "${AW_HOME}/.claude/agents/${agent_name}"
    USER_TARGETS+=("${AW_HOME}/.claude/agents/${agent_name}")
    remove_workspace_link "${agent_source}" "${AW_HOME}/.copilot/agents/${agent_name}"
    USER_TARGETS+=("${AW_HOME}/.copilot/agents/${agent_name}")
  fi
  remove_workspace_link "${agent_source}" "${AW_GEMINI_CONFIG_DIR}/agents/${agent_name}"
  USER_TARGETS+=("${AW_GEMINI_CONFIG_DIR}/agents/${agent_name}")
  remove_workspace_link "${agent_source}" "${AW_OPENCODE_CONFIG_DIR}/agents/${agent_name}"
  USER_TARGETS+=("${AW_OPENCODE_CONFIG_DIR}/agents/${agent_name}")
done
CODEX_AGENTS_SOURCE="${REPO_ROOT}/.agents/codex-agents"
CODEX_AGENTS_TARGET="${AW_CODEX_HOME}/agents"
# Keep restore hints for generated role names even when the user deleted a copy.
for role_source in "${CODEX_AGENTS_SOURCE}"/*.toml; do
  [ -f "${role_source}" ] || continue
  USER_TARGETS+=("${CODEX_AGENTS_TARGET}/$(basename "${role_source}")")
done
for role_target in "${CODEX_AGENTS_TARGET}"/*.toml; do
  [ -f "${role_target}" ] || [ -L "${role_target}" ] || continue
  remove_codex_role "${role_target}"
  if [ ! -f "${CODEX_AGENTS_SOURCE}/$(basename "${role_target}")" ]; then
    USER_TARGETS+=("${role_target}")
  fi
done

# Drop the aw-* skill overrides the installer merged into the user's settings.
if command -v node >/dev/null 2>&1; then
  node "${REPO_ROOT}/scripts/aw-skills.mjs" apply --user --remove --settings "${AW_HOME}/.claude/settings.json"
  node "${REPO_ROOT}/scripts/aw-skills.mjs" apply --user --remove --target antigravity --settings "${AW_GEMINI_CONFIG_DIR}/skills.json"
  node "${REPO_ROOT}/scripts/aw-memory.mjs" hooks uninstall --user --settings "${AW_HOME}/.claude/settings.json"
  node "${REPO_ROOT}/scripts/aw-memory.mjs" hooks uninstall --user --targets codex --settings "${AW_CODEX_HOME}/hooks.json"
  node "${REPO_ROOT}/scripts/aw-memory.mjs" hooks uninstall --user --targets antigravity --settings "${AW_GEMINI_CONFIG_DIR}/hooks.json"
  node "${REPO_ROOT}/scripts/aw-memory.mjs" hooks uninstall --user --targets cursor --settings "${AW_HOME}/.cursor/hooks.json"
  node "${REPO_ROOT}/scripts/aw-memory.mjs" hooks uninstall --user --targets copilot --settings "${AW_HOME}/.copilot/hooks/aw-hooks.json"
  AW_OPENCODE_CONFIG_DIR="${AW_OPENCODE_CONFIG_DIR}" node "${REPO_ROOT}/scripts/aw-memory.mjs" hooks uninstall --user --targets opencode
  AW_HOME="${AW_HOME}" MNEMA_HOME="${AW_HOME}" node "${REPO_ROOT}/scripts/aw-memory.mjs" schedule uninstall --global >/dev/null || true
  # Remove exactly the MCP clients the installer recorded; no record means nothing to do.
  MCP_RECORD="${AW_HOME}/.aw-memory/mcp-clients.json"
  if [ -f "${MCP_RECORD}" ]; then
    if MCP_CLIENTS="$(node -e '
const { readFileSync } = require("node:fs");
const doc = JSON.parse(readFileSync(process.argv[1], "utf8"));
if (!doc || typeof doc.clients !== "object" || doc.clients === null) throw new Error("no clients object");
// Only user-level entries: --remove-mcp-clients works on user scope; a project-level entry belongs to that project.
process.stdout.write(Object.keys(doc.clients).filter((name) => doc.clients[name] && doc.clients[name].user).join(","));
' "${MCP_RECORD}")"; then
      if [ -n "${MCP_CLIENTS}" ]; then
        # A failed removal must not stop the rest of the uninstall; it makes the final exit non-zero.
        if ! node "${REPO_ROOT}/scripts/aw-memory.mjs" setup --remove-mcp-clients "${MCP_CLIENTS}"; then
          echo "Warning: MCP client removal failed for: ${MCP_CLIENTS}" >&2
          MCP_REMOVE_FAILED=1
        fi
      fi
    else
      echo "Warning: could not read ${MCP_RECORD}; skipping MCP client removal" >&2
    fi
  fi
  # Removes the AW tor-vm guard and restores any legacy guard entries it replaced.
  node "${REPO_ROOT}/scripts/lib/vm-guard-install.mjs" uninstall --home "${AW_HOME}"
  node "${REPO_ROOT}/scripts/aw-skills.mjs" hooks uninstall --user --settings "${AW_HOME}/.claude/settings.json"
  node "${REPO_ROOT}/scripts/aw-skills.mjs" hooks uninstall --user --target antigravity --settings "${AW_GEMINI_CONFIG_DIR}/hooks.json"
  node "${REPO_ROOT}/scripts/aw-skills.mjs" hooks uninstall --user --target codex --settings "${AW_CODEX_HOME}/hooks.json"
  node "${REPO_ROOT}/scripts/aw-skills.mjs" hooks uninstall --user --target cursor --settings "${AW_HOME}/.cursor/hooks.json"
  node "${REPO_ROOT}/scripts/aw-skills.mjs" hooks uninstall --user --target copilot --settings "${AW_HOME}/.copilot/hooks/aw-hooks.json"
  node "${REPO_ROOT}/scripts/aw-skills.mjs" hooks uninstall --user --health --target claude --settings "${AW_HOME}/.claude/settings.json"
  node "${REPO_ROOT}/scripts/aw-skills.mjs" hooks uninstall --user --health --target codex --settings "${AW_CODEX_HOME}/hooks.json"
  node "${REPO_ROOT}/scripts/aw-skills.mjs" hooks uninstall --user --health --target antigravity --settings "${AW_GEMINI_CONFIG_DIR}/hooks.json"
  node "${REPO_ROOT}/scripts/aw-skills.mjs" hooks uninstall --user --health --target cursor --settings "${AW_HOME}/.cursor/hooks.json"
  node "${REPO_ROOT}/scripts/aw-skills.mjs" hooks uninstall --user --health --target copilot --settings "${AW_HOME}/.copilot/hooks/aw-hooks.json"
  node "${REPO_ROOT}/scripts/aw-skills.mjs" hooks uninstall --user --rtk --target claude --settings "${AW_HOME}/.claude/settings.json"
  node "${REPO_ROOT}/scripts/aw-skills.mjs" hooks uninstall --user --rtk --target codex --settings "${AW_CODEX_HOME}/hooks.json"
  node "${REPO_ROOT}/scripts/aw-skills.mjs" hooks uninstall --user --rtk --target antigravity --settings "${AW_GEMINI_CONFIG_DIR}/hooks.json"
  node "${REPO_ROOT}/scripts/aw-skills.mjs" hooks uninstall --user --rtk --target cursor --settings "${AW_HOME}/.cursor/hooks.json"
  node "${REPO_ROOT}/scripts/aw-skills.mjs" hooks uninstall --user --rtk --target copilot --settings "${AW_HOME}/.copilot/hooks/aw-hooks.json"
  AW_OPENCODE_CONFIG_DIR="${AW_OPENCODE_CONFIG_DIR}" node "${REPO_ROOT}/scripts/aw-skills.mjs" hooks uninstall --user --rtk --target opencode
  AW_HOME="${AW_HOME}" node "${REPO_ROOT}/scripts/lib/vscode-jsonc.mjs" uninstall
  node "${REPO_ROOT}/scripts/aw-model-split.mjs" uninstall --user --settings "${AW_HOME}/.claude/settings.json"
  node - "${AW_HOME}/.claude/settings.json" <<'UNINSTALL_MODEL_SETTINGS_JS'
// Removes only AW-owned modelSettings.<model>.autoCompactWindow values
// recorded in aw-added-settings.json, leaving user-customized values and other
// keys intact. Writes settings.json before updating or deleting the record.
const fs = require('node:fs');
const path = require('node:path');
const file = process.argv[process.argv.length - 1];
const addedFile = path.join(path.dirname(file), 'aw-added-settings.json');
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const writeAtomic = (targetPath, doc, existed) => {
  let target = targetPath;
  let mode = 0o644;
  if (existed) {
    target = fs.realpathSync(targetPath);
    mode = fs.statSync(target).mode & 0o777;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.aw-tmp-${process.pid}`;
  fs.writeFileSync(temp, `${JSON.stringify(doc, null, 2)}\n`, { mode });
  fs.chmodSync(temp, mode);
  fs.renameSync(temp, target);
};
let addedText = null;
try {
  addedText = fs.readFileSync(addedFile, 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
if (addedText === null) process.exit(0);
let addedDoc;
try {
  addedDoc = JSON.parse(addedText);
} catch (error) {
  console.log(`Skipped modelSettings autoCompactWindow uninstall: ${addedFile} is not valid JSON (${error.message}); left as it is.`);
  process.exit(0);
}
if (!isObject(addedDoc)) {
  console.log(`Skipped modelSettings autoCompactWindow uninstall: ${addedFile} has an unexpected shape; left as it is.`);
  process.exit(0);
}
if (addedDoc.modelSettings === undefined) process.exit(0);
if (!isObject(addedDoc.modelSettings)) {
  console.log(`Skipped modelSettings autoCompactWindow uninstall: ${addedFile} has an unexpected shape; left as it is.`);
  process.exit(0);
}
let text = null;
try {
  text = fs.readFileSync(file, 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
let settings = null;
if (text !== null) {
  try {
    settings = JSON.parse(text);
  } catch (error) {
    console.log(`Skipped modelSettings autoCompactWindow uninstall: ${file} is not valid JSON (${error.message}); left as it is.`);
    process.exit(0);
  }
  if (!isObject(settings) || (settings.modelSettings !== undefined && !isObject(settings.modelSettings))) {
    console.log(`Skipped modelSettings autoCompactWindow uninstall: ${file} has an unexpected shape; left as it is.`);
    process.exit(0);
  }
}
let settingsChanged = false;
if (settings && isObject(settings.modelSettings)) {
  for (const [model, recorded] of Object.entries(addedDoc.modelSettings)) {
    const entry = settings.modelSettings[model];
    if (!isObject(entry) || entry.autoCompactWindow === undefined || entry.autoCompactWindow !== recorded) continue;
    delete entry.autoCompactWindow;
    settingsChanged = true;
    if (Object.keys(entry).length === 0) delete settings.modelSettings[model];
  }
  if (settingsChanged && Object.keys(settings.modelSettings).length === 0) {
    delete settings.modelSettings;
  }
}
if (settingsChanged) {
  writeAtomic(file, settings, text !== null);
}
delete addedDoc.modelSettings;
if (Object.keys(addedDoc).length === 0) {
  fs.rmSync(addedFile, { force: true });
} else {
  writeAtomic(addedFile, addedDoc, true);
}
console.log(settingsChanged ? 'modelSettings autoCompactWindow: removed' : 'modelSettings autoCompactWindow: unchanged');
UNINSTALL_MODEL_SETTINGS_JS
  node - "${AW_HOME}/.claude/settings.json" <<'UNINSTALL_CLAUDE_AUTO_MEMORY_JS'
// Restores or removes only AW-owned Claude auto-memory settings recorded in
// aw-added-settings.json, leaving user-modified values intact. Writes
// settings.json before updating or deleting the record.
const fs = require('node:fs');
const path = require('node:path');
const file = process.argv[process.argv.length - 1];
const addedFile = path.join(path.dirname(file), 'aw-added-settings.json');
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const writeAtomic = (targetPath, doc, existed) => {
  let target = targetPath;
  let mode = 0o644;
  if (existed) {
    target = fs.realpathSync(targetPath);
    mode = fs.statSync(target).mode & 0o777;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.aw-tmp-${process.pid}`;
  fs.writeFileSync(temp, `${JSON.stringify(doc, null, 2)}\n`, { mode });
  fs.chmodSync(temp, mode);
  fs.renameSync(temp, target);
};
let addedText = null;
try {
  addedText = fs.readFileSync(addedFile, 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
if (addedText === null) process.exit(0);
let addedDoc;
try {
  addedDoc = JSON.parse(addedText);
} catch (error) {
  console.log(`Skipped claude auto-memory uninstall: ${addedFile} is not valid JSON (${error.message}); left as it is.`);
  process.exit(0);
}
if (!isObject(addedDoc)) {
  console.log(`Skipped claude auto-memory uninstall: ${addedFile} has an unexpected shape; left as it is.`);
  process.exit(0);
}
if (addedDoc.claudeAutoMemory === undefined) process.exit(0);
if (!isObject(addedDoc.claudeAutoMemory)) {
  console.log(`Skipped claude auto-memory uninstall: ${addedFile} has an unexpected shape; left as it is.`);
  process.exit(0);
}
let text = null;
try {
  text = fs.readFileSync(file, 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
let settings = null;
if (text !== null) {
  try {
    settings = JSON.parse(text);
  } catch (error) {
    console.log(`Skipped claude auto-memory uninstall: ${file} is not valid JSON (${error.message}); left as it is.`);
    process.exit(0);
  }
  if (!isObject(settings)) {
    console.log(`Skipped claude auto-memory uninstall: ${file} has an unexpected shape; left as it is.`);
    process.exit(0);
  }
}
let settingsChanged = false;
if (settings) {
  for (const [k, entry] of Object.entries(addedDoc.claudeAutoMemory)) {
    if (!isObject(entry)) continue;
    if (!Object.hasOwn(settings, k) || settings[k] !== entry.value) continue;
    if (entry.hadPrevious === true) {
      settings[k] = entry.previous;
    } else {
      delete settings[k];
    }
    settingsChanged = true;
  }
}
if (settingsChanged) {
  writeAtomic(file, settings, text !== null);
}
delete addedDoc.claudeAutoMemory;
if (Object.keys(addedDoc).length === 0) {
  fs.rmSync(addedFile, { force: true });
} else {
  writeAtomic(addedFile, addedDoc, true);
}
console.log(settingsChanged ? 'claude auto-memory: restored' : 'claude auto-memory: unchanged');
UNINSTALL_CLAUDE_AUTO_MEMORY_JS
else
  echo "Skipped skill override cleanup: node not found"
fi

# Remove the command shims the installer wrote (only files carrying its marker).
for tool in aw-memory aw-skills token-bench; do
  shim="${AW_HOME}/.agents/bin/${tool}"
  if [ -f "${shim}" ] && grep -q "aw command shim" "${shim}"; then
    remove_path_if_present "${shim}"
  fi
done
if command -v node >/dev/null 2>&1; then
  node "${SCRIPT_DIR}/lib/remove-legacy-mnema-shim.mjs" "${AW_HOME}/.agents/bin" mnema
elif [ ! -L "${AW_HOME}/.agents/bin/mnema" ] && [ -f "${AW_HOME}/.agents/bin/mnema" ]; then
  echo "Skipped legacy AW Memory shim check: node not found" >&2
fi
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
remove_path_if_present "${REPO_ROOT}/.agents/antigravity-rules"
remove_path_if_present "${REPO_ROOT}/.agents/claude-agents"
remove_path_if_present "${REPO_ROOT}/.agents/copilot-agents"
remove_path_if_present "${REPO_ROOT}/.agents/cursor-agents"
remove_path_if_present "${REPO_ROOT}/.agents/opencode-agents"
remove_path_if_present "${REPO_ROOT}/.agents/copilot-instructions"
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

exit "${MCP_REMOVE_FAILED}"
