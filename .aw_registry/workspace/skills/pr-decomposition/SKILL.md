---
name: workspace:pr-decomposition
description: Use when a planned or existing change is too large and needs to be split into smaller, reviewable, low-risk increments.
---

# PR Decomposition

## Goal

Break work into small, independently understandable changes.

## Workflow

1. Find the user-visible slice boundaries.
   Prefer vertical slices that deliver or prepare concrete behavior.
2. Separate foundational work from feature exposure.
   Schema, config, or interface preparation should be tied to the first verifiable behavior whenever possible.
3. Order by dependency.
   Each slice should build on already-landed code, not future work.
4. Keep each PR reviewable.
   Favor coherent diffs over arbitrary line-count caps, but split aggressively once reasoning becomes difficult.
5. Define the contract of each slice.
   State what is safe to merge after each increment.
6. Identify the final cleanup slice.
   Remove temporary guards, feature flags, or compatibility shims when no longer needed.

## Output

Produce a short stacked plan with:

- PR titles or slice names
- goal of each slice
- dependencies
- validation per slice

## Guardrails

- Avoid horizontal splits like "all backend first, all frontend later" unless the repo architecture truly requires it.
- Do not leave a slice in a broken or unreviewable state.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../references/ponytail-simplification-ladder.md).