---
name: mobile-core-product:prioritize-features
description: Use when ranking feature options or scope choices based on impact, effort, risk, and engineering practicality.
---

# Prioritize Features

## Goal

Choose which feature work to pursue first without losing sight of engineering cost, uncertainty, and user value.

## Workflow

1. Clarify the objective.
   Know what outcome the prioritization is meant to improve before scoring options.
2. Compare on a small set of factors.
   Use impact, effort, risk, and alignment as the default lens unless the team has a better explicit rubric.
3. Consider engineering reality.
   Dependencies, data migration cost, rollout complexity, and validation burden matter alongside product value.
4. Make tradeoffs visible.
   Explain why top items outrank lower items instead of only presenting a score.
5. Limit the shortlist.
   Focus on the few items the team can actually advance, not a ranked list of fifty ideas.
6. Record what was deferred.
   Deprioritized work should have a reason, not just disappear.

## Output

Produce:

- ranked shortlist
- rationale per item
- key tradeoffs
- deferred items and why

## Guardrails

- Do not confuse importance with readiness to build.
- Scoring should support decisions, not replace judgment.
- A prioritized list without tradeoff explanation will not survive real planning pressure.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [assumption-mapping](../../references/assumption-mapping.md)
- [prd-template](../../references/prd-template.md)
