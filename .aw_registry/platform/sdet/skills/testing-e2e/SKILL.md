---
name: platform-sdet:testing-e2e
description: Use when defining end-to-end coverage so user workflows, environment setup, and selector strategy remain intentional.
---

# End-To-End Testing

## Goal

Cover the most important user journeys with tests that exercise integrated behavior without becoming the only testing layer.

## Workflow

1. Choose the user journey.
   Start from the workflow that matters most to users or release risk.
2. Keep the scenario behavior-focused.
   Steps should describe user intent and system outcomes rather than internal implementation details.
3. Stabilize the environment.
   Record auth, data setup, routing, and external dependencies needed for the run.
4. Use durable selectors and checkpoints.
   Prefer selectors and assertions that survive cosmetic refactors.
5. Limit the scope per test.
   One end-to-end test should prove one coherent flow, not every edge case in the system.
6. Pair with lower-level tests.
   Leave deep branching, error matrices, and unit logic to lower layers when possible.

## Structure Guidance

- Use a Page Object or screen-object layer when repeated selectors, navigation helpers, or workflow actions appear across tests.
- Keep Page Objects thin: expose user-meaningful actions and assertions, not every DOM node or implementation detail.
- Prefer Playwright-style durable locators based on roles, labels, stable test identifiers, and visible user outcomes.
- Store setup should be explicit: accounts, roles, tenant or workspace, feature flags, seeded records, mocked dependencies, and cleanup.
- Capture traces, screenshots, videos, request logs, or console output for flows that are flaky, high-risk, or hard to reproduce.
- Separate smoke tests, critical-path tests, regression tests, and exploratory helpers so release gates are understandable.

## Output

For each E2E scenario, provide:

- journey covered
- setup and teardown needs
- key steps
- expected user-visible outcomes
- environment assumptions
- Page Object or selector strategy when automation is involved

## Guardrails

- Avoid turning E2E tests into broad integration dumps.
- If a scenario is flaky because setup is unclear, fix the setup before adding more assertions.
- End-to-end coverage should complement, not replace, API and lower-level tests.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [e2e-scope](../../references/e2e-scope.md)
- [test-scenario-template](../../references/test-scenario-template.md)
