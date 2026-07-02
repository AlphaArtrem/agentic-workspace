---
name: platform-frontend:accessibility-semantic-implementation
description: Use when implementing frontend UI so semantic structure, labels, roles, focus behavior, and assistive relationships are built in rather than patched later.
---

# Accessibility Semantic Implementation

## Goal

Build semantics into frontend implementation from the start so assistive technology, keyboard behavior, and content structure remain trustworthy without post hoc ARIA patching.

## Workflow

1. Start from native structure.
   Prefer semantic HTML elements and meaningful document structure before reaching for custom roles or ARIA attributes.
2. Define accessible names and relationships.
   Controls, inputs, errors, descriptions, regions, and live updates should have understandable labels and explicit relationships.
3. Review focus and reading order.
   Keyboard users and assistive technology should encounter content in the same logical sequence the UI intends.
4. Treat dynamic UI as semantic state changes.
   Dialogs, menus, tabs, accordions, and status regions need role, focus, and announcement behavior that changes correctly as the UI changes.
5. Keep visual and semantic intent aligned.
   A heading that looks important, a button that looks actionable, or an error that looks blocking should have matching semantic treatment.
6. Verify with real interaction paths.
   Check keyboard navigation, assistive naming, and state transitions in representative flows rather than only static markup snapshots.

## Semantic Implementation Surface

- native element choice
- heading and landmark structure
- labels, descriptions, and error relationships
- focus order and keyboard interaction
- dynamic role and announcement behavior
- alignment between visual and semantic intent

## Output

Produce:

- semantic structure summary
- naming and relationship notes
- dynamic-state behavior
- focus and keyboard expectations
- verification guidance

## Guardrails

- Do not use ARIA to simulate semantics that native structure already provides.
- If a control’s label or role would confuse a screen-reader user, the implementation is incomplete even if it looks correct.
- Dynamic UI needs semantic state transitions, not just visual ones.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).