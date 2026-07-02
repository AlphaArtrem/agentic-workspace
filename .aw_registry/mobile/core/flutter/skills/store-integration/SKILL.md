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

## Integration Rules

- Prefer constructor injection with named required parameters for services, app context, and collaborators. Keep fields private and final so tests can provide fakes without a service locator.
- Treat service calls as typed outcomes. Stores should switch or pattern-match on success and failure variants, then translate those outcomes into observable loading, data, empty, and error state.
- Keep observable mutations inside explicit actions such as `runInAction` when using MobX. Await service calls outside the action and group related mutations so reactions see coherent state.
- Model loading and error state deliberately. Separate observables are fine for simple lists; use a sealed state object when the UI has mutually exclusive modes or step-based flows.
- Keep reactions small. A reaction should name one source signal, one effect, whether it fires immediately, and how it is disposed.
- Dispose every reaction, stream subscription, controller, timer, and listener when the store is released. Stores that are user-scoped should be cleaned up on logout or account switch.
- Do not require widget context for ordinary domain actions. Navigation, dialogs, and presentation effects should remain explicit boundaries.

## Store Shape Checklist

- one store per screen or cohesive feature concern
- constructor-injected services and app-context stores
- typed observable source state and computed derived state
- clear initial, loading, success, empty, and failure transitions
- cancellation or stale-response handling when repeated requests can race
- unit tests for success, typed failures, empty data, reaction triggers, and disposal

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

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [state-management-basics](../../references/state-management-basics.md)
- [network-client-pattern](../../references/network-client-pattern.md)
- [mobile-testing-baseline](../../references/mobile-testing-baseline.md)
