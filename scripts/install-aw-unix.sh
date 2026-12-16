#!/usr/bin/env bash
set -euo pipefail

CLAUDE_AUTO_MEMORY_FLAG=""
MCP_CLIENTS=""
MCP_CLIENTS_PATTERN='^[a-z][a-z-]*(,[a-z][a-z-]*)*$'
usage() {
  cat <<EOF
Usage: $(basename "$0") [--claude-auto-memory off|keep] [--mcp-clients <csv>] [-h|--help]

Options:
  --claude-auto-memory off|keep  Disable Claude Code auto-memory and import notes (off),
                                 or keep it enabled without prompting (keep).
  --mcp-clients <csv>            Register the project memory MCP server in these clients
                                 (opt-in; default: none). Example: claude-desktop,cursor
                                 Clients: claude-code, claude-desktop, codex, antigravity,
                                 vscode, cursor, opencode, copilot-cli.
  -h, --help                     Show this help message.
EOF
}

validate_mcp_clients() {
  if ! printf '%s' "$1" | grep -Eq "${MCP_CLIENTS_PATTERN}"; then
    echo "Invalid value for --mcp-clients: $1 (expected a comma list such as claude-desktop,cursor)" >&2
    usage >&2
    exit 1
  fi
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --claude-auto-memory)
      if [ "$#" -lt 2 ]; then
        echo "Missing value for --claude-auto-memory (expected: off or keep)" >&2
        exit 1
      fi
      case "$2" in
        off|keep) CLAUDE_AUTO_MEMORY_FLAG="$2" ;;
        *)
          echo "Invalid value for --claude-auto-memory: $2 (expected: off or keep)" >&2
          exit 1
          ;;
      esac
      shift 2
      ;;
    --claude-auto-memory=*)
      val="${1#--claude-auto-memory=}"
      case "${val}" in
        off|keep) CLAUDE_AUTO_MEMORY_FLAG="${val}" ;;
        *)
          echo "Invalid value for --claude-auto-memory: ${val} (expected: off or keep)" >&2
          exit 1
          ;;
      esac
      shift
      ;;
    --mcp-clients)
      if [ "$#" -lt 2 ]; then
        echo "Missing value for --mcp-clients (expected a comma list such as claude-desktop,cursor)" >&2
        usage >&2
        exit 1
      fi
      validate_mcp_clients "$2"
      MCP_CLIENTS="$2"
      shift 2
      ;;
    --mcp-clients=*)
      validate_mcp_clients "${1#--mcp-clients=}"
      MCP_CLIENTS="${1#--mcp-clients=}"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
export AW_HOME="${AW_HOME:-${HOME}}"
CLAUDE_DIR_EXISTED=0
if [ -d "${AW_HOME}/.claude" ]; then
  CLAUDE_DIR_EXISTED=1
fi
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

