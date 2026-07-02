---
name: platform-core:aw-rules
description: Use when creating, auditing, or refining `.aw_rules` guidance so rules stay evidence-based, narrow, and enforceable.
---

# AW Rules

## Goal

Create or review repository rules that reflect real code and real workflow constraints.

## Workflow

1. Start from evidence.
   Read the relevant code, docs, and existing rules before drafting anything.
2. Define the rule boundary.
   One rule should cover one repeatable expectation or failure mode.
3. Write a clear statement.
   Say what is required, where it applies, and why it matters.
4. Prove it with examples.
   Prefer a concrete wrong pattern and a verified right pattern when examples help.
5. Verify every reference.
   Check paths, commands, APIs, and examples against actual repository sources.
6. Remove drift.
   Delete or rewrite rules that describe dead architecture, old tools, or fictional abstractions.

## Output

For each rule, provide:

- title
- enforceable statement
- rationale
- scope
- verified examples when useful

## Guardrails

- Do not invent packages, commands, or file paths.
- Avoid broad "best practices" that cannot be enforced in review.
- Rules should reduce ambiguity, not create more interpretation work.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [rule-writing-guidelines](../../references/rule-writing-guidelines.md)
