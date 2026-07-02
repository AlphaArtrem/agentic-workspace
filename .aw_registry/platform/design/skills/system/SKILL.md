---
name: platform-design:system
description: Use when defining or reviewing a shared design system so tokens, components, accessibility, and responsive behavior stay consistent.
---

# Design System

## Goal

Create a shared UI foundation that keeps product teams consistent without locking them into one feature team or implementation detail.

## Workflow

1. Start with tokens.
   Define color, type, spacing, radius, motion, and elevation as reusable system primitives.
2. Build a component inventory.
   Identify the shared controls, layouts, feedback states, and content patterns that appear repeatedly.
3. Define state behavior.
   Document hover, focus, disabled, loading, error, empty, and dark-surface behavior where relevant.
4. Bake in accessibility from the start.
   Ensure contrast, keyboard support, semantics, and readable type scales are part of the component baseline.
5. Design for responsiveness.
   Specify how tokens and components adapt across viewport sizes and density constraints.
6. Keep the system governed.
   Record what is canonical, what is experimental, and what must not be reimplemented locally.

## Output

Produce or review:

- token foundations
- component inventory
- interaction and state rules
- accessibility baseline
- responsive guidance

## Guardrails

- Do not let product teams bypass tokens for routine styling choices.
- Avoid component sprawl when one flexible primitive would do.
- A design system is incomplete if it only defines happy-path visuals.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [design-tokens](../../references/design-tokens.md)
- [component-inventory](../../references/component-inventory.md)
- [accessibility-baseline](../../references/accessibility-baseline.md)
- [responsive-patterns](../../references/responsive-patterns.md)
