---
name: mobile-core-flutter:flutter-unit-tests
description: Use when writing or reviewing Flutter and Dart unit tests for stores, models, services, and pure logic.
---

# Flutter Unit Tests

## Goal

Write focused tests that prove behavior at the smallest useful layer before relying on broader widget or integration coverage.

## Workflow

1. Choose the smallest layer that proves the behavior.
   Prefer pure logic, model, service, or store tests before rendering a widget tree.
2. Keep the test structure readable.
   Arrange, act, and assert steps should be obvious enough that the behavior under test is easy to scan.
3. Mock only external dependencies.
   The unit under test should remain real while collaborators are replaced with controlled doubles where needed.
4. Cover both success and failure paths.
   Edge cases, invalid input, and exception mapping belong in the unit layer when possible.
5. Keep naming behavioral.
   Test names should describe what should happen under a specific condition.
6. Evolve coverage intentionally.
   Add tests that protect real branches and regressions, not just vanity line counts.

## Output

For each unit-tested area, provide:

- behavior covered
- dependency setup
- success and failure cases
- remaining gaps if any

## Guardrails

- Do not make a unit test depend on a full app environment when a smaller seam exists.
- One expectation can be enough, but only if it actually proves the behavior.
- If the test name sounds like implementation detail, the abstraction level is probably wrong.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [mobile-testing-baseline](../../references/mobile-testing-baseline.md)
- [model-serialization-basics](../../references/model-serialization-basics.md)
