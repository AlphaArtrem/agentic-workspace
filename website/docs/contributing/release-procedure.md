---
title: Release procedure
description: How every tested change to the workspace reaches GitHub, your own machine, and the docs, in the same order every time.
sidebar_label: Release procedure
keywords: [release, deploy, pull request, changelog, install, update]
---

# Release procedure

**What this covers:** the steps every tested change takes, from a branch to a merged pull request, an updated install on the maintainer's machine, and a changelog entry other people can act on. Agents working in this repository follow it without being asked: it is part of the instructions they load (`## Releasing A Change` in `.aw_registry/workspace/instructions/agent-workspace.md`).

## Why one procedure

The machine that maintains the workspace also runs it: the user-level links, hooks, and `aw-memory` shim point at the main checkout. A change that is merged but not installed is not running there, and a change that is installed but not pushed never reaches anyone else. Every release does both, and the changelog tells other users what to run to pick it up.

## Steps

1. **Branch in a worktree.** Create a branch in its own worktree (for example `git worktree add -b <branch> .claude/worktrees/<name> origin/main`). The main checkout stays on `main`, so your agents keep running the released version while you work. A fresh worktree has no generated files: run `node scripts/sync-rules.mjs`, `node scripts/sync-instructions.mjs`, `node scripts/sync-skills.mjs`, and `node scripts/sync-docs.mjs` once before the first commit, or the pre-commit hook fails on a missing `.agents/skills`.
2. **Change, test, document.** In the same commits: tests for behaviour changes, the pages `node scripts/docs-impact.mjs` names, and a [changelog entry](#changelog-entry-format).
3. **Validate.** Run the stack in [Validation and CI](./validation-and-ci.md), then push and open a pull request with the template filled in.
4. **Review.** Have someone who did not write the change read the diff: a teammate, or a separate reviewer agent given the diff and the risk areas, not the author's conclusions. Fix what it finds and run the checks again, until no high-severity finding remains.
5. **Merge.** Merge or rebase the branch onto the latest `origin/main`, push, and wait for CI on the new head, then merge only when the required checks pass on that result. Two changes that each pass alone can still break together: on 2026-12-03 two pull requests that each fit the user-level instruction size limit overflowed it once both merged, and the installer failed until a fix landed.
6. **Deploy on this machine.** In the main checkout:

   ```bash
   git pull --ff-only
   bash scripts/install-aw-unix.sh
   node scripts/sync-skills.mjs --check
   ```

   Then, in any project with project memory, `aw-memory boot --lite` should print the session card. New agent sessions pick up the release; open sessions keep what they loaded. If `git pull --ff-only` refuses, the main checkout has local commits: put them on a branch and release them through this procedure, instead of merging them in place.
7. **Record the stage and what you verified.** Run `aw-memory stage "<date>: <what was released>"` so the next session starts from the new state, and record the slice's verified results, decisions and traps with `aw-memory record` (test runs with `aw-memory attempt`) or `aw-memory close-session`.

**Pinned projects.** A project that runs its own checkout of the workspace (for example one whose hooks set `AW_MEMORY_BIN` to a worktree at a fixed commit) does not move with step 6. Move its pin only when its owner says yes.

## Changelog entry format

Each release adds one entry at the top of [the changelog](../changelog.md):

```markdown
## YYYY-MM-DD: <what changed, from the reader's side>

<One or two sentences: what changed and why it was needed.>

- **Added:** new skills, commands, options, rules, pages.
- **Improved:** existing behaviour that works better, with the measurement when there is one.
- **Fixed:** what was wrong, and what a user would have seen.
- **Removed:** anything taken away, and what to use instead.
- **How to use:** what now happens on its own after the update, and how to notice it. Not a command for the user: see [No manual steps](#no-manual-steps-for-users).
```

No script checks the labels; the reviewer in step 4 does. Leave out the labels that do not apply. Say what changed for the reader, not how the code changed, and add the pull request number once it exists. Routine refactors with no visible effect need no entry; use the `Docs-Impact: none — <reason>` commit trailer instead.

## No manual steps for users

A user who installed the workspace once should get every change without doing anything. When a change needs something set up on the user's machine (a new hook, a setting, the skill listing, a data migration), the installer does it, safely on every re-run, and a test covers it. A release that would need its users to run a command is not finished.

The one-time install and opting a project into memory are the only AW setup. Codex reviews new or changed user-level hooks in `/hooks`. Supported installer authorization and automatic workspace updates remain open work.

## For other users

Other machines pick up a release by following [Update](../getting-started/update.md). If Codex flags a new or changed hook definition, it presents the review in `/hooks`.
