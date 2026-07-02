---
name: mobile-core-product:user-stories
description: Use when breaking a feature into user stories with testable acceptance criteria and engineering-ready scope.
---

# User Stories

## Goal

Turn a feature or PRD into small, understandable stories that support implementation and validation.

## Workflow

1. Identify the main actor and outcome.
   Each story should describe one user or system benefit, not a vague capability bucket.
2. Keep the story independently useful.
   Split work so stories can be discussed, estimated, and validated without depending on too much unstated context.
3. Add confirmation criteria.
   Acceptance criteria should describe observable behavior and edge expectations, not hidden implementation details.
4. Tie stories to real design or flow context.
   Reference the relevant screen, workflow, or contract when that improves execution clarity.
5. Keep them small enough to build.
   Large or multi-journey stories should be split before engineering starts.
6. Make them testable.
   A story without a clear proof path is not ready yet.

## Acceptance Criteria Pattern

- Given a clear starting state
- When the actor performs one meaningful action
- Then the user-visible or system-visible outcome occurs
- And important edge behavior is named, including errors, permissions, empty states, and analytics or side effects when relevant

## Splitting Guidance

- Split by workflow step when each step creates independently reviewable value.
- Split by platform or surface only when implementation, release risk, or validation differs meaningfully.
- Split permission, migration, notification, or offline behavior into separate stories when they need separate owners or proof.
- Keep technical-enabler stories tied to a visible product story or operational requirement.

## Story Readiness

- actor and benefit are concrete
- acceptance criteria are observable
- dependencies and assumptions are listed
- design or API references are linked when they control behavior
- QA can write scenarios without inventing product decisions

## Output

For each story, provide:

- title
- role, action, and benefit
- linked design or flow context if relevant
- acceptance criteria
- open assumptions if any

## Guardrails

- Stories are not mini-PRDs; keep them focused.
- If a story has more than one main behavior, split it.
- Avoid acceptance criteria that merely restate the story without adding proof.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [user-story-template](../../references/user-story-template.md)
