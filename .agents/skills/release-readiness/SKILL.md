---
name: workspace:release-readiness
description: Use when deciding whether a change is ready to merge, deploy, or hand off, with emphasis on validation, rollback posture, and operational safety.
---

# Release Readiness

## Goal

Decide whether the change is safe to hand off or release, and name what is still missing if it is not.

## Checklist

### Build and Validation

- Required tests and checks have run recently on the current code.
- Failures, skips, or unavailable checks are recorded honestly.

### Behavior and Risk

- Acceptance criteria are covered by evidence.
- High-risk paths have regression proof.
- Known limitations or rollout caveats are documented.

### Operational Safety

- Schema or config changes are understood.
- Rollback posture is known for risky changes.
- Monitoring, logging, or follow-up checks exist where the change warrants them.

### Documentation and Handoff

- Public or operator-facing changes are documented.
- Review findings and residual risk are visible to the next owner.

## Output

State one of:

- ready
- ready with known follow-ups
- not ready

Support the outcome with the specific missing evidence, blockers, or residual risks.

## Guardrails

- Do not convert missing proof into an assumed pass.
- Avoid a generic “looks good” verdict without naming the evidence that supports it.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../references/ponytail-simplification-ladder.md).