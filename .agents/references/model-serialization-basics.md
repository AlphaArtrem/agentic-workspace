# Model Serialization Basics

Flutter model layers should make serialization rules explicit enough that payload changes do not silently corrupt behavior.

## Checks

- field names and optionality are intentional
- unknown values have a safe plan
- date and enum handling is explicit
- generated serialization is bounded by clear source models
- transport quirks do not leak everywhere
- generated `json_serializable`, `.g.dart`, and `.freezed.dart` outputs are not edited by hand
- unknown enum values and legacy payloads have an intentional fallback
- custom converters are used for non-trivial dates, identifiers, nested maps, and wire-format quirks
- immutable models expose `copyWith` or explicit transformation paths

## Generated Model Discipline

- Source files own the model contract. Generated files should be reproducible from the declared annotations and build command.
- Freezed or sealed classes are appropriate when the model represents variants or UI state, not just to hide unclear data shape.
- Serialization tests should include representative current and legacy payloads.

## Review Question

- If the backend adds or omits a field, how does this model behave?
