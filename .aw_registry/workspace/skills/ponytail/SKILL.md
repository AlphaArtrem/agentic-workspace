---
name: workspace:ponytail
description: Use when the task asks for the simplest correct implementation, less abstraction, fewer dependencies, YAGNI, or a smaller diff without sacrificing safety.
---

# Ponytail

## Goal

Implement the simplest correct solution that satisfies the requirement, judged against the [ponytail-simplification-ladder](../../references/ponytail-simplification-ladder.md).

## Workflow

1. Read the code path the change touches before trying to make the diff smaller.
2. Walk the simplification ladder and stop at the first rung that fits.
3. Skip optional layers, config, or extension points with no present need.
4. Choose the smallest correct implementation that stays readable and fits the existing repo.
5. State what was intentionally skipped: abstractions, dependencies, or future-proofing deliberately not added.

## Output

Produce:

- the recommended simple implementation path
- what should be reused instead of written
- which of the ladder's hard boundaries still apply to this change
- a short note on what was intentionally not added

## Guardrails

- The smallest diff in the wrong place is not a win; understand the real code path first.
- The ladder's Hard Boundaries are not simplification targets.
