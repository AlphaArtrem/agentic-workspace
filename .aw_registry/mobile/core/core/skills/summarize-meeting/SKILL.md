---
name: mobile-core:summarize-meeting
description: Use when turning meeting transcripts or notes into clear summaries with decisions, action items, and open questions.
---

# Summarize Meeting

## Goal

Convert raw meeting content into structured notes that help non-attendees catch up and attendees follow through.

## Workflow

1. Read the full input.
   Use the transcript, notes, or recording summary as the source of truth before drafting.
2. Identify the key discussion topics.
   Separate major themes, decisions, unresolved questions, and tangents.
3. Extract decisions and actions.
   Be explicit about what was decided, who owns next steps, and when they are due if known.
4. Keep the summary readable.
   Use plain language and structure so someone can skim it quickly.
5. Preserve uncertainty.
   Distinguish decisions from open questions or unresolved debates.
6. Save the most useful context.
   Include only details that help coordination, roadmap understanding, or delivery follow-through.

## Output

Produce:

- date and participants if known
- topic
- summary bullets
- decisions made
- action items
- open questions

## Guardrails

- Do not add opinions or conclusions that were not in the meeting.
- A summary should prioritize decisions and next steps over verbatim detail.
- If ownership is unclear, say so rather than inventing it.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [release-notes-template](../../references/release-notes-template.md)
