---
name: platform-review:reliability-review
description: Use when reviewing changes for error handling, fallback behavior, idempotency, timeout posture, and operational resilience.
---

# Reliability Review

## Goal

Catch changes that can fail unpredictably, degrade badly under stress, or leave operators without a recovery path.

## Workflow

1. Trace failure paths.
   Check what happens when async work fails, dependencies stall, or partial results occur.
2. Review defaults and null handling.
   Look for unsafe assumptions about data presence, ordering, or external responses.
3. Check retry and fallback behavior.
   Verify that retries are bounded, idempotent, and appropriate for the operation.
4. Review runtime safety.
   Note shutdown behavior, backpressure, queue lag, and timeout coverage where relevant.
5. Check user and operator outcomes.
   Good reliability includes usable error states and enough observability to recover.
6. Classify severity based on impact.
   Critical flows with unhandled failure paths deserve higher severity than low-risk edges.

## Output

Each finding should include:

- failure mode
- impacted flow
- evidence
- severity
- remediation direction

## Guardrails

- Do not treat every missing retry as a bug; some operations should fail fast.
- Reliability issues need concrete impact, not generic "could be brittle" language.
- Missing handling in a critical path is more important than minor theoretical edge cases.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [reliability-checklist](../../references/reliability-checklist.md)
- [findings-severity](../../references/findings-severity.md)
- [review-evidence](../../references/review-evidence.md)
