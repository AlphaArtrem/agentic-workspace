---
title: Glossary
description: Short definitions of the terms used across the workspace and its project memory tooling.
sidebar_position: 9
---

# Glossary

## Workspace terms

### Canonical source

A file you edit by hand and commit: `.aw_registry/registry.json` and the skill and reference files it lists, `.aw_registry/workspace/instructions/agent-workspace.md`, and `.aw_rules/rule-manifest.json`. Everything agents read is generated from these. See [Architecture](./architecture.md).

### Generated output

A file a sync script writes from canonical sources. Most are gitignored (`AGENTS.md`, `CLAUDE.md`, `AGENT.md`, `.cursor/rules/agentic-workspace.mdc`, `.agents/`, the docs catalog); `.aw_rules/AGENTS.md` is the committed exception. Never edit one by hand.

### Registry

`.aw_registry/registry.json`, the list of every skill and reference with its path, description, domain, phases, and status. It is the source of truth for the catalog. See [Agent Registry](./registry.md).

### Skill

A reusable workflow an agent can follow, stored as a folder with a `SKILL.md` file. See [Skills and naming](./skills-and-naming.md).

### Reference

Supporting Markdown material, such as a checklist or template, that skills and rules link to.

### Mirror

The generated `.agents/skills/` and `.agents/references/` folders: flat copies of the registered skills and references, renamed for tool pickers. The installer links them into your home directory.

### Mirror slug

A skill's name in the mirror and in your agent, `aw-<category>-<slug>`, for example `aw-workspace-code-review`. Also the name of the registry field `mirrorSlug`, which overrides only the `<slug>` part.

### Domain

The registry field that says which family an entry belongs to, such as `platform-review` or `mobile-core-flutter`. It determines the category.

### Category

The short form of a domain used in mirror slugs, such as `review` or `flutter`. There are eleven.

### Phase

The task stage a skill serves: `plan`, `build`, `review`, `ship`, or `operate`. A skill can have several.

### Status

Whether an entry is `stable`, `experimental`, or `deprecated`.

### Rule

One engineering rule in `.aw_rules/rule-manifest.json`, with an id, a severity (`MUST` or `SHOULD`), the domains it applies to, and a one-sentence statement. See [Rules system](./rules-system.md).

### Instruction files

`AGENTS.md`, `CLAUDE.md`, `AGENT.md`, and `.cursor/rules/agentic-workspace.mdc`: the canonical instructions plus the compiled rules, written for each tool's file name.

### Harness

The coding agent application that runs the model and loads skills and instructions, such as Claude Code, Codex, or Cursor.

## Project memory terms

These come from the optional [project memory](../project-memory/project-memory-adoption.md) tooling (`scripts/aw-memory.mjs`), which keeps a project's durable learning under `.aw/memory/` in that project.

### Record

One typed, cited statement about a project, such as a decision, a trap, a failed approach, or a script. Every record has evidence, a status, and a review state.

### Ledger

The append-only file of reviewed records, `.aw/memory/events.jsonl`. Changes are new records, never edits in place.

### Candidate

A record that has been proposed (by an agent, a human, or an importer) but not reviewed. Candidates wait in the review queue, `.aw/memory/inbox.jsonl`, and never drive guards or boot context.

### Review

Accepting, editing, merging, superseding, or rejecting candidates with `aw-memory review`. Only accepted records count as memory.

### Projection

A Markdown file generated from accepted records into `.aw/memory/projections/`, such as `current-state.md` or `traps.md`. The same sections can be embedded in hand-written docs as generated blocks.

### Boot context

The short, task-ranked summary of accepted memory an agent reads at the start of a session, from `aw-memory boot --task "<task>"` or the session-start hook.

### Guard

`aw-memory guard`, which checks one proposed command or file path against the project's policy (`.aw/memory/policy.yaml`) and accepted records before it runs, and answers `allow`, `warn`, `needs_review`, `needs_human`, or `block`.

### Freshness

Whether an accepted record's evidence still matches its source. `aw-memory freshness check` classifies each cited file, test, or commit as `fresh`, `moved`, `changed`, or `gone`, and records the result in `.aw/memory/freshness.jsonl`.

### Session close

`aw-memory close-session`, which turns what a working session learned into candidates for review.
