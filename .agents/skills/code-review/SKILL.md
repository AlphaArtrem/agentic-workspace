---
name: workspace:code-review
description: Use when reviewing code for correctness, risk, maintainability, and missing validation, with findings prioritized by severity.
---

# Code Review

## Goal

Produce actionable findings, not a vague summary.

## Workflow

1. Read the diff in context.
   Understand the affected behavior, not just the changed lines.
2. Review evidence first.
   Check tests, validation output, and any linked design or planning notes.
3. Inspect the main risk axes.
   Correctness, architecture, maintainability, security, performance, and operational safety.
4. Prioritize findings.
   Lead with merge-blocking or behavior-changing issues.
5. Call out missing proof.
   If tests or validation are absent, treat that as a review concern when risk warrants it.
6. Keep the summary brief.
   Findings come first; overview is secondary.

## Output

For each finding, include:

- severity
- what is wrong
- why it matters
- where it appears
- what kind of fix is needed

## Guardrails

- Do not bury blockers under advisory feedback.
- Avoid hypothetical nitpicks that do not affect correctness, safety, readability, or cost of change.
- If no findings exist, say that explicitly and note any residual risk from limited validation.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../references/ponytail-simplification-ladder.md).