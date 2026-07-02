---
name: workspace:docs-update
description: Use when a code or workflow change should also update documentation, examples, onboarding, or operational notes.
---

# Documentation Update

## Goal

Keep docs aligned with the code and workflows people actually use.

## Workflow

1. Identify the changed contract.
   Look for API shape changes, new setup steps, changed commands, new failure modes, or updated screenshots and examples.
2. Find the right doc surface.
   Prefer the closest user-facing or maintainer-facing document instead of adding duplicate notes elsewhere.
3. Update examples along with prose.
   Commands, paths, and config examples should remain executable or obviously adaptable.
4. Remove stale guidance.
   Delete outdated behavior instead of layering new instructions on top of it.
5. Verify the doc path.
   Make sure readers can still find the updated information from the normal entry points.

## Output

Document:

- what changed
- which docs were updated
- what readers should do differently now

## Guardrails

- Do not leave behavior changes undocumented when the repo exposes them publicly.
- Prefer short, concrete updates over long explanatory rewrites.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../references/ponytail-simplification-ladder.md).