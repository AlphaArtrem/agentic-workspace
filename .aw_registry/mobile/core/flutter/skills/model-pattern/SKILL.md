---
name: mobile-core-flutter:model-pattern
description: Use when creating or evolving Flutter data models so serialization, immutability, and generated code stay deliberate and maintainable.
---

# Flutter Model Pattern

## Goal

Define application models that are easy to serialize, validate, evolve, and reuse across the data and UI layers.

## Workflow

1. Choose the model role.
   Distinguish transport DTOs, persisted entities, UI-facing value objects, and state variants.
2. Keep field intent explicit.
   Required, optional, defaulted, and derived values should be obvious from the model definition.
3. Align serialization with the source contract.
   Field naming, unknown values, date handling, and nested payloads need deliberate mapping rules.
4. Prefer immutable shapes by default.
   Make changes through new instances or controlled transformation rather than mutating arbitrary fields.
5. Plan for evolution.
   New fields, legacy payloads, and compatibility cases should be handled without silent breakage.
6. Keep generated code bounded.
   Use generation where it removes real boilerplate, but do not let the codegen contract become guesswork.

## Output

For each model, define:

- model role
- field semantics
- serialization approach
- evolution strategy
- generated-code expectations

## Guardrails

- Do not mix transport quirks directly into business logic objects without a clear boundary.
- If unknown or legacy values can appear, handle them intentionally.
- Generated files are outputs, not the place to reason about the model.

## References

- [model-serialization-basics](../../references/model-serialization-basics.md)
