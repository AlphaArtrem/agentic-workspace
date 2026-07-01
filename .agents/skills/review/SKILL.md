---
name: platform-design:review
description: Use when reviewing UI work for design-system alignment, accessibility, responsive behavior, and consistency with the intended visual system.
---

# Design Review

## Goal

Turn visual and interaction review into an evidence-based decision instead of taste-driven feedback.

## Workflow

1. Check system alignment first.
   Verify that shared tokens, components, spacing scales, and type rules were used where expected.
2. Review accessibility basics.
   Check semantic structure, keyboard access, focus visibility, contrast, and assistive labeling.
3. Review responsive behavior.
   Confirm the layout still works at the intended breakpoints and density extremes.
4. Compare implementation against intended design.
   Look for missing states, inconsistent hierarchy, and visual drift in spacing, typography, or component usage.
5. Classify findings clearly.
   Separate blocking accessibility or system issues from advisory polish notes.
6. End with a verdict.
   Approve, approve with conditions, or block based on explicit criteria.

## Output

For each review, provide:

- scope reviewed
- blocking findings
- advisory notes
- evidence or viewport coverage
- final verdict

## Guardrails

- Do not frame taste preferences as defects without a system rule or usability reason.
- Accessibility failures outrank stylistic polish concerns.
- If the design source is ambiguous, say that explicitly instead of guessing.

## References

- [accessibility-baseline](../../references/accessibility-baseline.md)
- [responsive-patterns](../../references/responsive-patterns.md)
- [design-review-rubric](../../references/design-review-rubric.md)
