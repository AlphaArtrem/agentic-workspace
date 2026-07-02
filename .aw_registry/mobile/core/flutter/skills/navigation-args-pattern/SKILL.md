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

## Route Contract Rules

- Define argument objects near the receiving screen or route registration so the owner of the data contract is obvious.
- Use a typed argument class or sealed union once a screen supports multiple entry modes, optional preloaded data, or deep-link defaults.
- Validate required fields at route entry. Fail loudly in development and surface a controlled fallback in production when external links are malformed.
- Keep route arguments small. Pass identifiers and initial display hints rather than large mutable domain objects unless offline or draft behavior requires a snapshot.
- Type pop results as deliberately as push arguments. Callers should handle success, cancel, and failure outcomes explicitly when the route returns data.
- Deep links, notifications, replacement navigation, and in-app pushes should converge on the same route contract rather than creating separate parsing behavior.

## Verification Cases

- required arguments are accepted and visible to the screen
- missing or malformed arguments follow the documented fallback
- optional arguments use defaults consistently
- deep-link and in-app entry produce equivalent screen state
- pop result is typed and handled by the caller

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

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [state-management-basics](../../references/state-management-basics.md)
