---
title: "Rules System"
sidebar_position: 6
---

# Rules System

`.aw_rules/rule-manifest.json` is the single source of truth for engineering rules: each rule has an id, a severity (`MUST`/`SHOULD`), the domains it applies to, and a one-sentence statement.

## How rules reach agents

Rules are compiled into the generated instruction files (`AGENTS.md`, `CLAUDE.md`, `AGENT.md`, `.cursor/rules/agentic-workspace.mdc`) by `scripts/sync-instructions.mjs`, so every agent loads them automatically at session start — no explicit rule lookup is required. `scripts/sync-rules.mjs` also regenerates a human-readable digest at `.aw_rules/AGENTS.md`, and its `--check` mode keeps the digest in sync via the pre-commit hook and CI.

Rules that need deeper guidance point at a registered reference by name (for example `workspace:ponytail-simplification-ladder`); references are distributed through the generated `.agents/references/` mirror.

## Domain Coverage

Universal engineering practices plus frontend, backend, API design, mobile, data, infrastructure, security, and QA rules — all in one manifest, grouped by domain in the compiled digest.

## Core Authoring Principles

The universal rules steer agents and developers toward:

- clarity over cleverness
- single responsibility in functions, classes, and modules
- DRY extraction of repeated logic once the pattern is real
- the simplest correct implementation (the Ponytail simplification ladder)

## Local Overrides

Consuming projects can add `.aw_rules.local/` for project-specific rules. Local rules may narrow guidance but should not weaken security, privacy, or test requirements.

`.aw_rules.local/` is a naming convention, not a feature: no script in this workspace reads it, and nothing from it is compiled into the generated instruction files. Put project rules where the project's own agents will load them, for example in that project's `AGENTS.md` or `CLAUDE.md`. See [Customize the template](../guides/customize-the-template.md).

Browse every rule, grouped by domain, in [Engineering rules](../reference/generated/rules.md).
