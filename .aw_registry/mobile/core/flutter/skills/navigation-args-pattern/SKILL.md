---
name: mobile-core-flutter:navigation-args-pattern
description: Use when passing data through Flutter navigation so route arguments, return values, and deep-link entry paths stay type-safe and maintainable.
---

# Navigation Args Pattern

## Goal

Move data through navigation in a way that is explicit, typed, and easy to evolve as screens gain new entry modes.

## Workflow

1. Put arguments near the receiving screen.
   The screen that consumes the data should own the argument shape.
2. Prefer typed argument objects.
   Even small route payloads benefit from a named structure once they outgrow one primitive value.
3. Distinguish required from optional entry data.
   Missing required arguments should fail loudly rather than producing hidden null paths.
4. Handle multiple entry shapes intentionally.
   If a screen can be opened in fundamentally different ways, use a typed union or separate route strategy.
5. Model return values too.
   When a route pops with a result, make that result type explicit to callers.
6. Keep navigation code readable.
   Route names, arguments, and pop results should tell the story without needing widget internals.

## Output

Document:

- argument owner
- argument shape
- required and optional fields
- return value type if any
- error behavior for missing or invalid args

## Guardrails

- Avoid anonymous map payloads once a route carries more than one or two meaningful values.
- Do not hide navigation contracts inside widget-local parsing logic.
- A deep-link or replacement path should respect the same argument contract as in-app navigation.

## References

- [state-management-basics](../../references/state-management-basics.md)
