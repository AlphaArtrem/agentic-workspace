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

## Extraction Checklist

- hierarchy: frames, groups, repeated components, landmarks, and content order
- layout: constraints, grids, auto-layout direction, gaps, padding, alignment, min and max sizes, and overflow behavior
- typography: family, size, weight, line height, casing, truncation, and responsive scale
- visual tokens: color roles, surfaces, borders, shadows, radius, icons, imagery, and opacity
- interaction states: default, hover, focus, pressed, disabled, selected, loading, empty, and error
- responsive rules: mobile, tablet, desktop, density, safe areas, and text scaling
- accessibility: reading order, contrast, semantic labels, focus behavior, and reduced-motion considerations

## Implementation Discipline

- Convert repeated design elements to existing components or a reusable component only when repetition and ownership justify it.
- Use design tokens where available and record any token gaps rather than hardcoding a near match silently.
- Verify with screenshots at target breakpoints and state variants before claiming fidelity.
- Preserve content hierarchy even when responsive layout changes the visual arrangement.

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

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [design-tokens](../../references/design-tokens.md)
- [component-inventory](../../references/component-inventory.md)
- [responsive-patterns](../../references/responsive-patterns.md)