prune_backups() {
  node - "$@" <<'PRUNE_BACKUPS_JS'
// Prunes .aw-backup-* entries per target prefix, keeping at most the 3 newest.
// Supports --target <path> (single prefix) or --dirs <dir1> [<dir2> ...].
const fs = require('node:fs');
const path = require('node:path');

const MAX_BACKUPS = 3;
const MARKER = '.aw-backup-';
const ISO_BASIC = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z(?:-(.+))?$/;
const ISO_EXTENDED = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z(?:-(.+))?$/;

const parseTimestamp = (year, month, day, hour, minute, second, ms) => {
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  const ts = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  return Number.isFinite(ts) ? ts : null;
};

const parseCollisionSeq = (remainder) => {
  if (!remainder) return 0;
  const match = /^(?:.*-)?(\d+)$/.exec(remainder);
  return match ? Number(match[1]) : 0;
};

const parseBackupEntry = (fullPath, name, suffix) => {
  let stat;
  try {
    stat = fs.lstatSync(fullPath);
  } catch (error) {
    if (error && error.code === 'ENOENT') return null;
    throw error;
  }
  const mtimeMs = stat.mtimeMs;

  let ts = null;
  let seq = 0;
  const basic = ISO_BASIC.exec(suffix);
  if (basic) {
    ts = parseTimestamp(
      Number(basic[1]), Number(basic[2]), Number(basic[3]),
      Number(basic[4]), Number(basic[5]), Number(basic[6]), 0,
    );
    if (ts !== null) seq = parseCollisionSeq(basic[7]);
  } else {
    const ext = ISO_EXTENDED.exec(suffix);
    if (ext) {
      ts = parseTimestamp(
        Number(ext[1]), Number(ext[2]), Number(ext[3]),
        Number(ext[4]), Number(ext[5]), Number(ext[6]), Number(ext[7]),
      );
      if (ts !== null) seq = parseCollisionSeq(ext[8]);
    }
  }

  return {
    fullPath,
    name,
    ts: ts !== null ? ts : mtimeMs,
    seq,
    mtimeMs,
  };
};

const compareNewestFirst = (a, b) => {
  if (b.ts !== a.ts) return b.ts - a.ts;
  if (b.seq !== a.seq) return b.seq - a.seq;
  if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
  if (b.name !== a.name) return b.name > a.name ? 1 : -1;
  return 0;
};

const removeBackup = (entry) => {
  fs.rmSync(entry.fullPath, { recursive: true, force: true });
};

const pruneGroups = (groups) => {
  let pruned = 0;
  for (const entries of groups.values()) {
    if (entries.length <= MAX_BACKUPS) continue;
    entries.sort(compareNewestFirst);
    for (const stale of entries.slice(MAX_BACKUPS)) {
      removeBackup(stale);
      pruned += 1;
    }
  }
  return pruned;
};

const readDirSafe = (dir) => {
  try {
    return fs.readdirSync(dir);
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return null;
    throw error;
  }
};

const args = process.argv.slice(2);
let totalPruned = 0;

if (args[0] === '--target') {
  const targetPath = args[1];
  if (targetPath) {
    const dir = path.dirname(targetPath);
    const prefix = path.basename(targetPath);
    const names = prefix ? readDirSafe(dir) : null;
    if (names) {
      const expectedStart = `${prefix}${MARKER}`;
      const groups = new Map();
      const bucket = [];
      for (const name of names) {
        if (!name.startsWith(expectedStart) || name.length === expectedStart.length) continue;
        const suffix = name.slice(expectedStart.length);
        const parsed = parseBackupEntry(path.join(dir, name), name, suffix);
        if (parsed) bucket.push(parsed);
      }
      if (bucket.length > MAX_BACKUPS) {
        groups.set(prefix, bucket);
        totalPruned += pruneGroups(groups);
      }
    }
  }
} else if (args[0] === '--dirs') {
  const seenDirs = new Set();
  for (const rawDir of args.slice(1)) {
    if (!rawDir) continue;
    let resolved;
    try {
      resolved = fs.realpathSync(rawDir);
    } catch (error) {
      if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) continue;
      throw error;
    }
    if (seenDirs.has(resolved)) continue;
    seenDirs.add(resolved);

    const names = readDirSafe(resolved);
    if (!names) continue;
    const groups = new Map();
    for (const name of names) {
      const idx = name.lastIndexOf(MARKER);
      if (idx <= 0 || idx + MARKER.length >= name.length) continue;
      const prefix = name.slice(0, idx);
      const suffix = name.slice(idx + MARKER.length);
      const parsed = parseBackupEntry(path.join(resolved, name), name, suffix);
      if (!parsed) continue;
      let bucket = groups.get(prefix);
      if (!bucket) {
        bucket = [];
        groups.set(prefix, bucket);
      }
      bucket.push(parsed);
    }
    totalPruned += pruneGroups(groups);
  }
}

if (totalPruned > 0) {
  console.log(`Pruned ${totalPruned} old backup(s) (keeping at most ${MAX_BACKUPS} per target)`);
}
PRUNE_BACKUPS_JS
}

prune_target_backups() {
  prune_backups --target "$1"
}

