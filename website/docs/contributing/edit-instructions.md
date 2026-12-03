---
title: Edit the agent instructions
description: Change the canonical agent instructions and regenerate AGENTS.md, CLAUDE.md, AGENT.md, and the Cursor rule.
sidebar_position: 5
keywords: [agent instructions, agent-workspace.md, AGENTS.md, CLAUDE.md, AGENT.md, cursor rule, sync-instructions]
---

# Edit the agent instructions

Instruction files are generated from two canonical files plus the rule manifest: `agent-workspace.md` (this workspace only: contract, sources, working style, validation, release procedure) and `global.md` (cross-project: Project Context, Answer Shape, Skills And Agents), followed by the compiled engineering rules.

| Generated file | Read by | Linked to |
| --- | --- | --- |
| `AGENTS.md` | Codex and other agents that read `AGENTS.md` | `~/.codex/AGENTS.md` |
| `CLAUDE.md` | Claude Code | `~/.claude/CLAUDE.md` |
| `AGENT.md` | Agents that look for the singular name | none |
| `.cursor/rules/agentic-workspace.mdc` | Cursor, inside this repository (`alwaysApply: true`) | none |

All four are gitignored. Each starts with a header saying it is generated and must not be edited.

## What loads where

| Where | What | Size |
| --- | --- | --- |
| Every project, every session | `~/.claude/CLAUDE.md` (from `.agents/global/CLAUDE.md`): `global.md` plus Always, Never, and Security rules | under 4,300 bytes (about 1k tokens), enforced |
| Only when matching files are touched (Claude Code) | `~/.claude/rules/aw-<domain>.md`: backend, API design, frontend, mobile, data, infrastructure, QA rules | per domain |
| Codex and other agents | `~/.codex/AGENTS.md` (from `.agents/global/AGENTS.md`): `global.md` plus every rule, since Codex has no path-scoped rules | under 7,000 bytes, enforced |
| This repository only | `AGENTS.md`, `CLAUDE.md`, `AGENT.md`, the Cursor rule: both sources plus the full digest | full |

Which files a domain loads for is the manifest's `domainPaths` map (glob lists per domain, for example `frontend` for `**/*.{tsx,jsx,vue,svelte,css,scss,html}`). A domain with no entry loads globally. Always, Never, and Security have none. The `.agents/global/` and `.agents/rules/` outputs are gitignored.

`global.md` names commands by their short name (`aw-memory`) and gives the installed fallback `~/.agents/bin/aw-memory`, because a Claude Code session does not always inherit the PATH line from your shell profile.

## Change the instructions

1. Edit `agent-workspace.md` (Workspace Contract, Rules And Sources, Working Style, Validation, Releasing A Change) for this workspace, or `global.md` (Project Context, Answer Shape, Skills And Agents) for every project. Keep them short: `global.md` is loaded in every session on the machine and the generator fails if the global `CLAUDE.md` passes 4,300 bytes. It sits at about 4,297 bytes now, so a new line needs an equal trim, or a cap raise in `MAX_GLOBAL_CLAUDE_BYTES` (`scripts/sync-instructions.mjs`) with the reason in the changelog. Put long guidance in a reference or a skill and point to it. Two pull requests that each fit can overflow together, so update a `global.md` branch with the latest `main` and let CI run again before merging.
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
   node --test scripts/aw-skills.test.mjs scripts/global-instructions.test.mjs
   node scripts/sync-skills.mjs --check
   node scripts/sync-docs.mjs --check
   ```

Because the installer links the user-level files to the generated ones, the change reaches your own agents as soon as `sync-instructions` runs; new sessions pick it up. Other people get it after they pull and rerun the installer or `sync-instructions`.

`node scripts/sync-instructions.mjs --check` fails when any generated instruction file or rules file is stale. The workspace tests also verify that every generated instruction file contains the compiled rules digest.

## What goes where

| You want to | Edit |
| --- | --- |
| Change how agents behave in every project (answer format, memory use) | `global.md`, only if every session in every project needs it; it is capped at 4,300 bytes |
| Add guidance too long for `global.md` | A skill or reference, with a one-line pointer in `global.md`; or raise the cap in its own reviewed change |
| Record a fact about one project | That project's AW memory (`aw-memory record`), not an instruction file and not Claude Code's auto memory |
| Make agents use a skill for a kind of work without being asked | The skill's `tier` (`core`) and description, plus a routing line in `global.md` under Skills And Agents |
| Change this workspace's own contract or validation steps | `agent-workspace.md` |
| Change how a tested change is released (pull request, review, install here, changelog) | `agent-workspace.md` under Releasing A Change, and [Release procedure](./release-procedure.md) |
| Change which files trigger a domain's rules | `domainPaths` in `.aw_rules/rule-manifest.json` |
| Add a checkable engineering rule | `.aw_rules/rule-manifest.json`; see [Add a rule](./add-a-rule.md) |
| Add a step-by-step workflow agents load on demand | A skill; see [Add a skill](./add-a-skill.md) |
| Add rules for one consuming project | That project's own `AGENTS.md` or `CLAUDE.md`; see [Customize the template](../guides/customize-the-template.md) |

The instructions, like everything in this template, must stay project-neutral: the neutrality scan covers the canonical file.

## Codex user directory

When `CODEX_HOME` is set, the installers and uninstallers use it for Codex hooks, the instruction link, and role copies. Keep the same setting across install and uninstall.

## Subagents

The `scout`, `runner`, `implementer`, and `advisor` (Opus, for hard judgement from a Sonnet main session) subagent definitions live in `.aw_registry/workspace/agents/`. Edit them there and run `node scripts/sync-instructions.mjs`, which mirrors them to `.agents/agents/` (gitignored). The installer links each file into `~/.claude/agents`; your own agents in that folder are never replaced.

The same sync writes a Codex role for each agent into `.agents/codex-agents/<name>.toml`. The installer copies these files into `~/.codex/agents/`, where Codex loads them. An update refreshes the installed copies. Each role keeps the agent's name, description, effort, and instructions. Its model follows the Claude tier in `CODEX_MODEL_BY_CLAUDE_MODEL` in `scripts/sync-instructions.mjs`.

| Claude `model` | Codex model |
| --- | --- |
| `fable` | `gpt-6.2-astra` |
| `opus`, `sonnet` | `gpt-6.2-sol` |
| `haiku` | `gpt-6-luna` |

An agent's `codexSandbox` frontmatter key (`read-only` or `workspace-write`) sets its Codex sandbox; `scout` uses `read-only`. Without it, an agent that can run shell commands or edit files gets `workspace-write`, the same reach it has in Claude Code, and any other gets `read-only`. Claude Code ignores the key. A new Claude tier fails the sync until it is added to the map.
