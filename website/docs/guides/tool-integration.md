---
title: "Tooling Integration"
sidebar_position: 9
---

# Tooling Integration

This workspace keeps reusable skill and instruction content in canonical locations and exposes generated tool-facing outputs for the agents that need them.

## Installer Scripts

Step-by-step install, update, and uninstall instructions, including what the installers replace, are in [Install](../getting-started/install.mdx), [Update](../getting-started/update.md), and [Uninstall](../getting-started/uninstall.mdx). In short: after cloning this repository, run the platform installer once so generated skills are refreshed and user-level links are created automatically.

macOS and Linux:

```bash
bash scripts/install-aw-unix.sh
```

Windows PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-aw-windows.ps1
```

To remove the generated repo-local outputs and the user-level links:

macOS and Linux:

```bash
bash scripts/uninstall-aw-unix.sh
```

Windows PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\uninstall-aw-windows.ps1
```

These installers regenerate `.agents/skills/`, `.agents/references/`, `AGENTS.md`, `CLAUDE.md`, `AGENT.md`, `.cursor/rules/agentic-workspace.mdc`, `.agents/global/`, `.agents/rules/`, `.agents/antigravity-rules/`, `.agents/agents/`, `.agents/claude-agents/`, `.agents/codex-agents/`, `.agents/copilot-agents/`, `.agents/cursor-agents/`, `.agents/opencode-agents/`, `.agents/copilot-instructions/`, and `.agents/rules-compact.json`, then wire the user-level links and settings under `~/.agents/`, `~/.claude/`, `~/.codex/`, `~/.cursor/`, and `~/.gemini/config/`. Links that already point into the clone are left unchanged; anything else at those paths is moved to `<path>.aw-backup-<UTC timestamp>`, not deleted.

The uninstallers remove those same user-level links and delete the generated repo-local outputs in the cloned workspace.

These generated outputs are intentionally not committed to git.

## Instruction Paths

| Path | Purpose |
| --- | --- |
| `.aw_registry/workspace/instructions/agent-workspace.md` | Canonical shared instruction source |
| `AGENTS.md` | Generated Codex-friendly repo instruction file |
| `CLAUDE.md` | Generated Claude-friendly repo instruction file |
| `AGENT.md` | Generated compatibility instruction file for environments that still look for `AGENT.md` |
| `.cursor/rules/agentic-workspace.mdc` | Generated Cursor project rule |

Regenerate instruction outputs after editing the canonical instruction source:

```bash
node scripts/sync-instructions.mjs
```

## Skill Paths

| Path | Purpose |
| --- | --- |
| `.aw_registry/workspace/skills/` | Canonical workspace skill source |
| `.aw_registry/platform/core/skills/` | Canonical shared core skill source |
| `.aw_registry/platform/services/skills/` | Canonical backend and service skill source |
| `.aw_registry/platform/design/skills/` | Canonical design-system and design-review skill source |
| `.aw_registry/platform/review/skills/` | Canonical findings-oriented review skill source |
| `.aw_registry/platform/sdet/skills/` | Canonical testing and verification skill source |
| `.aw_registry/platform/frontend/skills/` | Canonical frontend engineering skill source |
| `.aw_registry/platform/data/skills/common/` | Canonical common data-pattern skill source |
| `.aw_registry/mobile/core/flutter/skills/` | Canonical Flutter and mobile-app engineering skill source |
| `.aw_registry/mobile/core/quality/skills/` | Canonical mobile QA and validation skill source |
| `.aw_registry/mobile/core/product/skills/` | Canonical selective mobile product-planning skill source |
| `.agents/skills/` | Generated mirror for tool-native discovery |

Regenerate the mirror after editing canonical skills:

```bash
node scripts/sync-skills.mjs
node scripts/sync-skills.mjs --check
```

Canonical skill names stay namespaced by domain. The generated mirror is flat, and every folder in it is named `aw-<category>-<slug>` so one prefix selects the whole workspace in a tool's skill picker and a category prefix narrows it to one area. Categories are derived from the entry's `domain`; `mirrorSlug` overrides only the segment after the category prefix, which is how stuttering names are shortened and same-domain collisions are broken. `.agents/skills/README.md` is a generated catalog of every skill, grouped by category and by task phase.

