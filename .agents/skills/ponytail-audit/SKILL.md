---
name: workspace:ponytail-audit
description: Use when auditing a code area or repository for broad simplification opportunities, over-engineering patterns, or dependency and abstraction bloat.
---

# Ponytail Audit

## Goal

Surface the biggest opportunities to delete, simplify, or replace unnecessary complexity across a broader code area.

## Workflow

1. Define the audit surface.
   Scope the review to the repo, package, subsystem, or feature area being audited.
2. Find complexity patterns.
   Look for repeated wrappers, speculative extension points, dependency bloat, dead flexibility, and abstractions with one real use.
3. Check simpler replacements.
   For each finding, prefer reuse, standard library, platform-native capabilities, or a smaller direct implementation.
4. Separate debt from rigor.
   Keep complexity that is required for security, contracts, isolation, migrations, observability, accessibility, or operational safety.
5. Rank by simplification value.
   Lead with the findings that cut the most files, layers, or dependency surface with the least risk.
6. Recommend the next reduction pass.
   End with the most defensible simplification sequence rather than an undifferentiated list of complaints.

## Output

Summarize:

- the audited scope
- highest-value simplification findings
- what can be deleted, reused, or replaced
- what complexity is justified and should remain
- recommended next cleanup steps

## Guardrails

- Do not treat all complexity as waste; some of it protects correctness or safety.
- Keep findings concrete enough that an engineer could act on them without re-auditing the same surface.
- Use the shared doctrine in [ponytail-simplification-ladder](../../references/ponytail-simplification-ladder.md).
