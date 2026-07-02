---
name: platform-frontend:vitest-setup
description: Use when setting up or reviewing Vitest infrastructure so test environment, mocks, helpers, and execution boundaries stay consistent.
---

# Vitest Setup

## Goal

Establish frontend test infrastructure that is easy to extend, explicit about environment assumptions, and stable enough for broad team use.

## Workflow

1. Check the current test surface.
   Identify whether the app already has a runner, setup file, shared helpers, or a competing legacy test stack.
2. Define the runtime environment.
   Be explicit about whether tests need DOM APIs, browser-like globals, server-like execution, or framework adapters.
3. Keep setup concerns centralized.
   Put shared environment setup, reusable stubs, render helpers, and common mocks in stable support files instead of duplicating them across tests.
4. Separate infrastructure from test behavior.
   Runner configuration, aliases, coverage, and environment setup belong in test infrastructure; feature-specific assertions belong in test files.
5. Review mocking discipline.
   Mock external boundaries deliberately while still exercising real component, composable, or state behavior where possible.
6. Verify the first consumer path.
   Prove that the setup works with at least one representative test flow before claiming the infrastructure is ready.

## Setup Review Surface

- runner and environment choice
- setup file responsibilities
- path aliases and transform behavior
- shared helpers and mock factories
- coverage and watch-mode expectations
- first representative test path

## Output

Document:

- runtime environment
- setup file boundary
- shared helper strategy
- mocking policy
- coverage and execution commands
- verification proof

## Guardrails

- Do not mix unrelated framework or runner assumptions in the same default setup.
- A shared helper library should reduce duplication, not hide test meaning.
- If the first test only passes because every dependency is mocked away, the setup is too artificial.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).