---
name: workspace:ponytail
description: Use when the task asks for the simplest correct implementation, less abstraction, fewer dependencies, YAGNI, or a smaller diff without sacrificing safety.
---

# Ponytail

## Goal

Bias implementation toward the simplest correct solution that satisfies the requirement and preserves important safety boundaries.

## Workflow

1. Understand the real change surface first.
   Read the code path the change touches before trying to make the diff smaller.
2. Check the simplification ladder.
   Prefer reuse, standard library, native platform features, and existing dependencies before new code or abstraction.
3. Question speculative scope.
   Skip optional layers, config, or extension points when there is no real present need.
4. Keep the implementation honest.
   Choose the smallest correct implementation that remains readable and fits the existing repo.
5. Preserve the required rigor.
   Keep validation, security controls, compatibility, accessibility, and behavior checks that the task or domain requires.
6. State what was intentionally skipped.
   Call out abstractions, dependencies, or future-proofing that were deliberately not added.

## Output

Produce:

- the recommended simple implementation path
- what should be reused or avoided
- any safety or rigor constraints that still must remain
- a short note on what was intentionally not added

## Guardrails

- Do not use simplicity as a reason to skip trust-boundary validation, authorization, migrations, rollback planning, observability, accessibility, or non-trivial behavior checks.
- The smallest diff in the wrong place is not a Ponytail win; understand the real code path first.
- Use the full ladder and examples in [ponytail-simplification-ladder](../../references/ponytail-simplification-ladder.md).
