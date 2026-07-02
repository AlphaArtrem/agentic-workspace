---
name: mobile-core-product:pre-mortem
description: Use when stress-testing a plan or launch by assuming failure and identifying the most important risks before execution.
---

# Pre-Mortem

## Goal

Assume the initiative failed and work backward to identify the most plausible reasons before the team commits fully.

## Workflow

1. Start from the planned launch or delivery state.
   Be clear about what "success" and "failure" would mean for this initiative.
2. Imagine failure concretely.
   Ask what would most likely have gone wrong in product value, usability, technical execution, or release readiness.
3. Separate strong risks from weaker worries.
   Prioritize the items that are both plausible and consequential.
4. Classify by action urgency.
   Distinguish launch-blocking concerns from fast-follow items and items worth monitoring only.
5. Assign mitigations.
   Every serious risk should have an owner, a next action, or an experiment.
6. Feed findings back into the plan.
   A pre-mortem is useful only if it changes scope, sequencing, testing, or launch readiness.

## Output

Produce:

- major risks
- why they matter
- urgency classification
- mitigation or investigation plan
- owner or next step if known

## Guardrails

- Do not use pre-mortems as a generic fear list.
- Risks without consequence or action path add noise.
- A launch-blocking risk should be specific enough that a team can act on it immediately.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [pre-mortem-template](../../references/pre-mortem-template.md)
- [assumption-mapping](../../references/assumption-mapping.md)
