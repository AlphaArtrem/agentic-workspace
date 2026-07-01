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

## References

- [mobile-design-system](../../references/mobile-design-system.md)
- [mobile-testing-baseline](../../references/mobile-testing-baseline.md)
