---
name: platform-review:maintainability-review
description: Use when reviewing code for duplication, naming drift, structure problems, and testability regressions.
---

# Maintainability Review

## Goal

Find changes that increase long-term change cost, review difficulty, or accidental complexity.

## Workflow

1. Look for duplication.
   Flag repeated logic, repeated data transforms, or repeated UI structures that should be shared.
2. Check naming and structure.
   Verify that files, modules, and symbols still communicate their role clearly.
3. Review locality.
   Prefer code where behavior, tests, and related contracts stay close enough to change together.
4. Check testability.
   Note when seams disappear, side effects spread, or code becomes hard to prove.
5. Review cleanup debt in the diff.
   Commented-out code, dead branches, or unclear migration remnants should be called out.
6. Tie findings to maintenance cost.
   Explain why the issue will slow future work or increase error risk.

## Output

For each finding, provide:

- maintainability signal
- affected files or boundary
- evidence
- severity
- recommended improvement

## Guardrails

- Do not demand abstraction before repetition is meaningful.
- Style-only comments are lower priority than structure and testability regressions.
- A review should explain why a pattern is costly, not just that it is unfamiliar.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [findings-severity](../../references/findings-severity.md)
- [review-evidence](../../references/review-evidence.md)
