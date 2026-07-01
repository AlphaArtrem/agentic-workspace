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

## References

- [user-story-template](../../references/user-story-template.md)
