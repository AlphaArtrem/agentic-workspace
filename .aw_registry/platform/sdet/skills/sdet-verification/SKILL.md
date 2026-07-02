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

## Evidence Contract

- Link each executed test or manual check to the behavior it proves. Do not list pass counts without coverage meaning.
- Capture the environment: build, branch or commit, feature flags, browser or device, account or tenant shape, seeded data, and relevant service dependencies.
- Preserve useful artifacts for risky flows: trace, screenshot, video, logs, request identifiers, job identifiers, or database record identifiers.
- Distinguish regression coverage from new-logic coverage. Existing tests may prove the old path still works without proving the new branch.
- Note untested variants explicitly: permissions, locales, devices, network failures, retries, async jobs, data migrations, and rollback behavior where relevant.
- When failures occur, record the smallest reproduction, failure signature, likely owner, and whether the result blocks release or only blocks a narrower scenario.

## Coverage Gap Analysis

- Identify survived gaps: behavior that could be broken while all executed tests still pass.
- Prefer adding a focused test when the gap is cheap and close to changed logic.
- Escalate to broader integration or end-to-end coverage when unit tests cannot prove contract wiring, permissions, or user-visible flow.
- Call out flaky or quarantined tests separately from product risk. A flaky pass is not strong evidence.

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

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [test-scenario-template](../../references/test-scenario-template.md)
- [e2e-scope](../../references/e2e-scope.md)
