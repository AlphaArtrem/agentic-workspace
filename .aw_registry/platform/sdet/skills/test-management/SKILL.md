---
name: platform-sdet:test-management
description: Use when organizing test suites, tags, ownership, or traceability so test assets stay understandable and maintainable.
---

# Test Management

## Goal

Keep test suites discoverable, traceable, and maintainable as they grow.

## Workflow

1. Define the suite boundaries.
   Group tests by stable product area, contract, or workflow rather than temporary ticket scope.
2. Keep metadata useful.
   Use tags, annotations, or labels that help engineers search, filter, and understand test intent.
3. Record ownership and purpose.
   A suite should make clear who maintains it and what class of regressions it is meant to catch.
4. Keep data and fixtures disciplined.
   Share stable fixtures where it reduces noise, but avoid over-coupling unrelated tests.
5. Clean up stale assets.
   Remove dead cases, obsolete tags, and duplicate scenarios when the product changes.
6. Align the suite with reporting.
   Traceability should help debugging and coverage decisions, not just create bookkeeping.

## Output

Document:

- suite boundaries
- metadata strategy
- ownership or stewardship
- fixture and test-data policy
- cleanup expectations

## Guardrails

- Do not let tags or traceability IDs replace readable test intent.
- Management structure should support execution and review, not become the work itself.
- Shared fixtures are helpful only when they do not hide what a test actually depends on.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [test-data-guidelines](../../references/test-data-guidelines.md)
- [quality-gate-baseline](../../references/quality-gate-baseline.md)
