---
title: Update
description: Pull new skills, rules, and instructions, then regenerate the files your agents read.
sidebar_position: 5
---

# Update

**What you'll do:** pull the latest workspace and regenerate the files your agents read.

## Why a pull alone is not enough

The files your agents actually read (`AGENTS.md`, `CLAUDE.md`, `AGENT.md`, `.cursor/rules/agentic-workspace.mdc`, `.agents/skills/`, `.agents/references/`, `.agents/global/`, `.agents/rules/`, `.agents/antigravity-rules/`, `.agents/agents/`, `.agents/claude-agents/`, `.agents/codex-agents/`, `.agents/copilot-agents/`, `.agents/cursor-agents/`, `.agents/opencode-agents/`, `.agents/copilot-instructions/`, and `.agents/rules-compact.json`) are generated and gitignored. `git pull` updates their canonical sources under `.aw_registry/` and `.aw_rules/`, but leaves the generated copies as they were until a sync script runs.

The links in your home directory point at those generated paths inside the clone, so they do not need to change. The sync scripts rewrite the files in place: `sync-skills.mjs` deletes and recreates `.agents/skills/` and `.agents/references/` at the same paths, and the existing links keep working.

## Steps

1. Pull from the clone:

   ```bash
   cd <path-to-your-clone>
   git pull
   ```

2. Run the installer again to regenerate files, repair links, and update your installed Codex roles.

   ```bash
   bash scripts/install-aw-unix.sh                                          # macOS and Linux
   powershell -ExecutionPolicy Bypass -File .\scripts\install-aw-windows.ps1  # Windows
   ```

   Use the installer, not the sync scripts alone. It first runs `git submodule update --init packages/mnema`, because project memory runs on the Mnema submodule and `git pull` does not update it; if that fetch fails (offline, say), the installer warns and finishes, and memory prints the same command until it is run. Besides the three sync scripts, it updates the Claude Code and Antigravity skill listings (`aw-skills apply --user`) and the user-level hooks (`aw-memory hooks install --user` and `aw-skills hooks install --user`), and that is where every release puts its setup—except for one owner-decided `[Y/n]` prompt when `~/.claude` still has `autoMemoryEnabled` enabled (not already `false`), asking whether to turn off Claude Code's private auto-memory and import its notes (`--claude-auto-memory off|keep` on Unix or `-ClaudeAutoMemory off|keep` on Windows for non-interactive runs). It also lists the seven bundled Claude Code skills name-only when you have no entry for them, sets per-model `autoCompactWindow` (`300,000` for Opus, Sonnet, and Fable; `200,000` for Haiku) when missing, migrates unrecorded `400,000` defaults on Opus, Sonnet, and Fable once to `300,000`, and tracks AW-owned entries in `~/.claude/aw-added-settings.json` so any value you customize or delete stays untouched.

   :::caution
   The installer keeps existing links to the clone at paths that still use links. It refreshes generated Codex role copies and replaces old workspace role links with regular files. If the installer needs to replace a custom file, it moves it to `<path>.aw-backup-<UTC timestamp>` and prints a `Backed up` line. Each target keeps at most the 3 newest `.aw-backup-*` backups (older `.aw-backup-*` copies are pruned automatically while non-`.aw-backup-` backups stay untouched). See [Check what would be moved aside](./install.mdx#2-check-what-would-be-moved-aside).
   :::

3. Start a new agent session. Agents read instructions and the skill list when a session starts, so an open session keeps what it loaded before.

The installer retires the legacy AW-created `mnema` command shim on macOS, Linux, and Windows. Continue using `aw-memory`. Independent Mnema executables and existing project stores are preserved.

## Verify

```bash
node scripts/sync-rules.mjs --check          # .aw_rules/AGENTS.md matches rule-manifest.json.
node scripts/sync-instructions.mjs --check   # Instruction, rule, and agent files are in sync.
node scripts/sync-skills.mjs --check         # Skill mirror is in sync.
```

All three exit 0 when the generated files match the sources.

## If you also build the docs site

When `website/package-lock.json` changed in the pull, reinstall the site's dependencies before building:

```bash
npm --prefix website ci
npm --prefix website run build   # also regenerates the catalog pages first
```

## Teammates

Everyone updates the same way: pull, then run the installer. See [Set up a teammate](./team-setup.md).

## Next

- [Find and use skills](../guides/find-and-use-skills.md) to see what is new in the catalog.
- [Uninstall](./uninstall.mdx) if you want to remove the workspace.
