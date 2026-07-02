---
name: workspace:test-planning
description: Use when changes need a deliberate validation strategy across unit, integration, contract, end-to-end, or manual proof layers.
---

# Test Planning

## Goal

Choose the smallest test set that can credibly prove the change is correct.

## Workflow

1. Start from behavior.
   List the observable outcomes that must hold after the change.
2. Pick the right test layer.
   Use unit tests for local logic, integration tests for boundaries, contract tests for interfaces, and end-to-end tests for user-critical flows.
3. Add regression proof for bugs.
   The plan should include a check that would have caught the reported failure before the fix.
4. Cover edges deliberately.
   Include failure cases, empty states, permission checks, and boundary conditions that matter for the feature.
5. Mark gaps honestly.
   If a test layer is unavailable, call out the gap and name the fallback proof.
6. Keep the plan proportional.
   Match validation effort to risk and surface area.

## Output

Provide:

- behaviors to verify
- chosen test layers
- concrete test cases
- manual checks if needed
- known validation gaps

## Guardrails

- Do not confuse coverage with confidence.
- Do not rely on manual testing alone when an automated regression check is feasible.
- Avoid testing implementation details when stable observable behavior is available.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../references/ponytail-simplification-ladder.md).