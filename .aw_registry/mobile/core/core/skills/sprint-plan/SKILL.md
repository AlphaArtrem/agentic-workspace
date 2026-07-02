---
name: mobile-core:sprint-plan
description: Use when planning a sprint or delivery cycle with capacity, sequencing, dependencies, and risk in view.
---

# Sprint Plan

## Goal

Build a realistic sprint or iteration plan that matches capacity, sequencing, and delivery risk.

## Workflow

1. Estimate capacity honestly.
   Account for availability, interruptions, and a buffer for unplanned work.
2. Review candidate work.
   Pull from the prioritized backlog and confirm each item is ready enough to commit.
3. Map dependencies.
   Sequence work that depends on upstream tasks, external teams, or shared deliverables.
4. Define the sprint goal.
   Capture one clear sentence describing what success looks like for the iteration.
5. Identify risks early.
   Note uncertainty, external blockers, concentration of knowledge, or delivery bottlenecks.
6. Stop before overfilling.
   It is better to leave space than to commit work the team cannot complete.

## Output

Produce a sprint plan with:

- sprint goal
- team capacity
- committed work
- dependency notes
- key risks and mitigations

## Guardrails

- Do not confuse backlog priority with readiness to commit.
- Capacity planning without a buffer is optimistic fiction.
- A sprint goal should describe value, not just a list of tickets.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [sprint-planning-template](../../references/sprint-planning-template.md)
