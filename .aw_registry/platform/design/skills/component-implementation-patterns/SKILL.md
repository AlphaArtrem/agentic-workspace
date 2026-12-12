---
name: platform-design:component-implementation-patterns
description: Use when implementing or reviewing design-system components: API shape, interaction states, composition, and ownership boundaries.
---

# Component Implementation Patterns

## Goal

Turn design-system components into reusable implementation primitives without letting API drift, state inconsistency, or one-off variations erode the system.

## Workflow

1. Start from the component role.
   Define what the component is responsible for, which design-system problem it solves, and where composition should stop.
2. Design the public API deliberately.
   Props, variants, slots, events, and composition points should map to real product needs rather than mirroring implementation convenience.
3. Define state behavior explicitly.
   Cover default, hover, focus, pressed, disabled, selected, loading, error, and empty behavior where relevant instead of leaving them implicit.
4. Separate primitive from product logic.
   Shared components should not absorb workflow-specific validation, navigation, or business rules that belong in features.
5. Verify composability and escape hatches.
   The component should be flexible enough for normal extension without encouraging consumers to fork or bypass it.
6. Review implementation fidelity.
   Check that tokens, semantics, interaction states, and responsive behavior all match the intended system contract.

## Implementation Surface

- component purpose and ownership
- public API boundary
- variant and state model
- slot or composition strategy
- token and semantics usage
- escape-hatch and extension rules

## Output

Produce:

- component responsibility
- API and state contract
- composition notes
- token and accessibility notes
- verification expectations

## Guardrails

- Do not expose implementation detail as public API without a stable product reason.
- A shared component should not require consumers to know its internals to use it safely.
- If every consuming team needs a special-case prop, the abstraction boundary is probably wrong.
- In a themed UI, a select or dropdown is a custom listbox built from tokens, never the native `<select>` popup: the browser draws that list in its own colours, and CSS cannot reach it on every platform. Give it a trigger button with `aria-haspopup="listbox"` and `aria-expanded`, focusable `role="option"` items with `aria-selected`, a visible selection mark, hover and focus states, and close it on Escape, on selection, and on a click outside.
