---
name: workspace:frontend-review
description: Use when reviewing user-interface changes for design-system consistency, accessibility, responsive behavior, and visual polish.
---

# Frontend Review

## Goal

Check whether the UI change is coherent, usable, and consistent with the product's existing standards.

## Checklist

### Structure and Consistency

- Reuse shared UI primitives, tokens, and layout patterns where the repo provides them.
- Avoid one-off styling when an established pattern already exists.
- Keep component boundaries readable and responsibilities clear.

### Accessibility

- Confirm semantics, labels, focus behavior, keyboard access, and sufficient contrast.
- Check interactive controls for disabled, loading, empty, and error states.

### Responsive Behavior

- Verify key layouts at mobile, tablet, and desktop widths.
- Watch for overflow, clipped text, broken stacking, or hidden actions.

### Visual Quality

- Check spacing rhythm, typography hierarchy, and alignment.
- Make sure visual emphasis matches the importance of actions and information.
- Prefer tokens or shared scales for color, spacing, and radius.

### Validation Surface

- Look for UI tests or runtime proof on high-risk flows.
- If visual changes are substantial, request screenshots or manual verification notes when automated proof is absent.

## Output

Report:

- blocking usability or accessibility issues
- design-system drift
- responsive or polish issues
- missing proof for important UI behavior

## Guardrails

- Preserve the existing product language unless the task explicitly changes it.
- Do not enforce a specific UI library unless the repo already uses one.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../references/ponytail-simplification-ladder.md).