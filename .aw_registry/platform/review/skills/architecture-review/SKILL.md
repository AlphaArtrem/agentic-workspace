---
name: platform-review:architecture-review
description: Use when reviewing changes for boundary placement, dependency direction, data flow, and contract drift.
---

# Architecture Review

## Goal

Identify architectural regressions that make a system harder to evolve, test, or reason about.

## Workflow

1. Review the intended boundaries.
   Check whether responsibilities still live in the right modules, layers, or services.
2. Inspect dependency direction.
   Look for upward imports, circular references, or hidden coupling through shared utilities.
3. Follow the data flow.
   Confirm that state, requests, or events move through predictable seams rather than ad hoc shortcuts.
4. Check contract stability.
   Note public API, schema, or interface changes that may affect callers beyond the local diff.
5. Separate blockers from advisories.
   Concrete boundary violations block; larger refactor opportunities remain advisory.
6. Cite the exact evidence.
   Every finding should point to the changed path or the contract it affects.

## Output

Produce findings with:

- affected boundary or contract
- evidence
- impact
- severity
- remediation direction

## Guardrails

- Do not block on broad architecture preferences without a concrete regression.
- Keep review scope tied to the actual changed surfaces and directly affected consumers.
- A suggested future cleanup is not a blocker unless the current diff breaks a real invariant.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [findings-severity](../../references/findings-severity.md)
- [review-evidence](../../references/review-evidence.md)
