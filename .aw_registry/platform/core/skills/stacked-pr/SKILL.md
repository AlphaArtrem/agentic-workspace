---
name: platform-core:stacked-pr
description: Use when new work should be developed as a sequence of small dependent pull requests instead of one broad branch diff.
---

# Stacked PR

## Goal

Build a feature as a short chain of reviewable changes instead of a single large branch.

## Workflow

1. Decide the stack boundary before coding.
   Name the first slice, the final slice, and the dependency order between them.
2. Keep each change set self-contained.
   Every stack entry should compile, pass its targeted checks, and describe one clear step forward.
3. Commit in dependency order.
   Shared contracts and helpers come before higher-level consumers.
4. Review each layer as if it could merge today.
   Avoid hidden "fix in the next PR" assumptions.
5. Keep the stack visible.
   Record the order, purpose, and verification step for each PR in the chain.
6. Rebase or retarget carefully.
   When the bottom of the stack changes, re-verify the remaining layers rather than assuming they still pass.

## Output

Produce a stack plan with:

- ordered PR titles
- dependency chain
- expected validation for each PR
- merge or landing notes

## Guardrails

- Do not stack unrelated work just to make one branch smaller.
- Keep stack entries narrow enough that reviewers can understand them without reading future diffs.
- If one PR carries most of the complexity, the stack is not decomposed enough.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [task-sizing](../../references/task-sizing.md)
