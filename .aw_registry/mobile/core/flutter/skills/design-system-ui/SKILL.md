---
name: mobile-core-flutter:design-system-ui
description: Use when building Flutter UI with a shared design system so components, theming, semantics, and layout tokens remain consistent.
---

# Mobile Design System UI

## Goal

Build Flutter UI with shared components and theme tokens instead of one-off widgets and hardcoded visual values.

## Workflow

1. Start from shared primitives.
   Choose the existing button, field, card, list, and surface patterns before creating local variants.
2. Use theme and token layers.
   Colors, text styles, spacing, elevation, and radius should come from the shared theme contract.
3. Keep semantics and states in view.
   Shared components still need meaningful accessibility labels, focus, disabled, loading, and error behavior.
4. Preserve responsive and platform fit.
   The design system should adapt to different screen sizes and mobile input expectations without hardcoding one device.
5. Document justified exceptions.
   If a screen truly needs custom UI, explain why the system primitive is insufficient.
6. Review consistency over time.
   Design-system usage is not one screen at a time; it is a cumulative product-quality practice.

## Implementation Rules

- Use the app theme context and design-system accessors for colors, typography, spacing, radii, shadows, and component variants. Treat hardcoded visual values as exceptions that need justification.
- Prefer shared components for buttons, text fields, banners, empty states, list rows, sheets, dialogs, navigation, and loading indicators before creating local widgets.
- Keep component state complete: default, pressed, focused, disabled, selected, loading, empty, error, and success variants should match the shared contract.
- Localize user-visible copy and avoid using display strings as test selectors. Stable keys and semantic identifiers should not depend on translated text.
- Respect safe areas, text scaling, platform gestures, keyboard appearance, and narrow devices as part of the component contract.
- When a design-system primitive is missing, document the gap and either extend the primitive generically or isolate the local custom widget so it can be promoted later.

## Review Checklist

- tokens come from the shared theme layer
- no one-off colors or text styles without rationale
- shared components are used for standard controls
- touch targets and semantics remain valid
- layout holds under text scaling and small screens
- exceptions are documented with a path back to the design system

## Output

Document:

- chosen shared primitives
- theme or token usage
- state handling
- accessibility expectations
- justified exceptions

## Guardrails

- Avoid hardcoded colors, text styles, and spacing when a theme token exists.
- Shared UI does not mean inaccessible or inflexible UI.
- Custom widgets should be the exception, not the default habit.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [mobile-design-system](../../references/mobile-design-system.md)
- [state-management-basics](../../references/state-management-basics.md)
