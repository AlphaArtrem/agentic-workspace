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

## Comparison Method

- Use the same content, viewport, density, theme, and state as the source artifact where possible.
- Compare first-viewport structure before measurement detail. Missing blocks, wrong ordering, and broken alignment are higher severity than small deltas.
- Measure visible drift in spacing, typography, radius, border, color, elevation, icon size, and image crop when it affects perceived quality or usability.
- Check state fidelity for hover, focus, active, disabled, selected, loading, empty, error, and validation messages.
- Review responsive transitions at the breakpoints the product supports, including the smallest supported width and large desktop.
- Separate intentional design-system substitutions from implementation misses and state whether the substitution is acceptable.

## Report Severity

- Blocker: missing content, broken layout, unreadable text, inaccessible contrast, or state that prevents task completion.
- Major: visible hierarchy, spacing, typography, or responsive drift that makes the implementation feel unlike the source.
- Minor: small token or spacing differences that do not change comprehension or interaction quality.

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

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [design-review-rubric](../../references/design-review-rubric.md)
- [responsive-patterns](../../references/responsive-patterns.md)
- [accessibility-baseline](../../references/accessibility-baseline.md)
