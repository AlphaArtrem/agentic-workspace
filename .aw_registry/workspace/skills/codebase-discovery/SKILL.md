---
name: workspace:codebase-discovery
description: Use when you need to locate the real implementation surface for a feature, bug, API, or workflow before editing.
---

# Codebase Discovery

## Goal

Reduce the change surface to the smallest set of files that actually control the behavior.

## Workflow

1. Start from the user-visible behavior or failing symptom.
2. Search for concrete anchors.
   Use route names, UI strings, API paths, config keys, error messages, or test names.
3. Trace inward.
   Follow entry points into handlers, services, models, shared utilities, and tests.
4. Identify boundaries.
   Separate public interfaces from internal helpers, and active code from dead or legacy paths.
5. Find the existing validation surface.
   Locate the nearest unit, integration, contract, or end-to-end tests that already exercise the area.
6. Produce a change map.
   Name the likely files to read first, the likely files to modify, and the files that should remain untouched.

## Output

Return a concise discovery map with:

- behavior or scope being traced
- likely entry points
- likely implementation files
- existing tests or validation hooks
- open uncertainties

## Guardrails

- Prefer exact searches over broad guessing.
- Distinguish evidence from inference.
- Stop broadening the search once the fault or feature surface is concrete enough to act on.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../references/ponytail-simplification-ladder.md).