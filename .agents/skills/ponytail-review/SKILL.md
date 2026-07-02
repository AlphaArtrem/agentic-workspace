---
name: workspace:ponytail-review
description: Use when reviewing code primarily for over-engineering, unnecessary abstraction, avoidable dependencies, or a larger-than-needed implementation surface.
---

# Ponytail Review

## Goal

Find where code can become smaller, simpler, or more direct without weakening correctness or safety.

## Workflow

1. Read the change in context.
   Understand the affected behavior and the real code path before judging complexity.
2. Look for avoidable scope.
   Find speculative abstractions, wrappers, config layers, or extension points with no present need.
3. Check reuse and native options.
   Prefer existing repo helpers, standard library features, platform primitives, and already-installed dependencies over new code.
4. Separate over-engineering from legitimate rigor.
   Keep structure that exists for validation, contracts, migrations, isolation, observability, accessibility, or safety.
5. Prioritize the biggest simplifications first.
   Lead with the cuts that remove the most complexity or dependency surface.
6. End with the smaller path.
   Recommend the simplest correct replacement, not just a complaint that the code is too large.

## Output

Provide:

- over-engineered areas
- what can be removed, inlined, reused, or replaced
- why the simpler path is sufficient
- any domain constraints that justify keeping the current structure

## Guardrails

- Do not flag security, validation, rollback, compatibility, accessibility, or required behavior checks as waste.
- Prefer actionable simplification guidance over vague style commentary.
- Use the full simplification ladder and boundaries in [ponytail-simplification-ladder](../../references/ponytail-simplification-ladder.md).
