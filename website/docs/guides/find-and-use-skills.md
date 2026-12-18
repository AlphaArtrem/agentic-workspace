---
title: Find and use skills
description: Four ways to find the right workspace skill for a task, and how to get good results from it.
sidebar_position: 6
---

# Find and use skills

**What you'll do:** find the skill that fits the task in front of you and use it well.

## Find a skill

### By what you are doing: phases

Every skill is tagged with the task phases it serves. Start from the phase you are in:

| You are... | Phase | Browse |
| --- | --- | --- |
| Deciding what to build and how | `plan` | [Plan skills](../catalog/skills/phases/plan.md) |
| Writing or changing code | `build` | [Build skills](../catalog/skills/phases/build.md) |
| Checking work against a standard | `review` | [Review skills](../catalog/skills/phases/review.md) |
| Merging, releasing, communicating | `ship` | [Ship skills](../catalog/skills/phases/ship.md) |
| Running the system after release | `operate` | [Operate skills](../catalog/skills/phases/operate.md) |

### By area: categories

Skills are grouped by category, and the category is part of the name. Browse the [skill catalog](../catalog/skills/index.md), or type a category prefix in your agent's skill picker, for example `aw-services-` or `aw-review-`. The categories are listed in [Skills and naming](../concepts/skills-and-naming.md#categories).

### By keyword: search

The search box at the top of this site indexes every skill page, including its mirror name and canonical name. Searching `codebase-discovery` or `merge readiness` finds the skill directly.

### Offline: the generated catalog

`.agents/skills/README.md` in your clone (and therefore at `~/.agents/skills/README.md`) lists every skill by category and by phase, with descriptions. It is regenerated with the skills, so it always matches what your agent sees.

## Read the skill page before first use

Each catalog page shows:

- the **mirror slug** to type in your agent;
- **When to use**: the skill's `description`, which is also what the agent matches against when it picks a skill on its own;
- the phases, status, and canonical source file;
- the full workflow, so you know what output to expect.

Skills marked **Experimental** work, but their workflow may still change.

## Use a skill well

- **Name it when it matters.** Agents pick skills automatically from their descriptions, but invoking by name (`/aw-...` in Claude Code and Antigravity, `$aw-...` in Codex, `/` then search in Cursor) is predictable. See the guide for your agent: [Claude Code](./claude-code.md), [Codex](./codex.md), [Antigravity](./antigravity.md), [Cursor](./cursor.md), [other agents](./other-agents.md).
- **Give it the concrete task.** "Find where invoice dates are formatted" gets a better result than "look at dates".
- **Prefer a narrow skill.** The workspace instructions ask agents to prefer narrow, relevant skills over broad ones; do the same. A security review of a diff is `aw-review-security-review`, not a general code review.
- **Chain along phases.** A typical change goes discovery (`aw-workspace-codebase-discovery`), then planning (`aw-workspace-implementation-planning`), then build skills for the stack, then review (`aw-workspace-code-review` or a `aw-review-` lens), then ship (`aw-workspace-release-readiness`). [Your first session](../getting-started/first-session.md) walks through the first steps.
- **Keep small tasks local; brief larger slices.** For work under ~40K tokens (`<= 5` files, `< 200` lines), avoid spawning subagents; for larger or research-heavy work, `aw-workspace-subagent-orchestration` pairs a compact workflow with a copy-pasteable `references/brief-template.md` (read budgets, 300K ceiling, parallel tool calls, `<= 250`-word reports, and `aw-memory handoff --check`).
- **Check the output against the skill.** Each skill ends with an Output section. If the agent skipped a part, ask for it.

## Skills listed by name only

Claude Code lists most skills by name without a description, to save context. They still work: ask for one by name, or run `node scripts/aw-skills.mjs use <stack>` in your project to list a whole stack in full (`use --list` shows the stacks). See [Skill tiers](../concepts/skills-and-naming.md#skill-tiers).

## Search for a skill

Not sure which skill fits? Run `aw-skills find "rate limiting for an api"` (or `node scripts/aw-skills.mjs find "rate limiting for an api"` inside this clone). It searches every skill and reference by keyword and prints the top three with the path to read (`--limit N`, `--type skill|reference`, `--json`). Agents get the same thing from the always-listed `aw-workspace-skill-find` skill across Claude Code, Codex, Antigravity, and Cursor. Use the nouns and verbs a skill would use; the search is lexical, not semantic.

## When no skill fits

Work without one; the engineering rules still apply. If the gap keeps coming up, a new skill can be added to the registry: see [Add a skill](../contributing/add-a-skill.md), or use the `aw-core-skills-developer` skill.