prune_managed_backups() {
  prune_backups --dirs \
    "${AW_HOME}/.agents" \
    "${AW_HOME}/.cursor" \
    "${AW_HOME}/.copilot" \
    "${COPILOT_AGENTS_TARGET}" \
    "${COPILOT_INSTRUCTION_RULES_TARGET}" \
    "${CURSOR_AGENTS_TARGET}" \
    "${AW_HOME}/.claude" \
    "${CLAUDE_AGENTS_TARGET}" \
    "${AW_CODEX_HOME}" \
    "${CODEX_AGENTS_TARGET}" \
    "${AW_GEMINI_CONFIG_DIR}" \
    "${GEMINI_RULES_TARGET}" \
    "${GEMINI_AGENTS_TARGET}" \
    "${AW_OPENCODE_CONFIG_DIR}" \
    "${OPENCODE_AGENTS_TARGET}" \
    "${OPENCODE_PLUGINS_TARGET}"
}

# Moves an existing path aside instead of deleting it. A caller can supply a
# staging nonce to give concurrent runs distinct backup names.
backup_path() {
  local target_path="$1"
  local backup_stamp="${BACKUP_STAMP}${2:+-$2}"
  local prefix="${target_path}.aw-backup-${backup_stamp}"
  local max_suffix=-1
  local entry rest suffix

  if [ -e "${prefix}" ] || [ -L "${prefix}" ]; then
    max_suffix=0
  fi
  for entry in "${prefix}"-*; do
    [ -e "${entry}" ] || [ -L "${entry}" ] || continue
    rest="${entry#"${prefix}-"}"
    case "${rest}" in
      ""|*[!0-9]*) continue ;;
      *)
        rest=$((10#${rest}))
        if [ "${rest}" -gt "${max_suffix}" ]; then
          max_suffix="${rest}"
        fi
        ;;
    esac
  done

  local backup_target="${prefix}"
  if [ "${max_suffix}" -ge 0 ]; then
    suffix=$((max_suffix + 1))
    backup_target="${prefix}-${suffix}"
  else
    suffix=1
  fi

  while [ -e "${backup_target}" ] || [ -L "${backup_target}" ]; do
    backup_target="${prefix}-${suffix}"
    suffix=$((suffix + 1))
  done

  mv "${target_path}" "${backup_target}" || return
  BACKUP_COUNT=$((BACKUP_COUNT + 1))
  echo "Backed up ${target_path} -> ${backup_target}"
  prune_target_backups "${target_path}"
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
COPILOT_INSTRUCTIONS_TARGET="${AW_HOME}/.copilot/copilot-instructions.md"
COPILOT_SKILLS_TARGET="${AW_HOME}/.copilot/skills"
CLAUDE_SKILLS_TARGET="${AW_HOME}/.claude/skills"
CLAUDE_REFERENCES_TARGET="${AW_HOME}/.claude/references"
CODEX_INSTRUCTIONS_TARGET="${AW_CODEX_HOME}/AGENTS.md"
CLAUDE_INSTRUCTIONS_TARGET="${AW_HOME}/.claude/CLAUDE.md"
CLAUDE_RULES_TARGET="${AW_HOME}/.claude/rules"
GEMINI_INSTRUCTIONS_TARGET="${AW_GEMINI_CONFIG_DIR}/AGENTS.md"
GEMINI_REFERENCES_TARGET="${AW_GEMINI_CONFIG_DIR}/references"
GEMINI_RULES_TARGET="${AW_GEMINI_CONFIG_DIR}/rules"
OPENCODE_INSTRUCTIONS_TARGET="${AW_OPENCODE_CONFIG_DIR}/AGENTS.md"
OPENCODE_REFERENCES_TARGET="${AW_OPENCODE_CONFIG_DIR}/references"
OPENCODE_SKILLS_TARGET="${AW_OPENCODE_CONFIG_DIR}/skills"
CLAUDE_AGENT_DEFS_SOURCE="${REPO_ROOT}/.agents/claude-agents"
AGENT_DEFS_SOURCE="${REPO_ROOT}/.agents/agents"
CLAUDE_AGENTS_TARGET="${AW_HOME}/.claude/agents"
COPILOT_AGENTS_TARGET="${AW_HOME}/.copilot/agents"
COPILOT_AGENT_DEFS_SOURCE="${REPO_ROOT}/.agents/copilot-agents"
CURSOR_AGENT_DEFS_SOURCE="${REPO_ROOT}/.agents/cursor-agents"
CURSOR_AGENTS_TARGET="${AW_HOME}/.cursor/agents"
OPENCODE_AGENT_DEFS_SOURCE="${REPO_ROOT}/.agents/opencode-agents"
COPILOT_INSTRUCTION_RULES_SOURCE="${REPO_ROOT}/.agents/copilot-instructions"
COPILOT_INSTRUCTION_RULES_TARGET="${AW_HOME}/.copilot/instructions"
GEMINI_AGENTS_TARGET="${AW_GEMINI_CONFIG_DIR}/agents"
OPENCODE_AGENTS_TARGET="${AW_OPENCODE_CONFIG_DIR}/agents"
OPENCODE_PLUGINS_TARGET="${AW_OPENCODE_CONFIG_DIR}/plugins"
CODEX_AGENTS_SOURCE="${REPO_ROOT}/.agents/codex-agents"
CODEX_AGENTS_TARGET="${AW_CODEX_HOME}/agents"

link_path "${AGENTS_SKILLS_SOURCE}" "${AGENTS_SKILLS_TARGET}"
link_path "${AGENTS_REFERENCES_SOURCE}" "${AGENTS_REFERENCES_TARGET}"
link_path "${AGENTS_SKILLS_SOURCE}" "${CURSOR_SKILLS_TARGET}"
link_path "${AGENTS_REFERENCES_SOURCE}" "${CURSOR_REFERENCES_TARGET}"
link_path "${CODEX_INSTRUCTIONS_SOURCE}" "${COPILOT_INSTRUCTIONS_TARGET}"
link_path "${AGENTS_SKILLS_SOURCE}" "${COPILOT_SKILLS_TARGET}"
link_path "${AGENTS_SKILLS_SOURCE}" "${CLAUDE_SKILLS_TARGET}"
link_path "${AGENTS_REFERENCES_SOURCE}" "${CLAUDE_REFERENCES_TARGET}"
link_path "${CODEX_INSTRUCTIONS_SOURCE}" "${CODEX_INSTRUCTIONS_TARGET}"
link_path "${CLAUDE_INSTRUCTIONS_SOURCE}" "${CLAUDE_INSTRUCTIONS_TARGET}"
link_path "${CLAUDE_RULES_SOURCE}" "${CLAUDE_RULES_TARGET}"
link_path "${GEMINI_INSTRUCTIONS_SOURCE}" "${GEMINI_INSTRUCTIONS_TARGET}"
link_path "${AGENTS_REFERENCES_SOURCE}" "${GEMINI_REFERENCES_TARGET}"
link_path "${CODEX_INSTRUCTIONS_SOURCE}" "${OPENCODE_INSTRUCTIONS_TARGET}"
link_path "${AGENTS_REFERENCES_SOURCE}" "${OPENCODE_REFERENCES_TARGET}"
link_path "${AGENTS_SKILLS_SOURCE}" "${OPENCODE_SKILLS_TARGET}"

# Antigravity rules link file by file so the user's own ~/.gemini/config/rules stay.
for rule_source in "${ANTIGRAVITY_RULES_SOURCE}"/*.md; do
  [ -e "${rule_source}" ] || continue
  link_path "${rule_source}" "${GEMINI_RULES_TARGET}/$(basename "${rule_source}")"
done

# Subagents link file by file: ~/.claude/agents, ~/.copilot/agents, ~/.gemini/config/agents, and ~/.config/opencode/agents may hold the user's own agents.
for agent_source in "${CLAUDE_AGENT_DEFS_SOURCE}"/*.md; do
  [ -e "${agent_source}" ] || continue
  agent_name="$(basename "${agent_source}")"
  link_path "${agent_source}" "${CLAUDE_AGENTS_TARGET}/${agent_name}" "${AGENT_DEFS_SOURCE}/${agent_name}"
  # Copilot now reads its own .agent.md files; drop only the old link into this clone.
  old_copilot_link="${COPILOT_AGENTS_TARGET}/${agent_name}"
  if [ -L "${old_copilot_link}" ]; then
    old_copilot_dest="$(readlink "${old_copilot_link}")"
    if [ "${old_copilot_dest}" = "${agent_source}" ] || [ "${old_copilot_dest}" = "${AGENT_DEFS_SOURCE}/${agent_name}" ]; then
      rm -f "${old_copilot_link}"
    fi
  fi
done
for agent_source in "${COPILOT_AGENT_DEFS_SOURCE}"/*.agent.md; do
  [ -e "${agent_source}" ] || continue
  link_path "${agent_source}" "${COPILOT_AGENTS_TARGET}/$(basename "${agent_source}")"
done
for agent_source in "${CURSOR_AGENT_DEFS_SOURCE}"/*.md; do
  [ -e "${agent_source}" ] || continue
  link_path "${agent_source}" "${CURSOR_AGENTS_TARGET}/$(basename "${agent_source}")"
done
for agent_source in "${OPENCODE_AGENT_DEFS_SOURCE}"/*.md; do
  [ -e "${agent_source}" ] || continue
  agent_name="$(basename "${agent_source}")"
  link_path "${agent_source}" "${OPENCODE_AGENTS_TARGET}/${agent_name}" "${AGENT_DEFS_SOURCE}/${agent_name}"
done
for rule_source in "${COPILOT_INSTRUCTION_RULES_SOURCE}"/*.instructions.md; do
  [ -e "${rule_source}" ] || continue
  link_path "${rule_source}" "${COPILOT_INSTRUCTION_RULES_TARGET}/$(basename "${rule_source}")"
done
for agent_source in "${AGENT_DEFS_SOURCE}"/*.md; do
  [ -e "${agent_source}" ] || continue
  agent_name="$(basename "${agent_source}")"
  link_path "${agent_source}" "${GEMINI_AGENTS_TARGET}/${agent_name}"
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

# Cursor user-level memory hooks.
node scripts/aw-memory.mjs hooks install --user --targets cursor --settings "${AW_HOME}/.cursor/hooks.json"

# Copilot user-level memory hooks.
node scripts/aw-memory.mjs hooks install --user --targets copilot --settings "${AW_HOME}/.copilot/hooks/aw-hooks.json"

# OpenCode user-level memory plugin.
AW_OPENCODE_CONFIG_DIR="${AW_OPENCODE_CONFIG_DIR}" node scripts/aw-memory.mjs hooks install --user --targets opencode

# Single global nightly upkeep schedule (migrating any legacy per-repo schedules).
# Skipped on CI runners where no user scheduler exists; fail-open so a scheduler
# issue never aborts installing links, hooks, or shims.
if [ -z "${CI:-}" ]; then
  if schedule_json="$(AW_HOME="${AW_HOME}" MNEMA_HOME="${AW_HOME}" node "${REPO_ROOT}/scripts/aw-memory.mjs" schedule install --global --json)"; then
    if schedule_msg="$(node -e '
      const raw = process.argv[1];
      let data;
      try { data = JSON.parse(raw); } catch { console.error("invalid JSON from schedule install"); process.exit(1); }
      if (!data || data.ok === false || data.error) { console.error(data?.error || "schedule install failed"); process.exit(1); }
      if (data.skipped) { console.log("Global upkeep schedule: skipped (" + data.skipped + ")"); }
      else if (data.scheduler && data.load) { console.log("Global upkeep schedule: " + data.scheduler + " (" + data.load + ")"); }
      else { console.log("Global upkeep schedule: ready"); }
    ' "${schedule_json}")"; then
      echo "${schedule_msg}"
    else
      echo "Warning: global upkeep schedule install reported an error; run 'aw-memory schedule install --global' to retry." >&2
    fi
  else
    echo "Warning: failed to install global upkeep schedule; run 'aw-memory schedule install --global' to retry." >&2
  fi
fi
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
# The same call adds the native-swarm block (PreToolUse; the OpenCode target is its plugin) for every app.
node scripts/aw-skills.mjs hooks install --user --settings "${AW_HOME}/.claude/settings.json"
node scripts/aw-skills.mjs hooks install --user --target antigravity --settings "${AW_GEMINI_CONFIG_DIR}/hooks.json"
node scripts/aw-skills.mjs hooks install --user --target codex --settings "${AW_CODEX_HOME}/hooks.json"
node scripts/aw-skills.mjs hooks install --user --target cursor --settings "${AW_HOME}/.cursor/hooks.json"
node scripts/aw-skills.mjs hooks install --user --target copilot --settings "${AW_HOME}/.copilot/hooks/aw-hooks.json"
AW_OPENCODE_CONFIG_DIR="${AW_OPENCODE_CONFIG_DIR}" node scripts/aw-skills.mjs hooks install --user --target opencode

# Hook health doctor: daily cached SessionStart check that surfaces broken hooks once per 24h.
node scripts/aw-skills.mjs hooks install --user --health --target claude --settings "${AW_HOME}/.claude/settings.json"
node scripts/aw-skills.mjs hooks install --user --health --target codex --settings "${AW_CODEX_HOME}/hooks.json"
node scripts/aw-skills.mjs hooks install --user --health --target antigravity --settings "${AW_GEMINI_CONFIG_DIR}/hooks.json"
node scripts/aw-skills.mjs hooks install --user --health --target cursor --settings "${AW_HOME}/.cursor/hooks.json"
node scripts/aw-skills.mjs hooks install --user --health --target copilot --settings "${AW_HOME}/.copilot/hooks/aw-hooks.json"

# RTK output filter: optional PreToolUse hook when rtk is on PATH (preserves existing user rtk hooks).
node scripts/aw-skills.mjs hooks install --user --rtk --target claude --settings "${AW_HOME}/.claude/settings.json"
node scripts/aw-skills.mjs hooks install --user --rtk --target codex --settings "${AW_CODEX_HOME}/hooks.json"
node scripts/aw-skills.mjs hooks install --user --rtk --target antigravity --settings "${AW_GEMINI_CONFIG_DIR}/hooks.json"
node scripts/aw-skills.mjs hooks install --user --rtk --target cursor --settings "${AW_HOME}/.cursor/hooks.json"
node scripts/aw-skills.mjs hooks install --user --rtk --target copilot --settings "${AW_HOME}/.copilot/hooks/aw-hooks.json"
AW_OPENCODE_CONFIG_DIR="${AW_OPENCODE_CONFIG_DIR}" node scripts/aw-skills.mjs hooks install --user --rtk --target opencode

# VS Code Copilot: enable workspace/user AGENTS.md discovery without touching invalid JSONC or user false.
AW_HOME="${AW_HOME}" node scripts/lib/vscode-jsonc.mjs install

# Model split: Sonnet runs the main session (CLI default when no model is set), and in Sonnet
# sessions a hook asks Opus first on review and decision prompts. Opus sessions are left alone.
node scripts/aw-model-split.mjs install --user --settings "${AW_HOME}/.claude/settings.json"

# tor-vm guard: one fail-closed PreToolUse guard for all six apps. Replaces the legacy
# claude-vm-block.sh / codex-vm-block.sh entries (backed up under ~/.cache/aw-vm-guard-backups).
# Runs after the other hook installers so it merges into their files last.
node scripts/lib/vm-guard-install.mjs install --home "${AW_HOME}"

# Opt-in MCP registration (--mcp-clients). A failure warns and makes the final exit non-zero
# without skipping the rest of the install.
MCP_SETUP_FAILED=0
if [ -n "${MCP_CLIENTS}" ]; then
  if ! node "${REPO_ROOT}/scripts/aw-memory.mjs" setup --mcp-clients "${MCP_CLIENTS}"; then
    echo "Warning: MCP client registration failed for: ${MCP_CLIENTS}" >&2
    MCP_SETUP_FAILED=1
  fi
fi

# Claude Code auto-memory: when ~/.claude existed before install, ask interactively
# whether to disable it and import its notes into AW memory (or honor --claude-auto-memory).
if [ "${CLAUDE_DIR_EXISTED}" -eq 1 ]; then
  claude_settings_file="${AW_HOME}/.claude/settings.json"
  claude_auto_state="$(node - "${claude_settings_file}" <<'CLAUDE_AUTO_STATE_JS'
const fs = require('node:fs');
const file = process.argv[process.argv.length - 1];
let text = null;
try {
  text = fs.readFileSync(file, 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
if (text === null) {
  console.log('not_false');
  process.exit(0);
}
let doc;
try {
  doc = JSON.parse(text);
} catch (error) {
  console.log(`skip:Skipped claude auto-memory: ${file} is not valid JSON (${error.message}); left as it is.`);
  process.exit(0);
}
if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
  console.log(`skip:Skipped claude auto-memory: ${file} has an unexpected shape; left as it is.`);
  process.exit(0);
}
console.log(doc.autoMemoryEnabled === false ? 'already_false' : 'not_false');
CLAUDE_AUTO_STATE_JS
)"
  case "${claude_auto_state}" in
    skip:*)
      printf '%s\n' "${claude_auto_state#skip:}"
      ;;
    already_false)
      if [ "${CLAUDE_AUTO_MEMORY_FLAG}" = "off" ]; then
        if ! node scripts/aw-memory.mjs import claude-auto --claude-dir "${AW_HOME}/.claude"; then
          echo "Warning: claude-auto import failed; continuing install." >&2
        fi
      fi
      ;;
    not_false)
      claude_auto_decision=""
      if [ -n "${CLAUDE_AUTO_MEMORY_FLAG}" ]; then
        claude_auto_decision="${CLAUDE_AUTO_MEMORY_FLAG}"
      elif [ -t 0 ] && [ -t 1 ]; then
        printf "AW keeps project memory in .aw/memory so every app shares it. Claude Code's private auto-memory keeps a separate copy only Claude can see. Turn it off and import its notes into project memory? [Y/n] "
        answer=""
        if IFS= read -r answer; then
          answer="${answer%$'\r'}"
          case "${answer}" in
            ""|y|Y|yes|YES) claude_auto_decision="off" ;;
            *) claude_auto_decision="keep" ;;
          esac
        else
          claude_auto_decision="keep"
        fi
      else
        claude_auto_decision="keep"
        echo "Claude auto-memory: kept enabled (non-interactive run; pass --claude-auto-memory off to disable and import)."
      fi
      if [ "${claude_auto_decision}" = "off" ]; then
        if node scripts/aw-memory.mjs import claude-auto --claude-dir "${AW_HOME}/.claude"; then
          node - "${claude_settings_file}" <<'CLAUDE_AUTO_MEMORY_JS'
// Disables Claude Code autoMemoryEnabled and autoDreamEnabled when not already
// false, and tracks AW-owned changes in aw-added-settings.json so uninstall can
// restore prior values. Never overwrites user-set false, and re-runs with no
// changes write nothing (byte-stable).
const fs = require('node:fs');
const path = require('node:path');
const file = process.argv[process.argv.length - 1];
const addedFile = path.join(path.dirname(file), 'aw-added-settings.json');
const keys = ['autoMemoryEnabled', 'autoDreamEnabled'];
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
    console.log(`Skipped claude auto-memory: ${file} is not valid JSON (${error.message}); left as it is.`);
    process.exit(0);
  }
}
if (!isObject(settings)) {
  console.log(`Skipped claude auto-memory: ${file} has an unexpected shape; left as it is.`);
  process.exit(0);
}
let addedText = null;
try {
  addedText = fs.readFileSync(addedFile, 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
let addedDoc = {};
let addedExists = addedText !== null;
if (addedText !== null) {
  try {
    const parsedAdded = JSON.parse(addedText);
    if (!isObject(parsedAdded) || (parsedAdded.claudeAutoMemory !== undefined && !isObject(parsedAdded.claudeAutoMemory))) {
      throw new Error('unexpected shape');
    }
    addedDoc = parsedAdded;
  } catch (error) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const aside = `${addedFile}.corrupt-${stamp}`;
    fs.renameSync(addedFile, aside);
    console.error(`claudeAutoMemory: warning: ${addedFile} is corrupt (${error.message}); moved it to ${aside}`);
    addedDoc = {};
    addedExists = false;
  }
}
const addedClaude = { ...(addedDoc.claudeAutoMemory ?? {}) };
const updated = [];
let settingsChanged = false;
let addedChanged = false;
for (const k of keys) {
  if (settings[k] === false) continue;
  if (!Object.hasOwn(addedClaude, k) || !isObject(addedClaude[k])) {
    addedClaude[k] = Object.hasOwn(settings, k)
      ? { hadPrevious: true, previous: settings[k], value: false }
      : { hadPrevious: false, value: false };
    addedChanged = true;
  } else if (addedClaude[k].value !== false) {
    addedClaude[k] = { ...addedClaude[k], value: false };
    addedChanged = true;
  }
  settings[k] = false;
  updated.push(k);
  settingsChanged = true;
}
if (!settingsChanged && !addedChanged) {
  console.log('claude auto-memory: unchanged');
  process.exit(0);
}
if (settingsChanged) {
  writeAtomic(file, settings, text !== null);
}
if (addedChanged) {
  addedDoc.claudeAutoMemory = addedClaude;
  writeAtomic(addedFile, addedDoc, addedExists);
}
console.log(`claude auto-memory disabled (${updated.join(', ')})`);
CLAUDE_AUTO_MEMORY_JS
        else
          echo "Warning: claude-auto import failed; keeping Claude auto-memory setting unchanged so you can retry." >&2
        fi
      fi
      ;;
  esac
fi

prune_managed_backups

# Command shims so `aw-memory`, `aw-skills`, `token-bench`, and `mnema` run without editing shell rc files.
BIN_DIR="${AW_HOME}/.agents/bin"
mkdir -p "${BIN_DIR}"
for tool in aw-memory aw-skills token-bench; do
  printf '#!/bin/sh\n# aw command shim (agentic-workspace)\nexec node "%s/scripts/%s.mjs" "$@"\n' "${REPO_ROOT}" "${tool}" > "${BIN_DIR}/${tool}"
  chmod +x "${BIN_DIR}/${tool}"
done
printf '#!/bin/sh\n# aw command shim (agentic-workspace)\nexec node "%s/scripts/aw-memory.mjs" "$@"\n' "${REPO_ROOT}" > "${BIN_DIR}/mnema"
chmod +x "${BIN_DIR}/mnema"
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
  ${COPILOT_INSTRUCTIONS_TARGET} -> ${CODEX_INSTRUCTIONS_SOURCE}
  ${COPILOT_SKILLS_TARGET} -> ${AGENTS_SKILLS_SOURCE}
  ${COPILOT_AGENTS_TARGET}/<name>.agent.md -> ${COPILOT_AGENT_DEFS_SOURCE}/<name>.agent.md (scout, runner, implementer, advisor)
  ${COPILOT_INSTRUCTION_RULES_TARGET}/aw-<domain>.instructions.md -> ${COPILOT_INSTRUCTION_RULES_SOURCE}/aw-<domain>.instructions.md
  ${CURSOR_AGENTS_TARGET}/<name>.md -> ${CURSOR_AGENT_DEFS_SOURCE}/<name>.md (scout, runner, implementer, advisor)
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
  ${OPENCODE_INSTRUCTIONS_TARGET} -> ${CODEX_INSTRUCTIONS_SOURCE}
  ${OPENCODE_REFERENCES_TARGET} -> ${AGENTS_REFERENCES_SOURCE}
  ${OPENCODE_SKILLS_TARGET} -> ${AGENTS_SKILLS_SOURCE}
  ${OPENCODE_AGENTS_TARGET}/<name>.md -> ${OPENCODE_AGENT_DEFS_SOURCE}/<name>.md (scout, runner, implementer, advisor)
Installed Codex role copies in ${CODEX_AGENTS_TARGET}/
EOF

if [ "${BACKUP_COUNT}" -gt 0 ]; then
  cat <<EOF
Moved ${BACKUP_COUNT} existing path(s) aside instead of deleting them (see "Backed up" lines above).
  To restore one, remove the installed path, then move the backup back:
    rm <path> && mv <path>.aw-backup-<timestamp> <path>
EOF
fi

# MCP registration writes per-harness config, so it stays opt-in.
cat <<EOF
Optional project memory MCP server (not registered by default):
  bash ${REPO_ROOT}/scripts/install-aw-unix.sh --mcp-clients claude-desktop
  Clients: claude-code, claude-desktop, codex, antigravity, vscode, cursor, opencode, copilot-cli.
  See website/docs/project-memory/project-memory-mcp.md for details.
EOF

exit "${MCP_SETUP_FAILED}"
