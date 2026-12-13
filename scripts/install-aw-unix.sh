#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
AW_HOME="${AW_HOME:-${HOME}}"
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

require_command() {
  local command_name="$1"

  if ! command -v "${command_name}" >/dev/null 2>&1; then
    echo "Missing required command: ${command_name}" >&2
    exit 1
  fi
}

# One timestamp per run so every backup from the same install sorts together.
BACKUP_STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_COUNT=0

# Moves an existing path aside instead of deleting it. A caller can supply a
# staging nonce to give concurrent runs distinct backup names.
backup_path() {
  local target_path="$1"
  local backup_stamp="${BACKUP_STAMP}${2:+-$2}"
  local backup_target="${target_path}.aw-backup-${backup_stamp}"
  local suffix=1

  while [ -e "${backup_target}" ] || [ -L "${backup_target}" ]; do
    backup_target="${target_path}.aw-backup-${backup_stamp}-${suffix}"
    suffix=$((suffix + 1))
  done

  mv "${target_path}" "${backup_target}" || return
  BACKUP_COUNT=$((BACKUP_COUNT + 1))
  echo "Backed up ${target_path} -> ${backup_target}"
}

# Links target_path to source_path. A link that already points at source_path is
# left alone, so re-runs are idempotent; anything else at target_path (a real
# file or directory, or a link elsewhere) is backed up, never deleted.
link_path() {
  local source_path="$1"
  local target_path="$2"
  local legacy_source="${3:-}"

  if [ -L "${target_path}" ] && [ "$(readlink "${target_path}")" = "${source_path}" ]; then
    return
  fi

  mkdir -p "$(dirname "${target_path}")"
  if [ -n "${legacy_source}" ] && [ -L "${target_path}" ] && [ "$(readlink "${target_path}")" = "${legacy_source}" ]; then
    rm -f "${target_path}"
  elif [ -e "${target_path}" ] || [ -L "${target_path}" ]; then
    backup_path "${target_path}"
  fi
  ln -s "${source_path}" "${target_path}"
}

# Codex refuses to spawn roles loaded from symlinked TOMLs. Keep an independent
# copy, and use the first-line generator marker to recognize earlier copies.
install_codex_role() {
  local source_path="$1"
  local target_path="$2"
  local role_name="$(basename "${source_path}" .toml)"
  local expected_header="# Generated from .aw_registry/workspace/agents/${role_name}.md by scripts/sync-instructions.mjs; do not edit."
  local header=""
  local managed=0
  local staged_path

  if [ -L "${target_path}" ]; then
    if [ "$(readlink "${target_path}")" = "${source_path}" ]; then
      managed=1
    fi
  elif [ -f "${target_path}" ]; then
    if { IFS= read -r header || [ -n "${header}" ]; } < "${target_path}" &&
        [ "${header%$'\r'}" = "${expected_header}" ]; then
      managed=1
      if [ ! "${source_path}" -ef "${target_path}" ] && cmp -s "${source_path}" "${target_path}"; then
        return
      fi
    fi
  fi

  mkdir -p "$(dirname "${target_path}")"
  staged_path="$(mktemp "${target_path}.aw-install-XXXXXX")"
  if ! cp "${source_path}" "${staged_path}"; then
    rm -f "${staged_path}"
    return 1
  fi
  if [ "${managed}" -eq 0 ] && { [ -e "${target_path}" ] || [ -L "${target_path}" ]; }; then
    if ! backup_path "${target_path}" "${staged_path##*.aw-install-}"; then
      rm -f "${staged_path}"
      return 1
    fi
  fi
  if ! mv -f "${staged_path}" "${target_path}"; then
    rm -f "${staged_path}"
    return 1
  fi
}

require_command node

cd "${REPO_ROOT}"
# AW memory runs on the Mnema submodule (packages/mnema). A plain `git pull`
# leaves it empty or stale, so every install (and so every update) fetches the
# pinned commit. Offline, memory reports the fix itself; the rest installs.
if [ -f .gitmodules ] && command -v git >/dev/null 2>&1 && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  git submodule update --init packages/mnema \
    || echo "Warning: could not fetch packages/mnema; AW memory stays off until: git -C \"${REPO_ROOT}\" submodule update --init packages/mnema" >&2
fi
node scripts/sync-rules.mjs
node scripts/sync-instructions.mjs
node scripts/sync-skills.mjs

