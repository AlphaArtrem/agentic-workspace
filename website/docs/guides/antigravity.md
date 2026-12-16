---
title: Antigravity
description: Where the installer puts skills, instructions, glob rules, subagents, and hooks for Google Antigravity, how to invoke a workspace skill, and how to confirm it loaded.
sidebar_position: 4
---

# Antigravity

**What you'll do:** check that Google Antigravity (desktop app, `agy` CLI, IDE, and IDE extensions) sees the workspace skills, global instructions, path-scoped rules, custom subagents, and hooks, and invoke a skill.

**Before you start:** run the [installer](../getting-started/install.mdx).

## Where things land

Antigravity shares one personal customization directory (`~/.gemini/config` by default) across the Antigravity desktop app, the `agy` CLI, the Antigravity IDE, and the VS Code/JetBrains extensions.

| Installer target | Points to or writes | What Antigravity does with it |
| --- | --- | --- |
| `~/.gemini/config/AGENTS.md` | `.agents/global/GEMINI.md` (link) | Compact global instructions (`global.md` plus `Always`, `Never`, and `Security` rules, under 4,300 bytes) loaded in every session. |
| `~/.gemini/config/rules/aw-<domain>.md` | `.agents/antigravity-rules/aw-<domain>.md` (per-file links) | Path-scoped domain rules (`trigger: glob` with brace-expanded globs) loaded only when matching files are touched; your own rules in `rules/` stay untouched. |
| `~/.gemini/config/skills.json` | Adds `{ "path": "<clone>/.agents/skills" }` to `entries` | Registers all `aw-*` skills globally while keeping your own `~/.gemini/config/skills/` folder and other `skills.json` entries intact. |
| `~/.gemini/config/references` | `.agents/references` (link) | Supporting reference library next to `~/.gemini/config/skills` (`~/.agents/references` is also linked next to `.agents/skills` inside the clone so `../../references/<name>.md` resolves). |
| `~/.gemini/config/agents/<name>.md` | `.agents/agents/<name>.md` (per-file links) | Custom subagent roles (`scout`, `runner`, `implementer`, `advisor`) mapped to Antigravity native tools and model tiers (`flash`, `inherit`, `pro`); your own agents stay untouched. |
| `~/.gemini/config/hooks.json` | Merges `"aw-memory"`, `"aw-skill-nudge"`, `"aw-swarm-block"`, and `"aw-health"` bundles | User-level project memory hooks, the orchestration routing nudge hook, the `PreToolUse` block on `invoke_subagent` (native sub-agents; point to `aw-memory swarm run`, `scout`/`runner`/`implementer`/`advisor` pass), and the cached `SessionStart` hook-health check; your own hook bundles and `"enabled"` toggles stay untouched. |

:::caution `GEMINI_CONFIG_DIR`

Antigravity reads personal customizations from `~/.gemini/config`. For custom or isolated installs (such as tests or an alternate home), the workspace installers, uninstallers, `aw-skills`, and `aw-memory` honor `GEMINI_CONFIG_DIR` (falling back to `$AW_HOME/.gemini/config`) so links, `skills.json`, and `hooks.json` land in the same directory. Keep the same `GEMINI_CONFIG_DIR` across install, update, and uninstall.

:::

## Invoke a skill

Type `/` followed by the skill's mirror name, or name the skill directly in your request:

```text
/aw-workspace-codebase-discovery Where is the retry policy for outgoing webhooks decided?
```

Antigravity also matches your request against each skill's `description` and loads the full `SKILL.md` on demand.

## Subagents

The workspace installs four custom subagents (`scout`, `runner`, `implementer`, and `advisor`) under `~/.gemini/config/agents/`. Antigravity can delegate to them with `invoke_subagent`, or you can select one directly in the subagent picker. Inside this repository, `.agents/agents/` holds the same Antigravity-native definitions so workspace discovery matches your personal install.

## Confirm it loaded

1. In the `agy` CLI, run `/skills`, `/agents`, and `/hooks` (or open **Customizations** in the Antigravity app). You should see the `aw-*` skills, the `scout`/`runner`/`implementer`/`advisor` agents, and the `aw-memory`, `aw-skill-nudge`, and `aw-health` hook bundles. When the health hook detects a broken hook, it shows a short user-only `user_markdown` notice at most once per 24 hours without adding model tokens; run `aw-skills doctor hooks` to inspect or `--fix-safe` to repair AW-owned entries.
2. From any project folder, ask Antigravity to summarize its active instructions:

   ```bash
   agy -p "Summarize the current workspace contract and answer shape rules."
   ```

   The summary mentions memory-first project context and the engineering rules from `~/.gemini/config/AGENTS.md`, and ends with `---` and **Summary**.
3. Check the links on disk:

   ```bash
   ls -l ~/.gemini/config/AGENTS.md ~/.gemini/config/rules/aw-backend.md ~/.gemini/config/agents/scout.md
   ```

## How it interacts with project files

Antigravity loads `~/.gemini/config/AGENTS.md` first and layers any workspace `AGENTS.md` or `GEMINI.md` on top. Put project-specific rules in the project's own `AGENTS.md` or `.agents/rules/`.

## Project memory

The installer adds user-level [Antigravity memory hooks](../project-memory/hooks-and-guard.md#antigravity-hooks) once in `~/.gemini/config/hooks.json`, auto-initializing `.aw/memory/` in eligible Git repositories on first `SessionStart` and emitting a one-time `bootstrap-repo` prompt in eligible non-git folders without per-project setup. Optional stdio MCP registration in `~/.gemini/config/mcp_config.json` is never written by the installer; see [Project Memory MCP Server](../project-memory/project-memory-mcp.md#antigravity).

## See also

- [Tooling integration](./tool-integration.md#antigravity)
- [Find and use skills](./find-and-use-skills.md)
