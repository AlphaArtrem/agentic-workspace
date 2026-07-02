---
name: mobile-core:large-pr-splitter
description: Use when an existing oversized change needs to be split into smaller dependency-ordered review units.
---

# Mobile Core Large PR Splitter

## Goal

Break an already-large diff into reviewable, dependency-aware pieces that can be understood and merged incrementally.

## Workflow

1. Measure the current change.
   Inspect file count, rough size, and the main dependency edges across the diff.
2. Separate foundations from consumers.
   Shared models, contracts, helpers, or infrastructure changes usually need to land before feature consumers.
3. Group by coherent review units.
   Keep files together when separating them would leave a broken build, unclear story, or partial behavior.
4. Prefer user-meaningful slices.
   A split should tell a clear story instead of producing arbitrary file piles.
5. Define merge order and proof.
   Each split unit should have a validation step and an obvious place in the dependency chain.
6. Re-verify each group.
   Confirm every resulting unit can be reviewed and validated on its own.

## Output

Produce a split plan with:

- ordered groups
- file or boundary scope
- dependency rationale
- suggested title per group
- validation step per group

## Guardrails

- Do not split a diff so finely that the story disappears.
- Circular dependencies should stay together unless the code is refactored first.
- If a resulting group is still too large to review, split again before asking for approval.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [sprint-planning-template](../../references/sprint-planning-template.md)
