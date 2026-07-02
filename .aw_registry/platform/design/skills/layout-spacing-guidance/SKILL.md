---
name: platform-design:layout-spacing-guidance
description: Use when defining or reviewing layout and spacing implementation so structure, density, alignment, and responsive rhythm stay consistent across screens.
---

# Layout Spacing Guidance

## Goal

Make layout and spacing decisions systematic enough that screens feel coherent across features, breakpoints, and density conditions instead of relying on ad hoc pixel tuning.

## Workflow

1. Start from structural regions.
   Identify page shell, content columns, cards, forms, lists, sidebars, and supporting panels before discussing local spacing tweaks.
2. Define spacing rhythm by scale.
   Use a small set of reusable gaps, padding, and margin steps tied to tokens instead of feature-by-feature values.
3. Check alignment and grouping.
   Spacing should reinforce information hierarchy, related content grouping, and scan flow rather than simply maximizing white space.
4. Review density and responsiveness together.
   A layout that works at one breakpoint may fail when data density, safe areas, or wrapping behavior changes.
5. Treat empty and loading states as layout surfaces.
   Spacing rules should still hold when content is missing, skeletonized, or progressively revealed.
6. Verify implementation consistency.
   Confirm that code uses the intended spacing primitives and does not drift through local overrides or nested patchwork fixes.

## Layout Review Surface

- structural regions and grouping
- spacing scale and rhythm
- alignment and edge consistency
- density and breakpoint behavior
- empty, loading, and overflow states
- implementation token usage

## Output

Produce:

- layout region map
- spacing scale decisions
- density and breakpoint notes
- alignment and grouping issues
- implementation guidance

## Guardrails

- Do not solve layout inconsistency with one-off padding adjustments unless the system rule is updated too.
- Good spacing is about structure and readability, not just adding more white space.
- If nested containers all carry their own unrelated gap logic, the layout model is underspecified.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).