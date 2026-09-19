---
title: Prerequisites
description: The tools the installer, the sync scripts, the docs site, and project memory need.
sidebar_position: 2
---

# Prerequisites

The workspace is plain files plus Node.js scripts. It has no package to install for the installer itself: the scripts use only Node.js built-in modules.

## Required

| Tool | Why | Check |
| --- | --- | --- |
| Node.js 20 or newer | The installer runs `scripts/sync-rules.mjs`, `scripts/sync-instructions.mjs`, and `scripts/sync-skills.mjs` with `node`, and stops with `Missing required command: node` when it is not on your `PATH`. The docs site declares Node.js 20 or newer in `website/package.json`, and CI runs Node.js 22. | `node --version` |
| Git | To clone the repository and pull updates. | `git --version` |
| A shell | Bash on macOS and Linux; PowerShell on Windows. | |

:::note Windows: symbolic links

The Windows installer creates symbolic links with `New-Item -ItemType SymbolicLink`. Windows only allows that with **Developer Mode** turned on or from a PowerShell session that has permission to create symbolic links (for example, run as administrator). Without it, the installer stops with `Failed to create symlink at ...`.

:::

## Optional

| Tool | When you need it |
| --- | --- |
| `sqlite3` command | [Project memory](../project-memory/project-memory-adoption.md) uses it to build a search cache at `.aw/memory/cache/memory.sqlite`. Memory still works without it: the index rebuild reports `sqlite3 command is not available` and search uses the in-memory ranking, which returns the same results. |
| npm (ships with Node.js) | Only to build or preview this docs site (`npm --prefix website ci`). |
| A coding agent | Claude Code, Codex, Cursor, or any agent that reads Agent Skills folders or `AGENTS.md`. See [Guides](../guides/index.mdx). |

## Next

[Install the workspace](./install.mdx).
