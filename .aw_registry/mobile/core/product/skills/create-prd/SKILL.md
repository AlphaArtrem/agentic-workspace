---
name: mobile-core-product:create-prd
description: Use when a feature or product idea needs a concise PRD that supports engineering planning and execution.
---

# Create PRD

## Goal

Write a product requirements document that gives engineers enough context to scope, design, and build without turning into a broad strategy essay.

## Workflow

1. Define the problem and outcome.
   State what is changing, who benefits, and what success should look like.
2. Capture scope and non-goals.
   Clarify what is in this initiative and what is intentionally excluded for now.
3. Describe the user and workflow.
   Note the main actor, entry point, and expected behavior or experience.
4. Call out assumptions and risks.
   Make uncertain bets visible so the team can validate them rather than build on hidden guesses.
5. Add measurable success criteria.
   Include concrete outcomes or acceptance signals that engineering and product can both recognize.
6. Keep release thinking grounded.
   Focus on buildable phases, dependencies, and the first useful version rather than long strategy narratives.

## PRD Structure

- Problem: current user or business pain, evidence, affected users, and why now.
- Objective: measurable outcome and non-goals.
- Users and workflows: roles, entry points, main path, alternate paths, and permissions or account constraints.
- Requirements: functional behavior, edge behavior, empty/error/loading states, analytics, accessibility, localization, and platform considerations.
- Acceptance criteria: observable outcomes that product, design, engineering, and QA can verify.
- Dependencies and risks: backend contracts, data migration, feature flags, rollout, support impact, and open assumptions.
- Phasing: first useful version, follow-up improvements, and what must not be included yet.

## Readiness Checks

- scope can be split into engineering stories
- success can be measured or recognized
- assumptions have owners or validation steps
- release blockers and non-goals are explicit
- design, API, data, and QA implications are visible enough for planning

## Output

Produce a PRD with:

- summary
- problem and objective
- user or workflow context
- scope and non-goals
- assumptions and risks
- release or phasing notes

## Guardrails

- Do not turn the PRD into a general market analysis document.
- A PRD should support engineering clarity, not replace technical planning.
- If success cannot be recognized, the objective is still too vague.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [prd-template](../../references/prd-template.md)
- [assumption-mapping](../../references/assumption-mapping.md)
