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

## References

- [mobile-design-system](../../references/mobile-design-system.md)
- [state-management-basics](../../references/state-management-basics.md)
