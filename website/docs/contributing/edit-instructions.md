---
title: Edit the agent instructions
description: Change the canonical agent instructions and regenerate AGENTS.md, CLAUDE.md, AGENT.md, and the Cursor rule.
sidebar_position: 5
keywords: [agent instructions, agent-workspace.md, AGENTS.md, CLAUDE.md, AGENT.md, cursor rule, sync-instructions]
---

# Edit the agent instructions

Every agent's instruction file is generated from one canonical file, `.aw_registry/workspace/instructions/agent-workspace.md`, followed by the compiled engineering rules.

| Generated file | Read by | Linked to |
| --- | --- | --- |
| `AGENTS.md` | Codex and other agents that read `AGENTS.md` | `~/.codex/AGENTS.md` |
| `CLAUDE.md` | Claude Code | `~/.claude/CLAUDE.md` |
| `AGENT.md` | Agents that look for the singular name | none |
| `.cursor/rules/agentic-workspace.mdc` | Cursor, inside this repository (`alwaysApply: true`) | none |

All four are gitignored. Each starts with a header saying it is generated and must not be edited.

## Change the instructions

1. Edit `.aw_registry/workspace/instructions/agent-workspace.md`. Keep its sections (Workspace Contract, Rules And Sources, Skill Usage, Working Style, Project Context, Answer Shape, Validation) short: agents load the whole file at the start of every session, together with the rules digest. Put long guidance in a reference or a skill and point to it.
2. Regenerate the instruction files, the mirror (the file is also a registered reference, copied to `.agents/references/`), and its catalog page:

   ```bash
   node scripts/sync-instructions.mjs
   node scripts/sync-skills.mjs
   node scripts/sync-docs.mjs
   ```

3. Validate:

   ```bash
   node --test scripts/generic-workspace.test.mjs
   node --test scripts/installer-setup.test.mjs
   node scripts/sync-skills.mjs --check
   node scripts/sync-docs.mjs --check
   ```

Because the installer links the user-level files to the generated ones, the change reaches your own agents as soon as `sync-instructions` runs; new sessions pick it up. Other people get it after they pull and rerun the installer or `sync-instructions`.

`sync-instructions` has no `--check` mode, because its outputs are not committed. The workspace tests verify that every generated instruction file contains the compiled rules digest, and the installer tests check that the canonical source exists.

## What goes where

| You want to | Edit |
| --- | --- |
| Change how agents behave in every session (tone, answer format, workflow expectations) | `agent-workspace.md` |
| Add a checkable engineering rule | `.aw_rules/rule-manifest.json`; see [Add a rule](./add-a-rule.md) |
| Add a step-by-step workflow agents load on demand | A skill; see [Add a skill](./add-a-skill.md) |
| Add rules for one consuming project | That project's own `AGENTS.md` or `CLAUDE.md`; see [Customize the template](../guides/customize-the-template.md) |

The instructions, like everything in this template, must stay project-neutral: the neutrality scan covers the canonical file.