AGENTS_SKILLS_SOURCE="${REPO_ROOT}/.agents/skills"
AGENTS_REFERENCES_SOURCE="${REPO_ROOT}/.agents/references"
# User-level instructions are the small global files, not this repo's own
# full instructions; domain rules load by file path through ~/.claude/rules.
CODEX_INSTRUCTIONS_SOURCE="${REPO_ROOT}/.agents/global/AGENTS.md"
CLAUDE_INSTRUCTIONS_SOURCE="${REPO_ROOT}/.agents/global/CLAUDE.md"
GEMINI_INSTRUCTIONS_SOURCE="${REPO_ROOT}/.agents/global/GEMINI.md"
CLAUDE_RULES_SOURCE="${REPO_ROOT}/.agents/rules"
ANTIGRAVITY_RULES_SOURCE="${REPO_ROOT}/.agents/antigravity-rules"
AGENTS_SKILLS_TARGET="${AW_HOME}/.agents/skills"
AGENTS_REFERENCES_TARGET="${AW_HOME}/.agents/references"
CURSOR_SKILLS_TARGET="${AW_HOME}/.cursor/skills"
CURSOR_REFERENCES_TARGET="${AW_HOME}/.cursor/references"
CLAUDE_SKILLS_TARGET="${AW_HOME}/.claude/skills"
CLAUDE_REFERENCES_TARGET="${AW_HOME}/.claude/references"
CODEX_INSTRUCTIONS_TARGET="${AW_CODEX_HOME}/AGENTS.md"
CLAUDE_INSTRUCTIONS_TARGET="${AW_HOME}/.claude/CLAUDE.md"
CLAUDE_RULES_TARGET="${AW_HOME}/.claude/rules"
GEMINI_INSTRUCTIONS_TARGET="${AW_GEMINI_CONFIG_DIR}/AGENTS.md"
GEMINI_REFERENCES_TARGET="${AW_GEMINI_CONFIG_DIR}/references"
GEMINI_RULES_TARGET="${AW_GEMINI_CONFIG_DIR}/rules"
CLAUDE_AGENT_DEFS_SOURCE="${REPO_ROOT}/.agents/claude-agents"
AGENT_DEFS_SOURCE="${REPO_ROOT}/.agents/agents"
CLAUDE_AGENTS_TARGET="${AW_HOME}/.claude/agents"
GEMINI_AGENTS_TARGET="${AW_GEMINI_CONFIG_DIR}/agents"
CODEX_AGENTS_SOURCE="${REPO_ROOT}/.agents/codex-agents"
CODEX_AGENTS_TARGET="${AW_CODEX_HOME}/agents"

link_path "${AGENTS_SKILLS_SOURCE}" "${AGENTS_SKILLS_TARGET}"
link_path "${AGENTS_REFERENCES_SOURCE}" "${AGENTS_REFERENCES_TARGET}"
link_path "${AGENTS_SKILLS_SOURCE}" "${CURSOR_SKILLS_TARGET}"
link_path "${AGENTS_REFERENCES_SOURCE}" "${CURSOR_REFERENCES_TARGET}"
link_path "${AGENTS_SKILLS_SOURCE}" "${CLAUDE_SKILLS_TARGET}"
link_path "${AGENTS_REFERENCES_SOURCE}" "${CLAUDE_REFERENCES_TARGET}"
link_path "${CODEX_INSTRUCTIONS_SOURCE}" "${CODEX_INSTRUCTIONS_TARGET}"
link_path "${CLAUDE_INSTRUCTIONS_SOURCE}" "${CLAUDE_INSTRUCTIONS_TARGET}"
link_path "${CLAUDE_RULES_SOURCE}" "${CLAUDE_RULES_TARGET}"
link_path "${GEMINI_INSTRUCTIONS_SOURCE}" "${GEMINI_INSTRUCTIONS_TARGET}"
link_path "${AGENTS_REFERENCES_SOURCE}" "${GEMINI_REFERENCES_TARGET}"

