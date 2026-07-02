# State Management Basics

Use this reference when reviewing or designing Flutter state.

## Checks

- one clear owner for mutable state
- derived state separated from source state
- side effects live near the state owner
- reactions or listeners are disposed cleanly
- widgets are not duplicating long-lived state locally
- observable mutations happen through actions or explicit transition methods
- async requests guard against stale responses when multiple loads can overlap
- generated and non-generated store styles are not mixed accidentally
- logout, account switch, or route disposal releases user-scoped state

## MobX Notes

- Direct MobX stores should use `Observable<T>` for source state, `Computed<T>` for derived facts, and `runInAction` for grouped mutations.
- Reactions should be named and disposed. Use `fireImmediately` only when the initial load behavior is intentional.
- Generated MobX stores require part files and generated outputs; non-codegen stores should not introduce `.g.dart` files just for convention.

## Review Question

- If this state changes unexpectedly, where would an engineer look first?
