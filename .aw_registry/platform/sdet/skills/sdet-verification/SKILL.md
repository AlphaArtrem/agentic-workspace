---
name: platform-sdet:sdet-verification
description: Use when verifying a change against existing and missing test coverage so scope, gaps, and execution results are explicit.
---

# SDET Verification

## Goal

Verify a change with the smallest trustworthy set of tests while exposing any meaningful gaps in current coverage.

## Workflow

1. Clarify the verification scope.
   Identify the changed behavior, the affected modules, and whether UI, API, or background surfaces are involved.
2. Discover existing coverage.
   Find current tests that already exercise the affected area and note what they do and do not cover.
3. Identify missing cases.
   Look for untested edge cases, error paths, permission variants, or cross-module risks introduced by the change.
4. Decide whether to add tests first.
   If the current suite cannot prove the change safely, add or amend tests before relying on execution results.
5. Run the targeted verification.
   Prefer the smallest trustworthy set of tests over broad, noisy reruns.
6. Summarize the verdict.
   State what passed, what failed, what remains unproven, and what should happen next.

## Output

Produce:

- scope verified
- existing coverage found
- coverage gaps
- tests executed
- verdict and next step

## Guardrails

- Do not claim confidence that the current tests do not justify.
- A green run is not enough if the changed behavior was never actually exercised.
- Missing coverage should be surfaced explicitly, not hidden behind pass counts.

## References

- [test-scenario-template](../../references/test-scenario-template.md)
- [e2e-scope](../../references/e2e-scope.md)