# Antigravity rules link file by file so the user's own ~/.gemini/config/rules stay.
for rule_source in "${ANTIGRAVITY_RULES_SOURCE}"/*.md; do
  [ -e "${rule_source}" ] || continue
  link_path "${rule_source}" "${GEMINI_RULES_TARGET}/$(basename "${rule_source}")"
done

# Subagents link file by file: ~/.claude/agents and ~/.gemini/config/agents may hold the user's own agents.
for agent_source in "${CLAUDE_AGENT_DEFS_SOURCE}"/*.md; do
  [ -e "${agent_source}" ] || continue
  agent_name="$(basename "${agent_source}")"
  link_path "${agent_source}" "${CLAUDE_AGENTS_TARGET}/${agent_name}" "${AGENT_DEFS_SOURCE}/${agent_name}"
done
for agent_source in "${AGENT_DEFS_SOURCE}"/*.md; do
  [ -e "${agent_source}" ] || continue
  link_path "${agent_source}" "${GEMINI_AGENTS_TARGET}/$(basename "${agent_source}")"
done

# Install each Codex role without replacing the user's agents directory.
for role_source in "${CODEX_AGENTS_SOURCE}"/*.toml; do
  [ -f "${role_source}" ] || continue
  install_codex_role "${role_source}" "${CODEX_AGENTS_TARGET}/$(basename "${role_source}")"
done

# Tier the skill listing: core skills stay in full, the rest list name-only, and
# long Anthropic bundled skills list name-only unless the user set a value.
node scripts/aw-skills.mjs apply --user --settings "${AW_HOME}/.claude/settings.json"
node scripts/aw-skills.mjs apply --user --target antigravity --settings "${AW_GEMINI_CONFIG_DIR}/skills.json"

# Gated, user-level Claude Code hooks: every project gets them, and they only
# start node where .aw/memory exists.
node scripts/aw-memory.mjs hooks install --user --settings "${AW_HOME}/.claude/settings.json"

# Codex requires review of newly registered command hooks.
node scripts/aw-memory.mjs hooks install --user --targets codex --settings "${AW_CODEX_HOME}/hooks.json"

# Antigravity user-level memory hooks across App, CLI, and IDE.
node scripts/aw-memory.mjs hooks install --user --targets antigravity --settings "${AW_GEMINI_CONFIG_DIR}/hooks.json"
# Per-model auto-compact windows, only for models with none set (never
# overwrites the user's value). The same script runs in the Windows installer.
node - "${AW_HOME}/.claude/settings.json" <<'MODEL_SETTINGS_JS'
// Adds or migrates modelSettings.<model>.autoCompactWindow and tracks AW-owned
// values in aw-added-settings.json. User-customized or deleted entries are never
// overwritten, and a re-run with no changes writes nothing (byte-stable).
const fs = require('node:fs');
const path = require('node:path');
const file = process.argv[process.argv.length - 1];
const addedFile = path.join(path.dirname(file), 'aw-added-settings.json');
const windows = { 'claude-opus-5-5': 300000, 'claude-sonnet-5-5': 300000, 'claude-fable-5-2': 300000, 'claude-haiku-5-5': 200000 };
const previousDefaults = { 'claude-opus-5-5': 400000, 'claude-sonnet-5-5': 400000, 'claude-fable-5-2': 400000 };
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const writeAtomic = (targetPath, doc, existed) => {
  // Write through a symlink (dotfiles repos link settings.json) to its target,
  // keeping the file's mode; the rename makes the write atomic.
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
let text = null;
try {
  text = fs.readFileSync(file, 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
let settings = {};
if (text !== null) {
  try {
    settings = JSON.parse(text);
  } catch (error) {
    console.log(`Skipped modelSettings autoCompactWindow: ${file} is not valid JSON (${error.message}); fix it and run the installer again.`);
    process.exit(0);
  }
}
if (!isObject(settings) || (settings.modelSettings !== undefined && !isObject(settings.modelSettings))) {
  console.log(`Skipped modelSettings autoCompactWindow: ${file} has an unexpected shape; left as it is.`);
  process.exit(0);
}
let addedText = null;
try {
  addedText = fs.readFileSync(addedFile, 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
let addedDoc = {};
let corrupt = false;
let addedExists = addedText !== null;
if (addedText !== null) {
  try {
    const parsedAdded = JSON.parse(addedText);
    if (!isObject(parsedAdded) || (parsedAdded.modelSettings !== undefined && !isObject(parsedAdded.modelSettings))) {
      throw new Error('unexpected shape');
    }
    addedDoc = parsedAdded;
  } catch (error) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const aside = `${addedFile}.corrupt-${stamp}`;
    fs.renameSync(addedFile, aside);
    console.error(`modelSettings: warning: ${addedFile} is corrupt (${error.message}); moved it to ${aside}`);
    addedDoc = {};
    corrupt = true;
    addedExists = false;
  }
}
const models = settings.modelSettings ?? {};
const addedModels = { ...(addedDoc.modelSettings ?? {}) };
const updated = [];
let settingsChanged = false;
let addedChanged = false;
for (const [model, window] of Object.entries(windows)) {
  const entry = models[model];
  if (entry !== undefined && !isObject(entry)) continue;
  const cur = entry ? entry.autoCompactWindow : undefined;
  if (Object.prototype.hasOwnProperty.call(addedModels, model)) {
    if (cur !== undefined && cur === addedModels[model] && cur !== window) {
      entry.autoCompactWindow = window;
      addedModels[model] = window;
      updated.push(model);
      settingsChanged = true;
      addedChanged = true;
    }
  } else if (cur === undefined) {
    if (!entry) models[model] = {};
    models[model].autoCompactWindow = window;
    addedModels[model] = window;
    updated.push(model);
    settingsChanged = true;
    addedChanged = true;
  } else if (!corrupt && previousDefaults[model] !== undefined && cur === previousDefaults[model]) {
    entry.autoCompactWindow = window;
    addedModels[model] = window;
    updated.push(model);
    settingsChanged = true;
    addedChanged = true;
  }
}
if (!settingsChanged && !addedChanged) {
  console.log('modelSettings autoCompactWindow: unchanged');
  process.exit(0);
}
if (settingsChanged) {
  settings.modelSettings = models;
  writeAtomic(file, settings, text !== null);
}
if (addedChanged) {
  addedDoc.modelSettings = addedModels;
  writeAtomic(addedFile, addedDoc, addedExists);
}
console.log(`modelSettings autoCompactWindow updated for ${updated.join(', ')}`);
MODEL_SETTINGS_JS

# Skill nudge: a PostToolBatch / PostInvocation hook that points big tasks at the orchestration skill.
node scripts/aw-skills.mjs hooks install --user --settings "${AW_HOME}/.claude/settings.json"
node scripts/aw-skills.mjs hooks install --user --target antigravity --settings "${AW_GEMINI_CONFIG_DIR}/hooks.json"

# Hook health doctor: daily cached SessionStart check that surfaces broken hooks once per 24h.
node scripts/aw-skills.mjs hooks install --user --health --target claude --settings "${AW_HOME}/.claude/settings.json"
node scripts/aw-skills.mjs hooks install --user --health --target codex --settings "${AW_CODEX_HOME}/hooks.json"
node scripts/aw-skills.mjs hooks install --user --health --target antigravity --settings "${AW_GEMINI_CONFIG_DIR}/hooks.json"

# RTK output filter: optional PreToolUse hook when rtk is on PATH (preserves existing user rtk hooks).
node scripts/aw-skills.mjs hooks install --user --rtk --target claude --settings "${AW_HOME}/.claude/settings.json"
node scripts/aw-skills.mjs hooks install --user --rtk --target codex --settings "${AW_CODEX_HOME}/hooks.json"
node scripts/aw-skills.mjs hooks install --user --rtk --target antigravity --settings "${AW_GEMINI_CONFIG_DIR}/hooks.json"

# Model split: Sonnet runs the main session (CLI default when no model is set), and in Sonnet
# sessions a hook asks Opus first on review and decision prompts. Opus sessions are left alone.
node scripts/aw-model-split.mjs install --user --settings "${AW_HOME}/.claude/settings.json"

# Command shims so `aw-memory`, `aw-skills`, and `token-bench` run without editing shell rc files.
BIN_DIR="${AW_HOME}/.agents/bin"
mkdir -p "${BIN_DIR}"
for tool in aw-memory aw-skills token-bench; do
  printf '#!/bin/sh\n# aw command shim (agentic-workspace)\nexec node "%s/scripts/%s.mjs" "$@"\n' "${REPO_ROOT}" "${tool}" > "${BIN_DIR}/${tool}"
  chmod +x "${BIN_DIR}/${tool}"
done
case ":${PATH}:" in
  *":${BIN_DIR}:"*) ;;
  *) echo "Add to your shell profile to use aw-memory, aw-skills, and token-bench: export PATH=\"${BIN_DIR}:\$PATH\"" ;;
esac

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
  ${CLAUDE_RULES_TARGET} -> ${CLAUDE_RULES_SOURCE}
  ${CLAUDE_AGENTS_TARGET}/<name>.md -> ${CLAUDE_AGENT_DEFS_SOURCE}/<name>.md (scout, runner, implementer, advisor)
  ${GEMINI_INSTRUCTIONS_TARGET} -> ${GEMINI_INSTRUCTIONS_SOURCE}
  ${GEMINI_REFERENCES_TARGET} -> ${AGENTS_REFERENCES_SOURCE}
  ${GEMINI_RULES_TARGET}/aw-<domain>.md -> ${ANTIGRAVITY_RULES_SOURCE}/aw-<domain>.md
  ${GEMINI_AGENTS_TARGET}/<name>.md -> ${AGENT_DEFS_SOURCE}/<name>.md (scout, runner, implementer, advisor)
Installed Codex role copies in ${CODEX_AGENTS_TARGET}/
EOF

if [ "${BACKUP_COUNT}" -gt 0 ]; then
  cat <<EOF
Moved ${BACKUP_COUNT} existing path(s) aside instead of deleting them (see "Backed up" lines above).
  To restore one, remove the installed path, then move the backup back:
    rm <path> && mv <path>.aw-backup-<timestamp> <path>
EOF
fi

# Printed only: MCP registration writes per-harness config, so it stays opt-in.
cat <<EOF
Optional project memory MCP server (not registered automatically):
  node ${REPO_ROOT}/scripts/aw-memory-mcp.mjs
  See website/docs/project-memory/project-memory-mcp.md for Claude Code and Codex setup.
EOF
