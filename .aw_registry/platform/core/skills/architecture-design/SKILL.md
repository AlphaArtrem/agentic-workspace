---
name: platform-core:architecture-design
description: Use when a change needs an architecture decision, boundary review, or data-flow design before implementation.
---

# Architecture Design

## Goal

Turn a technical direction into a small, reviewable architecture record.

## Workflow

1. State the change and the pressure behind it.
   Name the problem, constraints, and why the current structure is insufficient.
2. Define the boundary.
   Identify the responsibilities, inputs, outputs, and owners for each affected layer or module.
3. Map the data flow.
   Show how data enters, transforms, persists, and leaves the system.
4. Choose the decision explicitly.
   Record the selected approach and the strongest rejected alternatives.
5. Capture invariants and failure modes.
   Note what must stay stable, what can change later, and what breaks if the boundary is violated.
6. Name the validation plan.
   Include the tests, measurements, or review checkpoints that will confirm the architecture is sound.

## Output

Produce a concise record with:

- context and constraints
- chosen decision
- alternatives considered
- component or layer boundaries
- data-flow summary
- risks and validation plan

## Guardrails

- Do not blur module boundaries just to reduce short-term file count.
- Keep public contracts narrower than internal implementation details.
- Prefer dependency direction that is easy to enforce in code review and tests.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [plan-templates](../../references/plan-templates.md)
- [task-sizing](../../references/task-sizing.md)
