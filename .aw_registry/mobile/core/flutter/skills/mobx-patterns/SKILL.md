---
name: mobile-core-flutter:mobx-patterns
description: Use when creating, refactoring, or reviewing Flutter MobX stores so observable state, computed values, actions, reactions, and disposal remain explicit without relying on generated store magic.
---

# MobX Patterns

## Goal

Use MobX in Flutter with a small, explicit store shape that is easy to test, refactor, and dispose.

## Workflow

1. Choose generated or non-generated style deliberately.
   Non-codegen stores should use `Observable<T>`, `Computed<T>`, `Action`, `reaction`, `when`, `autorun`, and `runInAction` directly. Generated stores should be reserved for codebases that already standardize on `.g.dart` store generation.
2. Put types on the constructor side for observables.
   Prefer `final items = Observable<List<Item>>([]);` and `late final count = Computed<int>(() => items.value.length);` so the field type follows the assigned MobX primitive.
3. Keep source and derived state separate.
   Store mutable source state in observables and express derived facts with computed values rather than keeping duplicated booleans in sync by hand.
4. Mutate state inside actions.
   Wrap observable updates in `runInAction` or named actions. Do not await inside `runInAction`; await first, then apply the resulting state change.
5. Make reactions intentional.
   Each reaction should have a named trigger, a bounded side effect, a decision about `fireImmediately`, and a disposer stored on the class.
6. Dispose everything.
   Call reaction disposers and release subscriptions, controllers, timers, and listeners when the store leaves scope.

## Generated File Discipline

- `.g.dart`, `.freezed.dart`, and serializer outputs are generated artifacts. Edit the source model or store, then regenerate outputs.
- Do not mix generated MobX store inheritance with direct `Observable<T>` fields in the same store unless the migration plan is explicit.
- If a project bans generated MobX stores, use direct observables and computed values consistently.
- If a project allows generated stores, keep annotations, part files, and generated outputs in the conventional local pattern and document the build command.

## Review Checklist

- source observables have clear owners and initial values
- computed values do not perform side effects or async work
- actions group related mutations without hiding service calls
- reactions do not create loops or fire duplicate requests
- stale async responses cannot overwrite newer state
- disposal is tested or otherwise directly verifiable

## Output

Document:

- chosen MobX style
- observable source state
- computed derived state
- actions and async boundaries
- reaction and disposal plan
- generated-file expectations

## Guardrails

- Do not use MobX to hide unclear ownership. If no one owns the state, the store boundary is wrong.
- Avoid duplicated observable flags that can drift from the data they describe.
- Generated files are outputs, not design documents.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [state-management-basics](../../references/state-management-basics.md)
- [mobile-testing-baseline](../../references/mobile-testing-baseline.md)
