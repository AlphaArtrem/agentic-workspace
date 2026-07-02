---
name: platform-frontend:accessibility
description: Use when building or reviewing frontend UI for accessibility, keyboard support, semantics, and readable interaction states.
---

# Frontend Accessibility

## Goal

Keep frontend work usable for keyboard, screen-reader, and low-vision users without treating accessibility as a post-processing step.

## Workflow

1. Check semantics first.
   Prefer native elements or equivalent semantics before layering on ARIA.
2. Review keyboard behavior.
   Every interactive element should be reachable, operable, and visibly focused.
3. Verify naming and context.
   Controls, landmarks, errors, and dynamic regions need understandable accessible names and relationships.
4. Check contrast and state visibility.
   Focus, hover, disabled, selected, and error states must remain distinguishable.
5. Review overlays and dynamic UI.
   Dialogs, menus, drawers, and popovers need focus management and exit behavior that make sense.
6. Pair automated and manual verification.
   Use tools for broad detection, then manually validate critical user flows.

## Output

Provide:

- affected accessibility surface
- findings or risks
- WCAG-style concern area
- evidence
- remediation direction

## Guardrails

- Do not use ARIA to patch over avoidable semantic mistakes.
- Missing keyboard or focus support is higher priority than cosmetic polish.
- Automated tools help, but they do not replace human review of interaction flow.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [accessibility-checklist](../../references/accessibility-checklist.md)
