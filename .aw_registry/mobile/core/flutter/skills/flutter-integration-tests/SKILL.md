---
name: mobile-core-flutter:flutter-integration-tests
description: Use when writing or reviewing Flutter integration tests that exercise full app flows, navigation, and live UI behavior.
---

# Flutter Integration Tests

## Goal

Verify critical mobile flows in a live app context without turning integration tests into the only layer of confidence.

## Workflow

1. Start from a user journey.
   Choose the flow that matters to release confidence rather than every branch of internal logic.
2. Keep test code structured.
   Push reusable navigation or page actions into robots or helpers so test files stay scenario-focused.
3. Use stable locators or semantics.
   Integration tests should rely on explicit testing hooks, not brittle widget-tree accidents.
4. Respect app boundaries.
   Integration tests may inspect the app, but they should not modify production code paths or bypass user behavior casually.
5. Control waits and environment carefully.
   Prefer framework-aware waits over fixed delays, and keep setup deterministic.
6. Pair with lower-layer tests.
   Integration coverage should validate cross-layer behavior while unit and store tests protect the deeper logic matrix.

## Output

Provide:

- journey covered
- setup or environment needs
- helper or robot boundaries
- locator strategy
- flake risks or gaps

## Guardrails

- If the test depends on fragile widget structure, add or improve the testing hook first.
- Integration tests should not own all business-case permutations.
- Avoid hidden side effects or programmatic shortcuts that a user could never trigger.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [mobile-testing-baseline](../../references/mobile-testing-baseline.md)
- [mobile-design-system](../../references/mobile-design-system.md)
