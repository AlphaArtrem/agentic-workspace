---
name: platform-frontend:bdd-unit-testing
description: Use when writing or reviewing frontend unit and integration tests with behavior-focused structure and stable testing hooks.
---

# BDD Unit Testing

## Goal

Write frontend unit and integration tests that describe behavior clearly and remain stable as the UI evolves.

## Workflow

1. Start from user-visible behavior.
   Choose the scenario the component, hook, or state unit is meant to support.
2. Structure tests around behavior.
   Use setup, action, and assertion flow that makes the scenario readable without testing internals directly.
3. Prefer stable hooks and seams.
   Query through accessible roles, stable test hooks, or public component outputs.
4. Cover the important branches.
   Include happy path, edge conditions, and failure or empty-state behavior where relevant.
5. Keep mocks narrow.
   Mock external dependencies, not the unit under test itself.
6. Tie tests back to maintainability.
   A test should help future refactors, not trap the implementation in brittle details.

## Output

For each test area, define:

- behavior under test
- setup and dependencies
- stable selectors or hooks
- scenario coverage
- unresolved gaps

## Guardrails

- Do not test implementation details when user-visible output or public state is available.
- One test should prove one behavioral idea.
- If a selector is too fragile for review confidence, improve the testing hook first.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [testing-hooks](../../references/testing-hooks.md)
- [frontend-review-checklist](../../references/frontend-review-checklist.md)
