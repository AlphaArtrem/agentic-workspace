---
name: platform-core:spec-writing
description: Use when a feature or behavior change needs a precise, testable specification before implementation begins.
---

# Spec Writing

## Goal

Write a specification that removes ambiguity from implementation and review.

## Workflow

1. Define the outcome.
   State the user or system behavior that should change.
2. Describe the current constraint.
   Note the existing gap, bug, or limitation.
3. Write acceptance criteria.
   Use observable pass or fail statements, not implementation hints.
4. Capture non-functional requirements.
   Call out security, performance, accessibility, resilience, or migration needs when relevant.
5. Bound the work.
   Separate in-scope behavior from follow-up ideas and optional extensions.
6. Attach validation scenarios.
   Pair each important requirement with a test or verification path.

## Output

Produce a spec covering:

- problem statement
- target outcome
- acceptance criteria
- non-functional requirements
- scope and non-goals
- risks, assumptions, and dependencies
- validation scenarios

## Guardrails

- Do not hide unresolved decisions inside vague acceptance criteria.
- Keep implementation ideas separate from required behavior.
- If a requirement cannot be verified, it is not specific enough yet.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [plan-templates](../../references/plan-templates.md)
