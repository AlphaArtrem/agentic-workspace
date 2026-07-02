---
name: platform-review:pr-diff-intake
description: Use when starting a pull request review so metadata, changed files, diff shape, and review inputs are gathered consistently before deeper analysis.
---

# PR Diff Intake

## Goal

Start PR review from a consistent evidence packet instead of jumping straight into findings with incomplete or stale change context.

## Workflow

1. Capture the review target.
   Identify the PR, branch diff, commit range, or patch source being reviewed and confirm which revision is authoritative.
2. Gather the basic review packet.
   Collect metadata such as title, author, base and head revisions, changed files, and high-level diff statistics.
3. Stage changed-file context.
   Make sure reviewers can inspect current file contents, not just truncated patch snippets or summary metadata.
4. Separate deleted, renamed, generated, and binary paths.
   These need different review treatment and should not be mixed with ordinary source changes.
5. Record fetch gaps explicitly.
   If a file, patch, or metadata source could not be loaded, mark that gap so downstream review steps do not silently assume completeness.
6. Emit a stable intake summary.
   Produce a concise change map that later scope, risk, and specialist reviews can consume without redoing intake.

## Intake Surface

- review target and revision
- changed files and change types
- diff size and concentration
- generated, binary, renamed, or deleted paths
- missing evidence or fetch gaps
- staged inputs for downstream review

## Output

Produce:

- review target summary
- changed-file inventory
- revision identifiers
- notable diff characteristics
- evidence gaps
- recommended next review step

## Guardrails

- Do not treat patch snippets alone as sufficient when full-file context is needed.
- Intake should expose uncertainty instead of hiding incomplete fetches behind a clean summary.
- A downstream review cannot be stronger than the intake evidence it started from.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).