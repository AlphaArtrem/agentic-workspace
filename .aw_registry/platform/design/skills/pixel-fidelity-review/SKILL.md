---
name: platform-design:pixel-fidelity-review
description: Use when an implementation must be checked closely against a design artifact for layout, spacing, typography, state, and responsive fidelity.
---

# Pixel Fidelity Review

## Goal

Determine whether a built interface matches the intended design closely enough to ship without visual regressions.

## Workflow

1. Define the source of truth.
   Identify the design artifact, prototype, or exported reference that the implementation should match.
2. Compare structure first.
   Check missing blocks, wrong ordering, incorrect grouping, and broken alignment before inspecting tiny measurements.
3. Review measured details.
   Inspect typography, spacing, radius, border, color, and elevation differences that affect visual fidelity.
4. Review states and modes.
   Check hover, focus, empty, loading, error, and dark-surface behavior when the source defines them.
5. Review responsive fidelity.
   Compare how the implementation changes across target breakpoints, not just at desktop size.
6. Record exact drift.
   Note what differs, how much it differs, and whether the change is intentional or a defect.

## Output

Produce a fidelity report with:

- source artifact reviewed
- viewports checked
- blocking mismatches
- minor drift notes
- overall fidelity verdict

## Guardrails

- Do not call work pixel-perfect without comparing against a named source artifact.
- Missing elements matter more than tiny spacing deltas.
- Intentional design-system substitutions should be documented, not silently ignored.

## References

- [design-review-rubric](../../references/design-review-rubric.md)
- [responsive-patterns](../../references/responsive-patterns.md)
- [accessibility-baseline](../../references/accessibility-baseline.md)
