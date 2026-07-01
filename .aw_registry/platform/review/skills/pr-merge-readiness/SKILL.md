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

## References

- [merge-readiness-checklist](../../references/merge-readiness-checklist.md)
- [findings-severity](../../references/findings-severity.md)
- [review-evidence](../../references/review-evidence.md)
