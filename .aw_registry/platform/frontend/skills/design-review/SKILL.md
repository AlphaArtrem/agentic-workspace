---
name: platform-frontend:design-review
description: Use when reviewing frontend code for design-system alignment, interaction consistency, and implementation fidelity against the intended UI system.
---

# Frontend Design Review

## Goal

Evaluate whether frontend implementation follows the shared design system and preserves intended visual and interaction patterns.

## Workflow

1. Check component usage.
   Confirm shared UI primitives are used where the design system expects them.
2. Review token discipline.
   Look for hardcoded colors, spacing, shadows, or type values that should come from shared tokens.
3. Compare hierarchy and layout.
   Verify that spacing, emphasis, and responsive structure still match the intended design language.
4. Review states and theming.
   Check loading, empty, error, hover, focus, and dark-surface behavior where relevant.
5. Cross-check with frontend and design layers.
   Reuse the generic design-system and review language rather than inventing local one-off rules.
6. Report actionable drift.
   Focus on concrete system and fidelity issues instead of subjective taste notes.

## Output

For each review, include:

- system rule or design source affected
- evidence
- severity
- suggested fix direction

## Guardrails

- Do not block purely on personal preference when the system rule is unclear.
- A design review should explain why the implementation is inconsistent, not just that it looks off.
- System and accessibility regressions outrank minor visual polish tweaks.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [frontend-review-checklist](../../references/frontend-review-checklist.md)
- [accessibility-checklist](../../references/accessibility-checklist.md)
