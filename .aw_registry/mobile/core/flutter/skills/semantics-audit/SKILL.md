---
name: mobile-core-flutter:semantics-audit
description: Use when auditing Flutter screens for semantics, accessibility labels, and automation-friendly identifiers.
---

# Semantics Audit

## Goal

Ensure Flutter screens expose enough semantic information for accessibility tools and end-to-end automation without damaging the user experience.

## Workflow

1. Identify interactive and meaningful UI elements.
   Focus on controls, status text, lists, navigation landmarks, and dynamic content users or tests need to reference.
2. Review semantic labels and roles.
   Verify that the tree communicates purpose, state, and grouping clearly.
3. Add stable identifiers where appropriate.
   Testing or automation identifiers should support verification without replacing accessibility text.
4. Check overlays and stateful widgets.
   Dialogs, sheets, toggles, and selected states need meaningful semantic exposure.
5. Re-run with real interaction paths.
   Validate that the semantics are correct in the live screen state, not just in static build output.
6. Keep automation and accessibility aligned.
   A testing hook that breaks spoken meaning is not a good trade.

## Audit Depth

- Interactive controls expose role, name, enabled or disabled state, selected state, checked state, expanded state, and loading state when those concepts apply.
- Lists, grids, tabs, navigation bars, dialogs, sheets, snackbars, and overlays preserve traversal order and do not trap assistive technologies in hidden content.
- Dynamic values such as counts, validation errors, progress, timers, and empty states are announced or otherwise discoverable when they change user decisions.
- Custom painted, icon-only, gesture-only, and composed widgets provide semantic labels and tap targets equivalent to native controls.
- Automation identifiers are stable across copy edits and localization, while accessibility labels remain human-readable and localized.
- Tests or manual checks inspect the semantics tree for the live state being shipped, including loading, error, empty, and selected variants.

## Findings Format

- element or screen area
- missing or incorrect role, label, state, order, or identifier
- user impact for screen readers, keyboard or switch access, or automation
- concrete remediation using `Semantics`, labels, keys, focus handling, or design-system component changes

## Output

Produce:

- audited surface
- missing semantics or identifier gaps
- accessibility impact
- automation impact
- remediation notes

## Guardrails

- Do not strip accessibility text just to make automation easier.
- Identifiers should be stable and purposeful, not debug noise.
- A semantics audit is about user meaning first, automation support second.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [mobile-design-system](../../references/mobile-design-system.md)
- [mobile-testing-baseline](../../references/mobile-testing-baseline.md)
