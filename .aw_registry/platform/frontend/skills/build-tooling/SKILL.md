---
name: platform-frontend:build-tooling
description: Use when configuring or reviewing frontend build tooling so bundler boundaries, environment handling, code splitting, and build verification stay explicit.
---

# Frontend Build Tooling

## Goal

Keep frontend build configuration understandable and changeable without turning bundler behavior, environment wiring, and output characteristics into opaque folklore.

## Workflow

1. Clarify the build responsibilities.
   Separate transpilation, bundling, asset handling, environment injection, source maps, and deploy-target concerns before editing config.
2. Prefer shared boundaries where they are justified.
   Reuse common build helpers or presets only when their contract is visible and they reduce duplication without hiding critical behavior.
3. Review output behavior explicitly.
   Check chunking, cacheability, source-map policy, asset naming, and runtime loading expectations instead of treating them as default side effects.
4. Keep environment handling safe.
   Make it obvious which variables are build-time, runtime, public, secret, or environment-specific.
5. Check dev/build parity.
   Local development, preview, CI, and production should differ intentionally rather than accidentally through drifting flags or plugins.
6. Verify the config with real build evidence.
   Run the relevant build, inspect the output shape, and confirm that warnings, source maps, and bundle behavior match the intended contract.

## Build Tooling Review Surface

- bundler and plugin responsibilities
- environment and secret boundaries
- chunking and asset output policy
- source-map and debug artifact handling
- shared config or preset ownership
- build verification commands and artifacts

## Output

Produce:

- build responsibility map
- config boundary decisions
- output and caching expectations
- environment-handling notes
- verification plan

## Guardrails

- Do not hide critical build behavior inside shared wrappers that no consumer can reason about.
- A build config change is incomplete if its output shape is not verified.
- Public bundle configuration must never assume secret build inputs can safely leak to clients.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).