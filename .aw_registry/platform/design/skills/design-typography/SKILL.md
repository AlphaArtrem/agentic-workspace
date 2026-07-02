---
name: platform-design:design-typography
description: Use when defining or reviewing typography systems so hierarchy, readability, and semantic use of text styles stay deliberate across product surfaces.
---

# Design Typography

## Goal

Create typography guidance that produces readable interfaces with clear hierarchy instead of treating font choices, sizes, and spacing as isolated style decisions.

## Workflow

1. Start from content roles.
   Define headings, body, labels, captions, data text, and helper text by the job they perform before picking scale values.
2. Build hierarchy deliberately.
   Use weight, size, line height, and spacing to communicate structure without relying on color or decoration alone.
3. Optimize for reading conditions.
   Consider density, line length, contrast, device size, and scan behavior when choosing type scale and rhythm.
4. Tie typography to tokens.
   Prefer a small, named set of reusable text styles rather than one-off pixel values scattered through implementations.
5. Review semantic use, not just appearance.
   A visually correct screen can still be wrong if heading levels, emphasis, or supporting text roles are inconsistent.
6. Verify implementation fidelity.
   Check that code uses the intended tokens or styles and that responsive changes preserve hierarchy instead of collapsing it.

## Typography Review Surface

- content roles and text hierarchy
- size, weight, and line-height scale
- spacing rhythm around text blocks
- line length and readability
- token naming and reuse
- semantic consistency in implementation

## Output

Produce:

- typography role map
- scale and rhythm decisions
- readability constraints
- tokenization approach
- implementation review notes

## Guardrails

- Do not create visual hierarchy with arbitrary font sizes that lack semantic meaning.
- A typography system should optimize for reading, not just brand distinctiveness.
- If two text roles are used differently but styled the same, the system is underspecified.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).