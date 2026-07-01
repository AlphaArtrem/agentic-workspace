---
name: mobile-core-flutter:store-integration
description: Use when wiring Flutter stores to services, models, and app context so loading, errors, and reactions remain coherent.
---

# Store Integration

## Goal

Connect stores to services and models in a way that keeps state transitions understandable and failure handling explicit.

## Workflow

1. Inject dependencies clearly.
   Stores should receive services and context dependencies through construction rather than reaching into globals arbitrarily.
2. Translate service results into state.
   Convert typed success or failure outcomes into observable loading, data, and error transitions.
3. Keep reactions small and purposeful.
   When a store listens to app-level state, make the trigger and effect easy to follow.
4. Separate view state from domain state.
   Ephemeral UI flags and durable fetched data should not blur together without reason.
5. Clean up on disposal.
   Reactions, subscriptions, and listeners must be released when the store is no longer used.
6. Verify transitions.
   Tests should prove loading, success, error, and empty-state behavior at the store layer.

## Output

Document:

- injected dependencies
- state transition model
- reaction boundaries
- disposal plan
- testable scenarios

## Guardrails

- A store should not need widget context to perform basic domain actions unless navigation or presentation truly requires it.
- If the same transition logic appears in several stores, the abstraction boundary is missing.
- Error state should be part of the model, not just a print statement.

## References

- [state-management-basics](../../references/state-management-basics.md)
- [network-client-pattern](../../references/network-client-pattern.md)
- [mobile-testing-baseline](../../references/mobile-testing-baseline.md)
