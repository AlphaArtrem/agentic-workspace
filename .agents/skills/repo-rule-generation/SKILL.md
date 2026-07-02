---
name: workspace:repo-rule-generation
description: Use when creating, auditing, or refining repository rules for developers and coding agents based on real project conventions.
---

# Repository Rule Generation

## Goal

Create small, verifiable rules grounded in actual repository behavior.

## Workflow

1. Start from evidence.
   Read the codebase, docs, and existing rules before writing new guidance.
2. Write only reusable rules.
   Prefer stable engineering patterns over one-off ticket instructions.
3. Keep the rule narrow.
   One rule should describe one enforceable expectation.
4. Use concrete examples.
   Show a wrong pattern and a right pattern when helpful.
5. Connect the rule to a reason.
   Explain the failure mode it prevents.
6. Audit for drift.
   Remove rules that reference dead architecture, old tooling, or assumptions that the repo no longer follows.

## Output

For each rule, provide:

- short title
- required or recommended behavior
- rationale
- scope or affected domains
- optional examples

## Guardrails

- Do not invent APIs, paths, or frameworks that are not present in the repo.
- Keep rules concise enough to be scanned during active work.
- Prefer neutral examples and naming.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../references/ponytail-simplification-ladder.md).