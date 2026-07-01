---
name: platform-frontend:core-review
description: Use when reviewing frontend architecture, state flow, framework patterns, SSR safety, and component composition quality.
---

# Frontend Core Review

## Goal

Catch frontend implementation problems that make the code fragile, hard to test, or difficult to evolve.

## Workflow

1. Review layer boundaries.
   Check whether views, components, hooks or composables, state, and API clients each keep to their role.
2. Inspect side effects and lifecycle.
   Ensure data fetching, subscriptions, and cleanup live in the right places.
3. Review state ownership.
   Look for duplicated state, hidden coupling, or unclear source of truth.
4. Check runtime-safety patterns.
   Note unsafe browser-only access, hydration hazards, or environment assumptions.
5. Review type and contract clarity.
   State shapes, props, events, and public module boundaries should be explicit and maintainable.
6. Report framework-specific issues as general frontend risks.
   The finding should still make sense outside one single library version.

## Output

Each finding should include:

- frontend architecture signal
- evidence
- impact
- severity
- remediation direction

## Guardrails

- Do not block on stylistic framework preferences without a concrete risk.
- A reviewer should explain how the pattern harms correctness, locality, or testability.
- Duplicate state or unsafe lifecycle behavior matters more than minor syntax style.

## References

- [frontend-review-checklist](../../references/frontend-review-checklist.md)
- [testing-hooks](../../references/testing-hooks.md)
