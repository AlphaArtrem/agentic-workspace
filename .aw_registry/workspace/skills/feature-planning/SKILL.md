---
name: workspace:feature-planning
description: Use when a new feature or substantial behavior change needs clear scope, acceptance criteria, risks, and an execution direction before implementation.
---

# Feature Planning

## Goal

Turn a request into a buildable feature definition.

## Workflow

1. Clarify the outcome.
   Define who benefits, what changes, and how success will be recognized.
2. Write testable acceptance criteria.
   Prefer observable behavior over internal implementation details.
3. Separate in-scope from out-of-scope work.
4. Identify cross-cutting concerns.
   Check security, performance, accessibility, migrations, rollout, and documentation needs.
5. Identify dependencies and sequencing.
   Note API, data, UI, or operational prerequisites.
6. Flag unknowns early.
   Call out assumptions, edge cases, and decisions that need confirmation before coding.

## Output

Produce a concise plan covering:

- problem statement
- target outcome
- acceptance criteria
- constraints and risks
- dependencies
- recommended next step

## Guardrails

- Do not treat vague intent as approval for broad scope.
- Avoid solution bias when the actual requirement is still unclear.
- Keep acceptance criteria measurable.
