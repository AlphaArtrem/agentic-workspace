---
name: platform-frontend:i18n-review
description: Use when reviewing frontend changes for hardcoded strings, translation readiness, formatting, and locale-safe UI behavior.
---

# Frontend I18n Review

## Goal

Keep user-facing frontend content localizable, consistently formatted, and safe for multiple locales.

## Workflow

1. Scan for user-facing strings.
   Check templates, computed display text, labels, placeholders, titles, and error copy.
2. Review formatting paths.
   Dates, numbers, plural forms, and interpolated content should use locale-aware formatting patterns.
3. Check key structure and reuse.
   Translation keys should stay organized enough to maintain, search, and update safely.
4. Review accessibility copy too.
   Labels, alt text, descriptions, and status messages need the same localization discipline as visible text.
5. Check layout implications.
   Note places where longer strings or different scripts may break truncation or spacing assumptions.
6. Report localization regressions clearly.
   Distinguish hard blockers from follow-up cleanup.

## Output

Provide:

- i18n issues found
- affected text surfaces
- severity
- evidence
- remediation direction

## Guardrails

- Do not reduce i18n review to a string search only; formatting and layout matter too.
- One hardcoded string in a critical control can be more important than several minor internal labels.
- Locale-safe UI behavior includes accessibility text, not just visible headings.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [i18n-baseline](../../references/i18n-baseline.md)
- [frontend-review-checklist](../../references/frontend-review-checklist.md)