## Project Memory

Project memory tooling (`scripts/aw-memory.mjs` CLI and `scripts/aw-memory-mcp.mjs` MCP server) gives a consuming project a local, cited, reviewable memory under `.aw/memory/`. The installers print the server path but do not register it.

- What it is and how the pieces fit: [Project Memory](../project-memory/index.md).
- Set it up with the one-command `aw-memory scaffold`: [Quickstart](../project-memory/quickstart.mdx). Moving an existing docs set into memory: [Adopting Project Memory](../project-memory/project-memory-adoption.md).
- Automatic hooks and the pre-action guard: [Hooks And The Guard](../project-memory/hooks-and-guard.md).
- MCP registration for Claude Code, Codex, Antigravity, and Cursor: [Project Memory MCP Server](../project-memory/project-memory-mcp.md).
- Review, freshness, the health report, scheduled upkeep, compaction, and export/import: [Project Memory Maintenance](../project-memory/project-memory-maintenance.md).
- Which AI reviews and embeds, with no API key required: [Which AI It Uses](../project-memory/ai-providers.mdx).
- Sharing lessons between projects: [Federation](../project-memory/federation.md). Problems: [Troubleshooting](../project-memory/troubleshooting.md).
- Every command and MCP tool: [Memory CLI](../reference/generated/memory-cli.md) and [Memory MCP tools](../reference/generated/memory-mcp-tools.md).

## Codex

Setup, skill invocation, and checks: [Codex guide](./codex.md).

- Keep reusable skills in the appropriate `.aw_registry/**/skills/` subtree.
- Keep reusable shared instructions in `.aw_registry/workspace/instructions/agent-workspace.md`.
- Use `.agents/skills/` as the tool-facing mirror.
- Use generated `AGENTS.md` as the repo instruction surface.
- Regenerate the mirror after any canonical skill change.

## Claude Code

Setup, skill invocation, and checks: [Claude Code guide](./claude-code.md).

- Keep the canonical instruction source in `.aw_registry/workspace/instructions/agent-workspace.md`.
- Use generated `CLAUDE.md` as the high-level session contract.
- Point Claude-friendly workflows at `.agents/skills/` when a plain skill directory is needed.
- Treat registered `.aw_registry/**/skills/` files as the editable skill source.

## Antigravity

Setup, skill invocation, and checks: [Antigravity guide](./antigravity.md).

- Global instructions link `~/.gemini/config/AGENTS.md` to `.agents/global/GEMINI.md`; path-scoped rules link `~/.gemini/config/rules/aw-<domain>.md` to `.agents/antigravity-rules/`.
- `aw-skills.mjs apply --user --target antigravity` registers `.agents/skills/` in `~/.gemini/config/skills.json` without replacing `~/.gemini/config/skills/`.
- Custom subagents in `.agents/agents/` link into `~/.gemini/config/agents/`, while Claude Code's verbatim subagent mirrors live in `.agents/claude-agents/`.
- User-level `aw-memory`, `aw-skill-nudge` and `aw-swarm-block` hook bundles merge into `~/.gemini/config/hooks.json`.

## Cursor

Setup, skill invocation, and checks: [Cursor guide](./cursor.md).

- Use this repository as a documentation and standards workspace, or copy selected skills into project-local conventions.
- Prefer canonical edits in `.aw_registry/**/skills/` and keep `.agents/skills/` generated.
- Load generated `.cursor/rules/agentic-workspace.mdc` (which already includes the compiled engineering rules) and use the skill catalog for reusable workflows.

## Skill Catalog

The full catalog is generated from the registry, so it is not repeated here:

- [Skills](../catalog/skills/index.md) by category and [by phase](../catalog/skills/phases/index.md), and [References](../catalog/references/index.md).
- `.agents/skills/README.md` in the clone lists the same skills by category and phase.
- [Find and use skills](./find-and-use-skills.md) explains how to pick one.
