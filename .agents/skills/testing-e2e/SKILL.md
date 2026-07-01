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

## Output

For each E2E scenario, provide:

- journey covered
- setup and teardown needs
- key steps
- expected user-visible outcomes
- environment assumptions

## Guardrails

- Avoid turning E2E tests into broad integration dumps.
- If a scenario is flaky because setup is unclear, fix the setup before adding more assertions.
- End-to-end coverage should complement, not replace, API and lower-level tests.

## References

- [e2e-scope](../../references/e2e-scope.md)
- [test-scenario-template](../../references/test-scenario-template.md)
