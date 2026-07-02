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

## Review Depth

- State flow: identify the owner of server state, client state, form state, URL state, and derived state. Flag duplicated or bidirectionally synced state that can drift.
- Effects and lifecycle: check fetch cancellation, subscription cleanup, interval cleanup, route-change behavior, and stale closure risks.
- Component boundaries: distinguish reusable components, feature components, data hooks, view models, and API clients. A view should not silently own transport rules.
- SSR and hydration: guard browser-only APIs, random values, timestamps, locale formatting, and storage reads that can diverge between server and client render.
- Cross-app communication: review events, broadcast channels, postMessage, local storage listeners, and custom buses for namespacing, cleanup, validation, and versioning.
- Build and bundle impact: note expensive dependencies, accidental client bundles, tree-shaking breaks, and environment variable exposure when visible in the diff.

## Finding Examples

- stale async response can overwrite newer route state
- duplicated URL and store state disagree after back navigation
- event listener is added on every render and never removed
- browser-only storage access breaks SSR or pre-rendering
- public component API exposes internal backend shape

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

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [frontend-review-checklist](../../references/frontend-review-checklist.md)
- [testing-hooks](../../references/testing-hooks.md)
