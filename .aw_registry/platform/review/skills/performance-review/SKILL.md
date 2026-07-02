---
name: platform-review:performance-review
description: Use when reviewing changes for rendering cost, query efficiency, bundle growth, latency risk, and expensive dependency behavior.
---

# Performance Review

## Goal

Find changes that are likely to slow down users, overload infrastructure, or make performance harder to manage.

## Workflow

1. Identify the performance-sensitive path.
   Focus on rendering hotspots, repeated queries, high-traffic endpoints, or heavy background work.
2. Review algorithm and query shape.
   Look for N+1 access patterns, unbounded scans, repeated transforms, or unnecessary recomputation.
3. Check payload and bundle impact.
   Note large dependencies, oversized responses, and work shifted into critical rendering paths.
4. Review caching and concurrency assumptions.
   Verify that caches, memoization, batching, and throttling are used safely and deliberately.
5. Tie findings to user or runtime cost.
   Explain the latency, throughput, or resource implication rather than just naming a pattern.
6. Keep severity proportionate.
   A hard regression on a hot path matters more than a theoretical inefficiency in a low-volume screen.

## Output

Each finding should capture:

- performance concern
- affected path
- evidence
- impact
- severity

## Guardrails

- Do not block on micro-optimizations without meaningful impact.
- Performance claims need a concrete reason the path is hot, repeated, or costly.
- A review should distinguish current regressions from longer-term tuning opportunities.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [findings-severity](../../references/findings-severity.md)
- [review-evidence](../../references/review-evidence.md)
