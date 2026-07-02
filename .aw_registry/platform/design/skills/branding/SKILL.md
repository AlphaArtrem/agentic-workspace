---
name: platform-design:branding
description: Use when creating or reviewing brand identity systems so logos, color, typography, and voice stay coherent across product and marketing surfaces.
---

# Branding

## Goal

Build a brand system that scales from tiny interface touchpoints to broader communication without losing clarity.

## Workflow

1. Define the strategic base.
   Clarify audience, positioning, personality, and the role the identity needs to play.
2. Design the brand system, not just the logo.
   Consider mark, wordmark, color system, type hierarchy, and application rules together.
3. Test at the smallest sizes first.
   Check recognizability in favicon, app icon, compact navigation, and small surface contexts.
4. Build a usable palette.
   Define primary, neutral, accent, and functional colors that work as a system.
5. Document usage boundaries.
   Include allowed variants, clear space, scale limits, and misuse examples.
6. Verify accessibility and product fit.
   Brand expression should remain readable and usable inside product interfaces, not just marketing artboards.

## Output

Produce:

- brand strategy summary
- logo and mark rules
- color and typography system
- application guidance
- validation notes for small-size and accessible use

## Guardrails

- Do not begin with visual styling if the brand position is still unclear.
- Avoid identity choices that only work on one background or one layout.
- Product branding should support usability, not compete with it.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [design-tokens](../../references/design-tokens.md)
- [design-review-rubric](../../references/design-review-rubric.md)
