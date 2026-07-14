---
name: workspace:ponytail-audit
description: Use when auditing a code area or repository for broad simplification opportunities, over-engineering patterns, or dependency and abstraction bloat.
---

# Ponytail Audit

## Goal

Rank the biggest opportunities to delete, simplify, or replace unnecessary complexity across a code area, judged against the [ponytail-simplification-ladder](../../references/ponytail-simplification-ladder.md).

## Workflow

1. Scope the audit surface: repo, package, subsystem, or feature area.
2. Sweep for the ladder's Avoid patterns: repeated wrappers, speculative extension points, dependency bloat, abstractions with one real use.
3. For each finding, name the simpler replacement from the ladder.
4. Drop findings protected by the ladder's Hard Boundaries.
5. Rank by simplification value: the most files, layers, or dependency surface removed for the least risk.
6. End with a recommended cleanup sequence, not an undifferentiated list of complaints.

## Output

Summarize:

- the audited scope
- ranked findings: what to delete, reuse, or replace, and why the simpler path suffices
- justified complexity that stays, with the hard boundary that protects it
- the recommended cleanup sequence

## Guardrails

- Findings must be concrete enough to act on without re-auditing the same surface.
- Do not count Hard Boundary structure as waste.
