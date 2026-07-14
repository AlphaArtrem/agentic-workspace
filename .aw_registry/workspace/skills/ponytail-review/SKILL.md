---
name: workspace:ponytail-review
description: Use when reviewing code primarily for over-engineering, unnecessary abstraction, avoidable dependencies, or a larger-than-needed implementation surface.
---

# Ponytail Review

## Goal

Find where a change can become smaller, simpler, or more direct, judged against the [ponytail-simplification-ladder](../../references/ponytail-simplification-ladder.md).

## Workflow

1. Read the change in context: understand the affected behavior and the real code path before judging complexity.
2. Flag avoidable scope using the ladder's Avoid list: speculative abstractions, forwarding wrappers, config for values that do not vary, extension points with no present need.
3. For each flag, name the simpler replacement from the ladder: an existing repo helper, a standard library or platform capability, or a smaller direct implementation.
4. Drop flags that fall under the ladder's Hard Boundaries; that structure is justified.
5. Order findings by how much complexity or dependency surface they remove.

## Output

Provide:

- over-engineered areas, each paired with its simpler replacement
- why the simpler path is sufficient
- which flagged structure stays, and the hard boundary that justifies it

## Guardrails

- Every finding must name its replacement; "too complex" alone is not a finding.
- Do not flag structure covered by the ladder's Hard Boundaries as waste.
