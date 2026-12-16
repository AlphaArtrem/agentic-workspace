---
title: Skills and naming
description: What a skill is, how its aw-<category>-<slug> name is built, and what categories, phases, and statuses mean.
sidebar_position: 5
---

# Skills and naming

## What a skill is

A skill is a folder with a `SKILL.md` file: YAML front matter with a `name` and a `description`, then a Markdown workflow (typically Goal, Workflow, Output, Guardrails). This is the Agent Skills format that Claude Code, Codex, Antigravity, and Cursor all read. An agent sees each skill's name and description up front and loads the full file only when it uses the skill, so a large catalog costs little context.

A **reference** is supporting material a skill links to, such as a checklist or a pattern library. References are plain Markdown files; agents read them when a skill points at them.

## Two names for every skill

Every skill has a canonical name and a mirror name.

| | Canonical name | Mirror name (what you type) |
| --- | --- | --- |
| Example | `workspace:codebase-discovery` | `aw-workspace-codebase-discovery` |
| Where | `name` in `.aw_registry/registry.json` | Folder name in `.agents/skills/`, and the `name:` in the mirrored `SKILL.md` |
| Form | `<domain>:<slug>` | `aw-<category>-<slug>` |

The mirror name is what appears in your agent's skill picker and what you type to invoke a skill. Canonical names stay namespaced by domain so the registry can organize files by subtree.

### How the mirror name is built

`scripts/lib/registry.mjs` builds each name from three parts:

1. **`aw`**, the workspace prefix. Typing `aw-` in a skill picker shows every workspace skill and nothing else.
2. **The category**, derived from the entry's `domain` field (not its path). Typing `aw-review-` narrows the picker to one category.
3. **The slug**: the name of the folder that holds `SKILL.md`, unless the entry sets `mirrorSlug`.

`mirrorSlug` replaces only the slug. It exists to remove stutter and to break collisions inside one category. For example, `mobile-core-flutter:flutter-unit-tests` would become `aw-flutter-flutter-unit-tests`, so its `mirrorSlug` is `unit-tests` and the mirror name is `aw-flutter-unit-tests`. Each domain maps to a distinct category, so two domains can never produce the same mirror name, and the sync fails on a duplicate.

## Categories

| Category | Prefix | Domain | Covers |
| --- | --- | --- | --- |
| workspace | `aw-workspace-` | `workspace` | Everyday engineering workflows: onboarding, discovery, planning, review, release, project memory |
| core | `aw-core-` | `platform-core` | Architecture, specs, incremental delivery, incident reports, skill authoring |
| frontend | `aw-frontend-` | `platform-frontend` | Web frontend patterns, testing, accessibility, security |
| services | `aw-services-` | `platform-services` | Backend services, APIs, workers, multi-tenancy, resilience |
| review | `aw-review-` | `platform-review` | Findings-oriented review lenses and merge readiness |
| design | `aw-design-` | `platform-design` | Design systems, typography, layout, design fidelity |
| sdet | `aw-sdet-` | `platform-sdet` | Test strategy, scenarios, quality gates, performance testing |
| data | `aw-data-` | `platform-data` | Data modeling, queries, indexing, migrations |
| flutter | `aw-flutter-` | `mobile-core-flutter` | Flutter app engineering patterns and tests |
| mobile-quality | `aw-mobile-quality-` | `mobile-core-quality` | Mobile QA data and validation checklists |
| product | `aw-product-` | `mobile-core-product` | Engineering-adjacent product planning: PRDs, stories, pre-mortems |

The skill counts per category are in `.agents/skills/README.md` (generated) and in the [Catalog](../catalog/skills/index.md).

## Skill tiers

Claude Code lists every skill's name and description in each session. To keep that listing small, each skill has a tier:

| Tier | Listed as | Which skills |
| --- | --- | --- |
| `core` | name and description | Ten everyday workspace skills: code review, debugging triage, implementation planning, codebase discovery, docs update, project memory boot and capture, ponytail, skill find, and subagent orchestration. |
| `stack` | name only | Skills tied to a technology area (stack): flutter, frontend, services, data, design, qa, product, review. |
| `rare` | name only | Everything else, such as most workspace and platform-core skills. |

