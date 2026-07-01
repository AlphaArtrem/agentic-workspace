# Component Inventory

Shared components should cover the recurring UI patterns that teams would otherwise rebuild inconsistently.

## Typical Inventory Areas

- actions: buttons, icon buttons, menus
- form controls: input, select, checkbox, radio, toggle, textarea
- feedback: alert, toast, badge, empty state, skeleton
- containers: card, panel, modal, drawer, sheet
- navigation: tabs, breadcrumbs, pagination, stepper
- data display: table, list item, stat block, key-value row

## Inventory Rules

- Prefer extending shared primitives over creating near-duplicate variants.
- Document when custom composition is expected instead of a new component.
- Include loading, disabled, error, and compact variants where the pattern is common.

## Review Questions

- Is this pattern common enough to belong in the shared kit?
- Could an existing primitive solve this with composition?
- Are accessibility and responsive states defined?
