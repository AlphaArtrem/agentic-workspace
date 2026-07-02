---
name: platform-core:incident-report
description: Use when an outage, regression, or failed release needs a clear incident report with timeline, impact, root cause, and follow-up actions.
---

# Incident Report

## Goal

Capture incident facts clearly enough that remediation and prevention work can proceed without rediscovery.

## Workflow

1. State the incident and current status.
   Describe the affected workflow or system and whether mitigation is complete.
2. Build the timeline from evidence.
   Use timestamps, deploys, alerts, logs, and operator actions.
3. Describe impact concretely.
   Name who or what was affected and how the failure showed up.
4. Separate immediate cause from contributors.
   Distinguish the triggering fault from conditions that made it worse.
5. Record remediation and follow-up.
   Explain what restored service and what still needs hardening.
6. Convert lessons into actions.
   Follow-ups should be concrete enough to assign and verify later.

## Output

Produce an incident report with:

- summary
- timeline
- impact
- root cause and contributors
- remediation
- prevention actions

## Guardrails

- Focus on system behavior and evidence, not blame.
- Do not mix confirmed facts with speculation.
- Prefer a short actionable report over a long narrative with no follow-up.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [incident-template](../../references/incident-template.md)