Claude Code also ships bundled skills. `aw-skills apply` lists seven of them name-only (`claude-api`, `dataviz`, `loop`, `plugin-authoring`, `run`, `schedule`, `workflow-authoring`), because their long descriptions cost about 1.3k tokens per session (the listing went from 8,655 to 4,402 characters). They still run when you call them or when a request triggers them. It sets an entry only for a skill you have no `skillOverrides` entry for, so a value you chose is kept, and it records what it added in `~/.claude/aw-added-settings.json`. `aw-skills apply --user --remove`, which the uninstallers run, deletes only entries that still hold the value AW wrote. `skillListingBudgetFraction` is left alone: no single value protects the `aw-*` skills on both 200k and 1M context windows.

An agent picks a skill on its own only when it can see what the skill is for, so a skill agents should choose without being asked belongs in `core`, with a description that says when to use it and when not to. Deprecated skills are hidden. A name-only skill can still be found and loaded by the agent, and you can still invoke it by name. The tier comes from the registry `tier` and `stacks` fields, or from the skill's domain when they are absent. `node scripts/sync-skills.mjs` writes the result to `.agents/skill-overrides.json`, and the installer merges it into your Claude Code user settings as `skillOverrides`.

### Subagent roles

When a change needs research, spans more than five files, or changes roughly 200 lines, the orchestration skill assigns research to `scout`, test evidence to `runner`, and file-owned changes to `implementer` (with `advisor` available for hard judgement calls). Claude Code, Codex, and Antigravity use the same division of work. Agents use their harness to start and resume the roles.

### Routing nudge for big tasks

Instruction text alone does not reliably make an agent load `aw-workspace-subagent-orchestration`: agents start working and never stop to check the rule. So the installer also adds a small hook (`PostToolBatch` in Claude Code, `PostToolUse` + `PostInvocation` under `"aw-skill-nudge"` in Antigravity, `PostToolUse` in Codex, `postToolUse` in Cursor and Copilot CLI) that watches what the agent actually does in the main session, per prompt, and adds one short line to its context the first time a task crosses one of these lines:

| Signal | Fires when |
| --- | --- |
| Research first | the agent made 12 or more reads and searches before its first edit (distinct files read, plus Grep, Glob and read-only shell commands such as `grep`, `cat` or `git log`) |
| Wide | it has edited 6 or more files |
| Deep | it has changed about 200 lines or more, even in one file |

Codex, Cursor and Copilot CLI call the hook once per tool (Claude Code calls it once per batch), which costs about 55 ms per call. A task there is one Codex turn (`turn_id`), one Cursor generation, or one Copilot prompt. Copilot sends no turn id on a tool call, so a second hook on its `userPromptSubmitted` event counts prompts and each count starts a fresh task. Patch edits (`apply_patch` in Codex and Copilot) count each file in the patch and its added lines.

The line tells the agent to load the skill and follow its fit check, or to say why the task does not need it. The research signal fires at the first edit, before the work is built. The wide and deep signals can only fire once the work is under way, often near its end, so they mostly bring the skill's review and test steps. It fires at most once per prompt, never after the skill is loaded, never after a subagent is invoked in Antigravity, never for subagents' own tool calls, and never for questions that only read. When a subagent call includes `agent_id` (`PostToolBatch` in Claude Code, or `PostInvocation` in Antigravity), the hook skips main-session routing and instead checks the trailing `256 KiB` of the subagent transcript (`packages/mnema/lib/memory/context-usage.mjs`), emitting a one-time `<=200`-character wrap-up checkpoint reminder at `80,000` tokens (`subagent-*.json`, written only when fired, failing open on unreadable transcripts or unwritable state). Live Antigravity subagents omit `agent_id` on `PostToolUse`/`PostInvocation` (and `PreInvocation` skips wrapper-only subagent prompts), so they rely on the `80K` ceiling in the subagent brief unless `agent_id` is supplied. It prints nothing on every other batch, so it adds no tokens to simple tasks. Counts are kept in `~/.cache/aw-skills/nudge/` (file paths and numbers only, never file contents) and pruned after 7 days. Set `AW_SKILLS_NUDGE=off` to silence it, or remove it with `node scripts/aw-skills.mjs hooks uninstall --user` (add `--target antigravity` for Antigravity). Codex and Cursor have no equivalent post-tool hook event.

A second, separate mechanism covers swarms. Swarms in any app are meant to run through `aw-memory swarm run`, not the app's own workflow or sub-agent tool, because only `aw-memory swarm` shows on `aw-memory board`, isolates writers in worktrees and gets every commit a critic from another model family. The global instructions say so. In Claude Code the nudge hook also sends one line the first time a task calls the native `Workflow` tool (once per prompt, separate from the research, wide and deep line). On top of that, the same `aw-skills hooks install` adds a `PreToolUse` block hook (`scripts/swarm-block-hook.mjs`, marker `AW_SWARM_BLOCK_HOOK`) that refuses the native tool and tells the agent to write a plan and run `aw-memory swarm run --plan <file>`:

