---
name: platform-core:large-pr-splitter
description: Use when an existing oversized diff or pull request must be split into smaller dependency-ordered review units.
---

# Large PR Splitter

## Goal

Turn one review-hostile change set into a sequence of smaller, independently understandable diffs.

## Workflow

1. Measure the current diff.
   Inspect files changed, rough size, and the strongest dependency edges.
2. Separate foundational changes from consumers.
   Shared types, contracts, helpers, or migrations usually need to land first.
3. Group by buildable units.
   Keep files together when separating them would leave broken imports, invalid tests, or partial behavior.
4. Prefer vertical review groups.
   A slice should tell one coherent story rather than one technical layer.
5. Define merge order and reviewer expectations.
   Make the dependency chain obvious before rewriting branches.
6. Re-verify each split group.
   Confirm every new diff has focused validation and does not rely on future groups.

## Output

Produce a split plan with:

- ordered groups
- file lists or scope boundaries
- dependency rationale
- expected title or summary per group
- verification command per group

## Guardrails

- Do not split a diff into isolated file piles with no semantic story.
- Keep circular dependencies in the same review unit unless the code is refactored first.
- If a group is still too large to review, split it again before asking for approval.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [task-sizing](../../references/task-sizing.md)
