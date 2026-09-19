---
title: Your first session
description: A walkthrough of a real task that uses two workspace skills, from finding the code to an implementation plan.
sidebar_position: 4
---

# Your first session

**What you'll do:** fix a small bug in one of your own projects with the help of two workspace skills: first find the code that controls the behavior, then turn that into an implementation plan.

**Before you start:** [install the workspace](./install.mdx), and pick a real, small task in a project you work on, such as "the date on the invoice page shows the wrong time zone". Any repository works; the workspace does not need to be inside it. If you keep target projects next to the workspace, the conventional place is `repo/<project-name>/` inside the clone (target checkouts there stay separate Git repositories and are kept out of the workspace's commits).

## 1. Start a new agent session in your project

Open your agent in the project's root folder. Start a new session so the agent reads the installed instructions and skill list.

A quick way to see that the workspace instructions are active: they include an "Answer Shape" rule, so answers end with a `---` separator and a short **Summary**. In Claude Code and Codex the installer makes these instructions global. Cursor has no file-based global instructions, so in another project Cursor sees the skills but not the instructions unless you add them. Your agent guide explains how to check: [Claude Code](../guides/claude-code.md#confirm-it-loaded), [Codex](../guides/codex.md#confirm-it-loaded), [Cursor](../guides/cursor.md#confirm-it-loaded).

## 2. Find the code with `aw-workspace-codebase-discovery`

The [`aw-workspace-codebase-discovery`](../catalog/skills/workspace/codebase-discovery.md) skill narrows a behavior down to the smallest set of files that control it. Invoke it by name and give it the task:

| Agent | What to type |
| --- | --- |
| Claude Code | `/aw-workspace-codebase-discovery The invoice page shows dates in UTC instead of the customer's time zone.` |
| Codex | `$aw-workspace-codebase-discovery The invoice page shows dates in UTC instead of the customer's time zone.` |
| Cursor | Type `/`, pick `aw-workspace-codebase-discovery`, then describe the task. |

You can also just describe the task. Agents choose skills on their own from each skill's `description`, which for this skill starts with "Use when you need to locate the real implementation surface". Naming the skill is more predictable while you learn the catalog.

**What to expect.** The skill tells the agent to start from the visible symptom, search for concrete anchors (route names, UI strings, config keys, error messages, test names), trace inward, and stop once the surface is concrete. It asks for a discovery map with:

- the behavior or scope being traced
- likely entry points
- likely implementation files
- existing tests or validation hooks
- open uncertainties

Check the map before moving on. The skill asks the agent to separate evidence from inference, so a file listed without a search hit behind it is a guess, and you can ask for the evidence.

## 3. Plan the change with `aw-workspace-implementation-planning`

With the files known, ask for a plan in the same session:

```text
/aw-workspace-implementation-planning Plan the fix for the invoice time zone bug using the discovery map above.
```

(Use `$aw-workspace-implementation-planning` in Codex, or pick it from `/` in Cursor.)

[`aw-workspace-implementation-planning`](../catalog/skills/workspace/implementation-planning.md) produces the file scope, implementation steps, validation steps (tests that fail before the change and pass after it), sequencing notes, and rollback notes where relevant. Review it, then ask the agent to carry out the first step.

## 4. Let the rules do their part

You did not have to mention the engineering rules. They are compiled into the workspace instructions (for Cursor, see [its guide](../guides/cursor.md#instructions-and-rules) for where they apply), so the agent already works under rules such as "add or update tests for behavior changes" and "keep changes small, reviewable, and reversible". Browse them in [Engineering rules](../reference/generated/rules.md).

## 5. Finish with a review

Before you commit, run a review skill on the change, for example [`aw-workspace-code-review`](../catalog/skills/workspace/code-review.md) or, for a merge decision, [`aw-review-pr-merge-readiness`](../catalog/skills/review/pr-merge-readiness.md).

## What you learned

- Skills are invoked by their mirror name, `aw-<category>-<slug>`, and agents can also pick them automatically.
- Skills chain naturally along task phases: plan, build, review, ship, operate.
- Rules and instructions come along without being asked for.

## Next

- [Find and use skills](../guides/find-and-use-skills.md): how to find the right skill for a task.
- [Skills and naming](../concepts/skills-and-naming.md): what the parts of a skill name mean.
- If your project should remember decisions between sessions, see [Project Memory](../project-memory/project-memory-adoption.md).
