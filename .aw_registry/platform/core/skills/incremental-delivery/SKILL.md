---
name: platform-core:incremental-delivery
description: Use when a large change must be decomposed into small, independently verifiable delivery slices.
---

# Incremental Delivery

## Goal

Break broad work into slices that can land safely without depending on unshipped follow-up.

## Workflow

1. Start from user-visible or operator-visible outcomes.
   Prefer end-to-end slices over layer-by-layer batching.
2. Find the thinnest viable first slice.
   The first increment should prove the path, not finish the whole feature.
3. Order dependencies explicitly.
   Schema, contract, and shared helper changes should land before slices that consume them.
4. Pair each slice with proof.
   Every increment needs a test command, review checkpoint, or runtime signal that confirms it is complete.
5. Keep rollback simple.
   A slice should be removable or reversible without untangling unrelated work.
6. Stop when a slice becomes fuzzy.
   Split again if the acceptance boundary or ownership is unclear.

## Output

Produce an ordered slice plan with:

- slice goal
- file or boundary scope
- dependency notes
- verification step
- intended save point or merge boundary

## Guardrails

- Avoid "foundation only" slices with no meaningful verification target.
- Do not separate tests from the code they validate.
- If one slice changes too many concerns, it is not a slice yet.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [task-sizing](../../references/task-sizing.md)
- [plan-templates](../../references/plan-templates.md)
