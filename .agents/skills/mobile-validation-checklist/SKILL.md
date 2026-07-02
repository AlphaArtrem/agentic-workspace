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

## Checklist Areas

- functional: primary flow, alternate flow, validation errors, empty state, loading state, retry path, and destructive actions
- account and permissions: logged out, expired session, role differences, denied device permission, and account or workspace switch
- device behavior: small screen, large screen, text scaling, rotation, keyboard overlap, safe area, background and resume
- connectivity: offline start, offline during save, slow network, retry, duplicate submit, and stale data refresh
- integration: deep links, push notifications, external browser, share sheet, file picker, camera, location, or payment as applicable
- release evidence: devices checked, build identifier, flags, data setup, failures, screenshots or logs, and remaining gaps

## Outcome Classification

- `pass`: checked behavior is covered with no release-impacting issue
- `pass with conditions`: issue or gap exists but has an owner, mitigation, or limited rollout
- `block`: failing behavior affects a critical path, data integrity, security, install or launch, or required platform behavior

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

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../references/ponytail-simplification-ladder.md).

## References

- [mobile-quality-checklist](../../references/mobile-quality-checklist.md)
- [test-data-guidelines](../../references/mobile-core-quality-test-data-guidelines.md)
