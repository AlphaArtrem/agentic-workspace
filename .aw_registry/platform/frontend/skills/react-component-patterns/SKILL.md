---
name: platform-frontend:react-component-patterns
description: Use when building or reviewing React components so state ownership, composition, effects, and public APIs stay predictable and testable.
---

# React Component Patterns

## Goal

Build React components with clear ownership of state, effects, and public APIs instead of accumulating behavior that is hard to test, reuse, or explain.

## Workflow

1. Start from the component boundary.
   Decide whether the unit is presentational, feature-level, stateful, or a thin wrapper around another abstraction before adding hooks and props.
2. Place state deliberately.
   Separate local UI state, derived state, server state, and URL or navigation state so one source of truth remains obvious.
3. Keep effects narrow and justified.
   Every effect should have a clear trigger, cleanup behavior, and reason to exist instead of becoming a catch-all for orchestration.
4. Design the public API for composition.
   Props, children, events, and composition points should make common extension paths easy without leaking internal implementation detail.
5. Keep accessibility and semantics inside the pattern.
   Components should expose usable structure, focus behavior, and naming expectations as part of their design, not as afterthoughts.
6. Verify behavior at the right layer.
   Test component contracts and user-observable outcomes rather than coupling tests to hook internals or rendering trivia.

## Component Review Surface

- component purpose and boundary
- state ownership and duplication risks
- effect discipline and cleanup
- prop and composition API clarity
- semantic and accessibility expectations
- contract-focused testing strategy

## Output

Produce:

- component role
- state and effect boundaries
- API and composition notes
- accessibility expectations
- verification plan

## Guardrails

- Do not use effects to orchestrate logic that should be handled by clearer state transitions or event handlers.
- A reusable component should not require consumers to understand its internals to use it safely.
- If state exists in more than one place, the ownership rule should be explicit.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).