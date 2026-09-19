---
title: Codex
description: Where the installer puts skills and instructions for Codex, how to invoke a workspace skill, and how to confirm it loaded.
sidebar_position: 3
---

# Codex

**What you'll do:** check that Codex sees the workspace skills and global instructions, and invoke a skill.

**Before you start:** run the [installer](../getting-started/install.mdx).

## Where things land

| Installer link | Points to (in the clone) | What Codex does with it |
| --- | --- | --- |
| `~/.agents/skills` | `.agents/skills` | User-level skills folder: every `aw-*` skill is available in all repositories. |
| `~/.agents/references` | `.agents/references` | Not read by Codex itself. Skills link to `../../references/<name>.md`, which resolves here. |
| `~/.codex/AGENTS.md` | `AGENTS.md` | Global instructions, loaded before any project `AGENTS.md`. They contain the workspace instructions and the compiled engineering rules. |

:::caution `CODEX_HOME`

Codex reads global instructions from its home directory, `~/.codex` unless the `CODEX_HOME` environment variable points elsewhere. The installer always links `~/.codex/AGENTS.md` (under `AW_HOME` if set) and does not look at `CODEX_HOME`. If you set `CODEX_HOME`, link the file yourself: `ln -s <clone>/AGENTS.md "$CODEX_HOME/AGENTS.md"`. An `AGENTS.override.md` in the Codex home directory takes precedence over `AGENTS.md`.

:::

## Invoke a skill

Type `$` followed by the skill's mirror name, then your request:

```text
$aw-workspace-codebase-discovery Where is the retry policy for outgoing webhooks decided?
```

Codex can also choose a skill on its own when your request matches the skill's `description`. Run `/skills` to browse and pick skills interactively.

## Confirm it loaded

1. Run `/skills` in the Codex CLI or IDE extension. The list includes the `aw-` skills.
2. From a project folder, ask Codex to summarize its instructions:

   ```bash
   codex --ask-for-approval never "Summarize the current instructions."
   ```

   The summary mentions the workspace contract and the engineering rules from `~/.codex/AGENTS.md`.
3. Answers end with a `---` separator and a **Summary**, the "Answer Shape" rule from the workspace instructions.

If skills are missing, check the link with `ls -l ~/.agents/skills`; if it points at a folder that no longer exists, run the installer again from the clone.

## How it interacts with project files

Codex joins the global file with every `AGENTS.md` from the repository root down to your working directory; files closer to your working directory come later and take precedence. Put project-specific instructions in the project's own `AGENTS.md`.

## Optional: project memory

To give Codex a project's memory through MCP (`[mcp_servers.aw-memory]` in `~/.codex/config.toml`) and hooks, see [Project Memory MCP Server](../project-memory/project-memory-mcp.md#codex) and [Codex Hooks](../project-memory/hooks-and-guard.md#codex-hooks). The installer never registers it.

## See also

- [Tooling integration](./tool-integration.md#codex)
- [Find and use skills](./find-and-use-skills.md)