| App | Blocked tool | How the hook reaches it |
|---|---|---|
| Claude Code | `Workflow` | `hooks.PreToolUse` in `~/.claude/settings.json` |
| Codex | `spawn_agent` (reported as `collaborationspawn_agent`) | `PreToolUse` in `$CODEX_HOME/hooks.json`; exit `2` with the reason on stderr. Codex asks you once to review a new user-level hook in `/hooks` |
| Cursor | `Task` | `preToolUse` in `~/.cursor/hooks.json` |
| Copilot CLI | `task` | `preToolUse` in `~/.copilot/hooks/aw-hooks.json` (Copilot needs a trusted folder for repo hooks; this one is user-level) |
| OpenCode | `subagent` | The plugin `~/.config/opencode/plugins/aw-swarm-block/`, which throws before the tool runs |
| Antigravity | `invoke_subagent` | The `"aw-swarm-block"` bundle in `~/.gemini/config/hooks.json` |

One bounded helper is not a swarm: a spawn that names `scout`, `runner`, `implementer` or `advisor` passes in every app except Claude Code, where `Workflow` has no single-helper form. Any other spawn is denied. Antigravity's `swarm` and `run_workflow` tools are not blocked, because no live call was seen and an allow-with-reason message is not shown to the model there; they rely on the global rule. The hook fails open: a missing script, a crash or unreadable input allows the call. To use a native tool anyway, set `AW_SWARM_ALLOW_NATIVE=1` before starting the app, or create the file `~/.cache/aw-skills/allow-native-swarm` (that works for apps whose plugin cannot see your shell environment).

Four commands manage skills (`node scripts/aw-skills.mjs ...`):

- `report [--project <dir>] [--settings <file>] [--json]` estimates the listing size (characters and about chars/4 tokens) with everything on, and with your user, project, and project-local `skillOverrides` applied (local wins).
- `apply --user [--target claude|antigravity] [--settings <file>] [--dry-run] [--remove]` merges the generated overrides into `~/.claude/settings.json` (default `--target claude`) or registers `<clone>/.agents/skills` in `~/.gemini/config/skills.json` (`--target antigravity`, preserving `inherits` and your own `entries`). It writes `<file>.aw-backup-<timestamp>` before any change, changes nothing when already current, and refuses to touch a file that is not valid JSON. `--remove` deletes only what AW added.
- `hooks install|uninstall|status --user [--target claude|antigravity|codex|cursor|copilot|opencode] [--settings <file>] [--dry-run] [--json]` adds, removes, or reports the routing nudge hook and the native-swarm block in `~/.claude/settings.json`, `~/.gemini/config/hooks.json`, `$CODEX_HOME/hooks.json`, `~/.cursor/hooks.json` or `~/.copilot/hooks/aw-hooks.json` (for `opencode`, the `aw-swarm-block` plugin directory, which `--settings` may name), with the same backup and safety rules as `apply`; other hooks and bundles, including `aw-memory`, stay.
- `use <stack...> [--project <dir>]` turns every skill in the stacks fully on in the project's `.claude/settings.local.json`. `use --list` shows stacks with skill counts and `use --clear` removes the `aw-*` entries from that file.

## Phases

Each skill lists one or more task phases in the registry's `phases` field. Phases answer "what am I doing right now?", which a name prefix cannot express:

| Phase | Meaning |
| --- | --- |
| `plan` | Deciding what and how, before the code exists |
| `build` | Writing or changing code |
| `review` | Evaluating existing work against a standard |
| `ship` | Merging, releasing, communicating |
| `operate` | Running the system after release |

Browse skills by phase in the [Catalog](../catalog/skills/phases/index.md) or in the "By phase" section of `.agents/skills/README.md`.

## Status

| Status | Meaning |
| --- | --- |
| `stable` | Ready for everyday use. |
| `experimental` | Usable, but its workflow or the tooling behind it may still change. Catalog pages show an "Experimental" callout. The project memory skills are experimental. |
| `deprecated` | Kept for compatibility. The entry must name a `replacement`, and its catalog page links to it. |

The registry fields behind all of this (`name`, `type`, `path`, `description`, `domain`, `phases`, `status`, `reviewedAt`, `mirrorSlug`, `replacement`) are described in [Agent Registry](./registry.md).
