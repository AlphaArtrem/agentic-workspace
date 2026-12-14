---
title: Cursor
description: Where the installer puts skills for Cursor, how the workspace rule applies, how to invoke a skill, and how to confirm it loaded.
sidebar_position: 4
---

# Cursor

**What you'll do:** check that Cursor sees the workspace skills, decide how the workspace instructions should reach your projects, and invoke a skill.

**Before you start:** run the [installer](../getting-started/install.mdx).

## Where things land

| Installer link | Points to (in the clone) | What Cursor does with it |
| --- | --- | --- |
| `~/.cursor/skills` | `.agents/skills` | User-level skills folder: every `aw-*` skill is available in all projects. |
| `~/.cursor/references` | `.agents/references` | Not read by Cursor itself. Skills link to `../../references/<name>.md`, which resolves here. |

Cursor also reads user-level skills from `~/.agents/skills` and, for compatibility, `~/.claude/skills`. The installer links both to the same mirror, so all three paths show the same skills.

## Instructions and rules

The installer creates no user-level instructions for Cursor, because Cursor keeps global **User Rules** in its settings (Customize → Rules), not in a file. What applies depends on which project is open:

| Open in Cursor | Workspace instructions and rules |
| --- | --- |
| This workspace repository | Applied. The generated `.cursor/rules/agentic-workspace.mdc` is a project rule with `alwaysApply: true`, and Cursor also reads the generated `AGENTS.md` at the repository root. |
| Any other project | Not applied automatically. The skills still work. |

To apply the instructions and rules in another project, choose one:

- **One project:** copy `<clone>/.cursor/rules/agentic-workspace.mdc` into that project's `.cursor/rules/`. It is a snapshot; copy it again after you [update](../getting-started/update.md).
- **Every project:** paste the body of `<clone>/AGENTS.md` into Cursor's User Rules. This is also a snapshot.

## Invoke a skill

In Agent chat, type `/`, search for the skill's mirror name (for example `aw-workspace-codebase-discovery`), select it, and write your request. The skill applies to that one message. Cursor can also apply a skill on its own when your request matches the skill's `description`.

## Confirm it loaded

1. Open **Customize** in the sidebar and go to **Skills**. The `aw-` skills are listed.
2. Type `/aw-` in Agent chat; the workspace skills appear.
3. With this workspace repository open, answers end with a `---` separator and a **Summary**, the "Answer Shape" rule from the workspace instructions.

If skills are missing, check the link with `ls -l ~/.cursor/skills`; if it points at a folder that no longer exists, run the installer again from the clone.

## Project memory

The installer wires user-level `~/.cursor/hooks.json` for Grok Build / Cursor across `sessionStart`, `beforeSubmitPrompt`, `preToolUse`, `preCompact`, and `stop` (plus `preToolUse` `Shell` RTK wiring when `rtk` is on `PATH`), auto-initializing `.aw/memory/` in eligible Git repositories on `sessionStart` and prompting once via `bootstrap-repo` in eligible non-git folders; see [Cursor Hooks](../project-memory/hooks-and-guard.md#cursor-hooks). The installer never registers `.cursor/mcp.json` automatically; optional MCP setup is covered in [Project Memory MCP Server](../project-memory/project-memory-mcp.md#cursor-and-other-clients).

## See also

- [Tooling integration](./tool-integration.md#cursor)
- [Find and use skills](./find-and-use-skills.md)
