---
name: platform-frontend:code-reviewer
description: Use when reviewing frontend changes across architecture, i18n, accessibility, and client-side security concerns as one coordinated review pass.
---

# Frontend Code Reviewer

## Goal

Run a structured frontend review that looks across the main quality lenses without turning into orchestration theater.

## Workflow

1. Establish the review scope.
   Identify the changed UI areas, shared utilities, routes, and user-facing text or state changes.
2. Review core frontend structure.
   Check layering, state ownership, side effects, and framework-safe composition.
3. Review content and localization.
   Look for hardcoded strings, fragile formatting, and missing translation hooks.
4. Review design and accessibility.
   Confirm component usage, token discipline, and accessible interaction patterns.
5. Review client-side security.
   Check rendering, unsafe DOM patterns, redirects, storage, and user-controlled URLs.
6. Consolidate findings by severity.
   Group related findings, note blockers first, and make the next action clear.

## Output

Provide:

- review scope
- findings by severity
- cross-cutting patterns noticed
- final frontend review verdict

## Guardrails

- Do not hide important findings behind separate reviewer personas.
- Keep the report findings-oriented, not checklist-dump oriented.
- Only escalate a theme when the code actually shows it.

## References

- [frontend-review-checklist](../../references/frontend-review-checklist.md)
- [i18n-baseline](../../references/i18n-baseline.md)
- [accessibility-checklist](../../references/accessibility-checklist.md)
