---
name: mobile-core-quality:mobile-validation-checklist
description: Use when reviewing mobile QA coverage so core app behaviors, device conditions, and release confidence checks are all visible.
---

# Mobile Validation Checklist

## Goal

Provide a compact validation pass for mobile releases or feature checks that complements deeper SDET coverage without duplicating it.

## Workflow

1. Confirm the validation scope.
   Identify the feature, release candidate, or bug fix being checked and the devices or OS ranges that matter.
2. Review core functional coverage.
   Check the primary happy path, error behavior, and any critical business or navigation flow touched by the change.
3. Review mobile-specific conditions.
   Include permissions, network changes, backgrounding, deep links, notifications, orientation, and low-connectivity behavior when relevant.
4. Check UI and accessibility basics.
   Verify readability, tap targets, semantics, and major responsive or device-size issues.
5. Verify data and environment needs.
   Ensure the correct accounts, feature flags, test data, and backend assumptions are known.
6. Classify the outcome.
   State what is covered, what remains unproven, and what blocks or conditions remain before release.

## Output

Produce:

- validation scope
- covered checks
- gaps or blockers
- device or environment assumptions
- final readiness note

## Guardrails

- A checklist is not a substitute for deeper testing where risk is high.
- If mobile-specific conditions are relevant, they must be named explicitly rather than implied.
- Validation should show what is still unknown, not just what passed.

## References

- [mobile-quality-checklist](../../references/mobile-quality-checklist.md)
- [test-data-guidelines](../../references/test-data-guidelines.md)
