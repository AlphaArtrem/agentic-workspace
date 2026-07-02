---
name: mobile-core:stacked-pr
description: Use when developing work as a sequence of small dependent pull requests instead of one broad branch diff.
---

# Mobile Core Stacked PR

## Goal

Organize new work as a short chain of reviewable changes that can merge safely in order.

## Workflow

1. Define the stack before coding.
   Name the first slice, later slices, and the dependency path between them.
2. Keep each change self-contained.
   Every stack entry should build, validate, and explain one meaningful step.
3. Commit in dependency order.
   Shared contracts, models, and foundations come before higher-level integrations.
4. Review every layer as mergeable.
   Avoid “fix in the next PR” assumptions for the current stack entry.
5. Keep the stack visible.
   Document titles, validation steps, and merge order for the full chain.
6. Re-verify after rebases or retargeting.
   When the bottom changes, the rest of the stack must be rechecked explicitly.

## Output

Produce a stack plan with:

- ordered PR titles
- dependency chain
- validation for each PR
- merge or landing notes

## Guardrails

- Do not stack unrelated work only to shrink PR size.
- Each PR should remain understandable without reading future layers first.
- If one PR still contains most of the complexity, the stack is not decomposed enough.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [sprint-planning-template](../../references/sprint-planning-template.md)
