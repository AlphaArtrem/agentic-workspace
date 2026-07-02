---
name: platform-design:component-implementation-patterns
description: Use when implementing or reviewing design-system components so API shape, states, composition, and ownership boundaries stay consistent.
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

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).