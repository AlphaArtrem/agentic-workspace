---
name: platform-sdet:test-scenarios
description: Use when turning requirements or acceptance criteria into clear executable test scenarios, for web, service, or mobile features.
---

# Test Scenarios

## Goal

Translate product or engineering intent into scenarios that a human or automated test suite can execute consistently.

## Workflow

1. Start from the requirement.
   Identify the user goal, system behavior, or contract that the scenario must prove.
2. Define the starting state.
   Record the data setup, permissions, configuration, and environment needed before the first action.
3. Write observable steps.
   Each step should describe an action and the system response the reviewer or test expects to see.
4. Cover important alternatives.
   Include at least the happy path, relevant edge cases, and failure or validation behavior.
5. Keep outcomes measurable.
   Expected results should be visible in UI, API responses, side effects, or logs.
6. Map back to acceptance intent.
   A reader should be able to see which requirement each scenario proves.

## Output

Produce scenarios with:

- objective
- starting conditions
- actor or role
- ordered steps
- expected outcomes
- edge or error coverage where relevant

## Mobile Specifics

When the scenario targets a mobile app:

- Record device family, OS range, app build, feature flags, and permission state in the starting conditions when they affect the outcome.
- Cover mobile edge variants by risk: offline and reconnection, background and resume, permission denied, stale session, orientation change, text scaling, and interrupted flows.
- Make outcomes observable through the app UI, backend effects, notifications, or supporting logs, and name the evidence to capture.

## Guardrails

- Do not write vague steps like "verify it works."
- One scenario should prove one main behavior.
- If the expected outcome is not observable, the scenario is incomplete.

## References

- [test-scenario-template](../../references/test-scenario-template.md)
- [mobile-test-scenario-template](../../../../mobile/core/quality/references/mobile-test-scenario-template.md)
