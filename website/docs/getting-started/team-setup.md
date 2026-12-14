---
title: Set up a teammate
description: What one install gives a teammate, what they get from a cloned memory project, what stays on each machine, and how updates arrive.
sidebar_position: 6
keywords: [teammate, team, onboarding, shared memory, merge, gitattributes, gitignore]
---

# Set up a teammate

**What you'll do:** get a new teammate working in a project that already uses AW project memory, so they see the same facts you do and nothing machine-specific leaks into git.

**Before you start:** the teammate needs [access to the workspace repository and the prerequisites](./prerequisites.md).

## 1. Install once

The teammate follows [Install](./install.mdx): clone the workspace, run the installer. That one step gives them, for every project on the machine:

- the skills, references, and instructions for Claude Code, Codex, Antigravity, Grok Build / Cursor, VS Code Copilot / Copilot CLI, and OpenCode;
- the `scout`, `runner`, `implementer`, and `advisor` subagent roles;
- user-level memory hooks across all six native-hook apps (auto-initializing `.aw/memory/` in eligible Git repositories on first `SessionStart` and prompting once via `bootstrap-repo` in eligible non-git folders, with non-startup hooks staying silent without memory), plus the `aw-memory` command in `~/.agents/bin` (the installer prints the one `PATH` line to add if needed);
- a per-model `autoCompactWindow` in `~/.claude/settings.json` (`300,000` for Opus, Sonnet, and Fable models, `200,000` for Haiku), migrating unrecorded `400,000` defaults once to `300,000` and tracking AW-owned values in `~/.claude/aw-added-settings.json`. Custom values they set themselves, or entries they later edit or delete, are never overwritten.

## 2. Clone the project

Nothing else is needed. A project's memory travels in git:

| In the repository | What it is |
| --- | --- |
| `.aw/memory/events.jsonl` and the other `.aw/memory/*.jsonl` ledgers | The shared memory: records, the review inbox, and freshness events. |
| `.aw/memory/policy.yaml` | The project's guard and review settings. |
| `.aw/memory/.gitignore` | Keeps machine-local files out of git: `cache/`, locks, hook state, `hook.log*`, and the upkeep stamps. |
| `.gitattributes` with `.aw/memory/*.jsonl merge=aw-ledger` | Tells git to merge the ledgers with `aw-memory merge-driver`, which merges record by record: a three-way merge by record id (freshness by line), and when both sides changed the same record, it keeps both sides' supersession links, the most decided review status (superseded, then retired, rejected, accepted, candidate), and the other fields from the later copy. If two clones each amended the same decision, both amendments stay current until one is reviewed. When it cannot merge, it leaves ordinary git conflict markers (the result of `git merge-file`) for you to resolve. An older `merge=union` line that AW wrote is replaced. |

The two team files, and the merge driver in each clone's own `.git/config` (it is per clone, so it is never committed), are set up on the next memory write in a project that lacks them and again at session start, so an existing project needs no step from you. Commit the two files when you see them appear. If the driver is missing, git does a normal text merge and shows a visible conflict, never a silent union. A team file, pin or config that is a symlink or a hard-linked file is never written through: it is skipped and `hook.log` says why, so add the lines by hand there. User-level hooks across untrusted harnesses (`Codex`, `Antigravity`, `Cursor`, `Copilot`, and `OpenCode`) skip team-file writes in unpinned repositories; Claude Code `SessionStart`, trusted project hooks, or an `aw-memory` CLI command sets them up.

When the teammate opens the project in Claude Code, the session card shows the same stage, handoff, traps, and decisions. If the CLI is missing, the first line of the session says so and points here.

## What stays on each machine

- The search cache, embeddings, locks, hook state, and logs under `.aw/memory/cache/`.
- `.aw/bin/aw-memory`, a small shim that names the checkout the installer ran from. It is ignored by `.aw/bin/.gitignore`.
- API keys for the AI reviewer or embeddings. Each person sets their own.
- The nightly schedule (`aw-memory schedule install`), which lives in the user's home directory.

## What is not shipped

- Personal hooks and settings: a teammate's own entries in `~/.claude/settings.json` stay theirs, and the installer only adds its own.
- Codex project hooks. Codex needs `aw-memory hooks install --targets codex` once in each project, and the user must trust them in `/hooks`.
- Anything under `.aw/memory/cache/`. It is rebuilt on demand.

## Updates

Upgrade every teammate's workspace clone together: an older CLI cannot read the records a newer one writes, so a clone that lags behind may fail to load shared memory until it updates.

Updates arrive the same way for everyone: pull the workspace clone, then run the installer again (see [Update](./update.md)). The installer refreshes the user-level hooks and settings, so a release never asks for anything else. Project memory updates with `git pull` on the project.

If two teammates each record a new stage, both records are kept and the latest is the current stage; the next `stage` or `handoff` write supersedes every current one. A stage only supersedes stages, a handoff only handoffs, and an attempt only attempts in the same thread.
