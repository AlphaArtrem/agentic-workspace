---
name: platform-review:pr-merge-readiness
description: Use at the end of a review to decide whether the current evidence supports merge, merge with conditions, or block.
---

# PR Merge Readiness

## Goal

Synthesize findings and verification evidence into one clear merge decision.

## Workflow

1. Collect the current evidence set.
   Use test results, review findings, build status, and any required manual proof that already exists.
2. Separate blockers from conditions.
   A true blocker has a concrete defect, missing requirement, or failed gate; weaker concerns become conditions.
3. Check evidence freshness.
   Do not approve based on stale, partial, or unrelated verification runs.
4. Review unresolved findings by severity.
   Critical and high-confidence merge blockers should remain visible in the final decision.
5. Make the decision explicit.
   Choose safe to merge, safe with conditions, or blocked.
6. State what must happen next.
   If not safe to merge, provide the smallest concrete path to reach that state.

## Decision Criteria

- **Ready:** no unresolved blocker findings, required checks passed, verification directly covers the changed behavior, rollout and rollback expectations are acceptable.
- **Ready with conditions:** no known correctness or security blocker remains, but merge depends on explicit follow-up such as running a non-blocking suite, adding release notes, monitoring a flag, or pairing with an already-owned cleanup.
- **Blocked:** known defect, failed required gate, missing authorization or data-isolation proof, unresolved high-severity review finding, unreviewed risky surface, or verification that does not exercise the core change.

## Evidence To Review

- automated checks and whether they are fresh for the current diff
- manual proof and artifacts for user-visible or operational behavior
- unresolved review comments by severity and confidence
- migrations, feature flags, rollout plan, rollback plan, and observability
- dependency or schema compatibility for old clients, workers, and queued data
- test gaps that remain after targeted verification

## Output Language

Use direct decision wording:

- `Decision: ready to merge`
- `Decision: ready with conditions`
- `Decision: blocked`

Then list the evidence and the smallest remaining action. Avoid vague approval language when the risk posture is conditional.

## Output

Produce a decision summary with:

- decision
- approval posture
- blockers
- required conditions
- evidence reviewed
- next step

## Guardrails

- Do not use "safe with conditions" to hide real blockers.
- Missing evidence is itself a condition or blocker, not a pass.
- The final decision should be explainable without re-reading the whole review thread.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [merge-readiness-checklist](../../references/merge-readiness-checklist.md)
- [findings-severity](../../references/findings-severity.md)
- [review-evidence](../../references/review-evidence.md)
