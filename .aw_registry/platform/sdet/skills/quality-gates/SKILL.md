---
name: platform-sdet:quality-gates
description: Use when defining or reviewing quality gates so automated checks, exceptions, and enforcement stay clear and generic.
---

# Quality Gates

## Goal

Set explicit go or no-go checks that keep engineering quality visible and enforceable.

## Workflow

1. Define the protected risk.
   Name the defect class or regression the gate is meant to stop.
2. Choose the enforcement point.
   Decide whether the check belongs in pre-commit, CI, deployment, release, or manual review.
3. Make the gate measurable.
   A gate needs a concrete threshold, pass condition, or required artifact.
4. Keep exceptions explicit.
   If exceptions are allowed, require owner, scope, rationale, and expiration rather than silent bypasses.
5. Distinguish blocking from advisory gates.
   Not every useful signal should fail the pipeline.
6. Revisit stale gates.
   Remove or tighten checks based on real defect history and maintenance cost.

## Output

For each gate, define:

- protected risk
- enforcement point
- pass or fail criteria
- owner or review path
- exception policy if any

## Guardrails

- Avoid gates that are expensive but weakly tied to real risk.
- Do not rely on undocumented tribal knowledge to interpret a failing gate.
- Exceptions should be time-bounded and visible.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [quality-gate-baseline](../../references/quality-gate-baseline.md)
