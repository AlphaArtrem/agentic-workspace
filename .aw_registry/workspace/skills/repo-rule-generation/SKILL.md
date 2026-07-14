---
name: workspace:repo-rule-generation
description: Use when creating, auditing, or refining repository rules — including entries in `.aw_rules/rule-manifest.json` — so rules stay evidence-based, narrow, and enforceable.
---

# Repository Rule Generation

## Goal

Create or review repository rules that reflect real code and real workflow constraints.

## Workflow

1. Collect evidence first.
   Read the relevant code, docs, and existing rules before drafting anything.
2. Define the rule boundary.
   One rule should cover one repeatable expectation or failure mode.
3. Write a clear statement.
   Say what is required, where it applies, and why it matters. For this workspace, add the rule to `.aw_rules/rule-manifest.json` with an id, severity, and domains, then regenerate with `node scripts/sync-rules.mjs`.
4. Prove it with examples.
   Prefer a concrete wrong pattern and a verified right pattern when examples help.
5. Verify every reference.
   Check paths, commands, APIs, and examples against actual repository sources.
6. Remove drift.
   Delete or rewrite rules that describe dead architecture, old tools, or fictional abstractions.

## Output

Produce rules with:

- title
- enforceable statement
- severity (required or recommended)
- scope or affected domains
- verified examples when useful

## Guardrails

- Do not invent packages, commands, or file paths.
- Avoid broad "best practices" that cannot be enforced in review.
- Rules should reduce ambiguity, not create more interpretation work.

## References

- [rule-writing-guidelines](../../../platform/core/references/rule-writing-guidelines.md)
