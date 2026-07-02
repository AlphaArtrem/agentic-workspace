---
name: mobile-core-flutter:state-management-patterns
description: Use when designing or reviewing Flutter state so observable updates, derived state, and lifecycle cleanup stay predictable.
---

# Flutter State Management Patterns

## Goal

Structure state so updates are explicit, observable, and easy to test without over-coupling UI and data flow.

## Workflow

1. Identify the source of truth.
   Decide which object owns mutable state and which widgets only render or dispatch events.
2. Separate raw state from derived state.
   Computed values should be modeled explicitly instead of recalculated ad hoc throughout the UI.
3. Keep side effects near the state owner.
   Network calls, reactions, subscriptions, and cleanup should live in the store or controller layer, not in scattered widgets.
4. Make updates atomic.
   Group related state changes so observers see one coherent transition.
5. Plan disposal.
   Reactions, streams, and listeners need clear teardown behavior when the owner goes away.
6. Keep the pattern testable.
   State logic should remain easy to exercise without spinning up a full widget tree.

## Output

Document:

- state owner
- observable fields
- derived state
- side-effect boundaries
- disposal or lifecycle hooks

## Guardrails

- Avoid duplicating the same mutable state in multiple layers.
- If widgets contain most of the business transitions, the boundary is wrong.
- Disposal is part of the design, not an afterthought.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [state-management-basics](../../references/state-management-basics.md)
- [mobile-testing-baseline](../../references/mobile-testing-baseline.md)
