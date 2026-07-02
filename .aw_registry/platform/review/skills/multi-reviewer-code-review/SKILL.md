---
name: platform-review:multi-reviewer-code-review
description: Use when a change needs coordinated review across multiple lenses so security, performance, architecture, reliability, and maintainability findings are synthesized into one decision-ready result.
---

# Multi-Reviewer Code Review

## Goal

Coordinate specialist review lenses without losing the single merged decision that a human reviewer or author actually needs.

## Workflow

1. Define the review lenses.
   Decide which dimensions matter for the change: security, performance, architecture, reliability, maintainability, accessibility, or others relevant to the diff.
2. Give each lens a clear question.
   Each review pass should know what it is looking for and what kind of evidence would make a finding meaningful.
3. Keep findings independent first.
   Let each lens surface its own risks before trying to merge or down-rank them through discussion.
4. Merge by impact, not by category count.
   Combine overlapping findings, keep the highest-signal evidence, and avoid reporting the same defect five different ways.
5. Preserve advisory architecture observations.
   Not every architectural concern blocks a change, but repeated structural drift should still be visible in the merged result.
6. Produce one decision-ready packet.
   The final review should state blocking findings, conditional risks, advisory observations, and the smallest path to safe merge.

## Review Coordination Surface

- chosen review lenses
- evidence quality per lens
- overlapping or duplicate findings
- blockers vs conditions vs advisory notes
- merged decision and next action

## Output

Produce:

- review lenses used
- consolidated findings
- blockers
- conditions to merge
- advisory observations
- final review decision

## Guardrails

- Do not multiply noise by reporting the same issue independently without synthesis.
- A multi-lens review still needs one clear merge posture at the end.
- Advisory architecture concerns should stay separate from concrete blockers unless the boundary failure is proven.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).