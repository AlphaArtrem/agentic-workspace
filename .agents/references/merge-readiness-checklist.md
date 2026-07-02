# Merge Readiness Checklist

Use this checklist to make the final merge decision legible.

## Required Inputs

- current test and build evidence
- unresolved findings by severity
- required manual proof if the change needs it
- confidence that the evidence matches the current diff

## Decision Outcomes

- `safe_to_merge`: no unresolved blockers and evidence is current
- `safe_with_conditions`: merge should wait for named conditions or fresh evidence
- `blocked`: concrete blocker remains

## Final Questions

- What exact issue blocks approval, if any?
- What exact evidence is missing or stale?
- What is the smallest next action to reach `safe_to_merge`?
