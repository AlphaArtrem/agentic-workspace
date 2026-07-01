---
name: platform-design:figma-implement
description: Use when turning a design artifact into implementation so layout, tokens, components, and responsive behavior are extracted deliberately instead of approximated.
---

# Design Artifact Implementation

## Goal

Translate a design source into production-ready UI without losing structure, states, or system consistency.

## Workflow

1. Confirm the source artifact.
   Make sure the exact frame, screen, or design file being implemented is the one the user means.
2. Extract before coding.
   Record hierarchy, spacing, type, states, links, icons, and responsive intent from the design instead of relying on memory.
3. Map design decisions to system primitives.
   Use shared tokens and components wherever the design calls for common interface patterns.
4. Define responsive behavior explicitly.
   If the artifact shows one viewport, document how the layout should adapt for smaller and larger screens.
5. Implement section by section.
   Validate each major block against the design source as you go rather than checking only at the end.
6. Run a fidelity pass.
   Compare the result to the design source and note any intentional deviations.

## Output

For a design-to-code handoff, provide:

- confirmed source artifact
- extracted layout and component notes
- token and component mapping choices
- responsive behavior notes
- fidelity verification summary

## Guardrails

- Do not start coding against an unconfirmed or ambiguous frame.
- Avoid hardcoded visual values when an existing token or component should own them.
- If the design source conflicts with system constraints, document the tradeoff explicitly.

## References

- [design-tokens](../../references/design-tokens.md)
- [component-inventory](../../references/component-inventory.md)
- [responsive-patterns](../../references/responsive-patterns.md)
