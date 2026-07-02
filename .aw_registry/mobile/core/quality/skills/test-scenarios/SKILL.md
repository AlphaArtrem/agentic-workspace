---
name: mobile-core-quality:test-scenarios
description: Use when turning mobile feature requirements or stories into clear QA scenarios with setup, steps, and observable outcomes.
---

# Mobile Quality Test Scenarios

## Goal

Create executable mobile test scenarios that cover the main user flows, setup needs, and observable outcomes for app validation.

## Workflow

1. Start from the requirement.
   Identify the user goal, platform context, and acceptance behavior that must be proven.
2. Define the starting state.
   Record login state, device conditions, permissions, data setup, and app version or build assumptions.
3. Write the user action path.
   Keep steps ordered and concrete enough that another tester can reproduce them.
4. Make outcomes observable.
   Expected results should be visible in the app, backend effects, notifications, or supporting logs.
5. Add mobile-specific edge coverage.
   Include offline, interruption, permission, orientation, and device-state variations when relevant.
6. Keep the scenario tied to one main behavior.
   Separate major branches into separate scenarios instead of overloading one flow.

## Scenario Detail

- Name device family, OS range, app build, feature flags, account type, permissions, and seeded data when those assumptions affect the outcome.
- Include setup and cleanup for local data, remote records, notifications, push permissions, deep links, and backend side effects.
- Make expected results observable through UI text, state changes, navigation, persisted records, outbound events, logs, or notifications.
- Split edge cases by risk: offline and reconnection, background and resume, permission denied, stale session, low storage, orientation change, text scaling, and interrupted flows.
- Mark release blockers separately from nice-to-have coverage so triage can act on the scenario set.

## Template

- Title
- Objective
- Preconditions
- Test data
- Device or environment
- Steps
- Expected results
- Edge variants
- Evidence to capture
- Release impact if failing

## Output

Produce:

- scenario name
- objective
- starting conditions
- role or actor
- ordered steps
- expected outcomes
- mobile-specific edge notes if relevant

## Guardrails

- Do not write vague steps like "verify app works."
- If the outcome is not observable, the scenario is incomplete.
- Mobile scenarios should include device or permission context when it matters to the flow.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [mobile-test-scenario-template](../../references/mobile-test-scenario-template.md)
