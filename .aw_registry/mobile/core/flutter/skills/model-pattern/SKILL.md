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

## Serialization And Generation Rules

- Prefer immutable models for data crossing service, store, and UI boundaries. Use `copyWith` or explicit transformation functions instead of mutating shared instances.
- Use generated serialization only from source models that reviewers can understand. `json_serializable`, `.g.dart`, and `.freezed.dart` outputs should be regenerated, not edited by hand.
- Treat Freezed unions or sealed classes as state and result contracts when the domain has mutually exclusive cases such as `loading`, `data`, `empty`, and `error`.
- Define custom converters for dates, money, identifiers, nested payloads, or backend-specific encodings instead of sprinkling parsing logic through services and widgets.
- Handle unknown enum values and legacy payloads intentionally. Prefer an `unknown` or fallback variant when the source can add values independently of the app release.
- Keep transport DTOs separate from domain models when API naming, optionality, or backward-compatibility concerns would otherwise leak into business logic.
- Document required fields, defaults, nullable fields, and derived values in the source model through constructors, annotations, or comments where ambiguity remains.

## Evolution Checklist

- new optional field has a default or null behavior
- renamed field has a compatibility window or migration
- removed field does not break old cached or persisted payloads
- enum expansion has an unknown-value strategy
- date and timezone conversion is deterministic
- tests cover serialization, deserialization, `copyWith`, equality, and representative legacy payloads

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

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [model-serialization-basics](../../references/model-serialization-basics.md)
