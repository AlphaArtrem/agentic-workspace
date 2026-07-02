---
name: mobile-core:release-notes
description: Use when turning shipped work into clear user-facing or stakeholder-facing release notes.
---

# Release Notes

## Goal

Translate shipped changes into concise notes that explain what changed, who benefits, and whether any action is required.

## Workflow

1. Gather source material.
   Read tickets, changelogs, PR summaries, or shipped-scope notes before writing.
2. Categorize changes.
   Separate new capabilities, improvements, fixes, deprecations, and breaking changes.
3. Lead with user impact.
   Describe the benefit or visible outcome before the implementation details.
4. Keep entries concise.
   Most items should fit in one to three sentences.
5. Call out required action.
   If a change needs migration, setup, or changed expectations, make it obvious.
6. Match the audience.
   User-facing notes, internal rollout notes, and developer-facing notes may need different wording, but the structure should stay clear.

## Output

Produce release notes with:

- version or date header
- categorized changes
- optional action-required section
- audience-appropriate language

## Guardrails

- Do not leak ticket IDs, internal codenames, or implementation jargon into user-facing notes.
- Avoid overstating small fixes as major launches.
- If a change requires action, it belongs in a visible section rather than buried in prose.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [release-notes-template](../../references/release-notes-template.md)
