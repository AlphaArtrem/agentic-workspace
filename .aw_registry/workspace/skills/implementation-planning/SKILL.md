---
name: workspace:implementation-planning
description: Use when requirements are known and the next step is a concrete engineering plan with file scope, validation steps, and small execution slices.
---

# Implementation Planning

## Goal

Create an execution-ready engineering plan for a worker with limited context.

## Workflow

1. Name the smallest useful increment.
2. Map files by responsibility.
   Separate files to create, modify, and verify.
3. Plan validation first.
   Define the tests, checks, or manual proof that should fail before the change and pass after it.
4. Slice vertically where possible.
   Prefer small end-to-end increments over layer-by-layer batches.
5. Call out risky seams.
   Note migrations, public contracts, shared utilities, and rollout-sensitive paths.
6. End with an explicit execution order.

## Output

Include:

- file scope
- implementation steps
- validation steps
- sequencing notes
- rollback or containment notes when relevant

## Guardrails

- Do not hide unresolved design questions inside task lists.
- Do not produce tasks so vague that implementation must re-plan the change.
- Prefer independently verifiable increments.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../references/ponytail-simplification-ladder.md).