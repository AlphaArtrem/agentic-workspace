---
name: mobile-core-product:identify-assumptions
description: Use when surfacing risky assumptions in a feature or product plan so engineering can test the right unknowns early.
---

# Identify Assumptions

## Goal

Expose the assumptions that could derail scope, usability, feasibility, or delivery if they remain untested.

## Workflow

1. Read the current plan or feature idea.
   Understand the intended user, behavior, dependencies, and success criteria before naming risks.
2. Group assumptions by risk type.
   Look for value, usability, feasibility, viability, and execution assumptions that the plan depends on.
3. Ask what could go wrong.
   For each assumption, name the failure mode rather than only the optimistic belief.
4. Rate confidence.
   Distinguish established facts from weakly supported guesses.
5. Suggest a validation path.
   Recommend the smallest experiment, spike, prototype, or proof that would reduce uncertainty.
6. Feed back into planning.
   Assumptions should influence scope, sequencing, and testing, not live as a side note.

## Output

Produce:

- assumption
- risk category
- confidence level
- what could go wrong
- suggested validation method

## Guardrails

- Do not hide major assumptions inside polished product language.
- If a critical assumption has no planned validation path, the plan is incomplete.
- Assumption mapping should support build decisions, not generic brainstorming.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [assumption-mapping](../../references/assumption-mapping.md)
