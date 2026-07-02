---
name: platform-data:indexing-basics
description: Use when designing or reviewing indexes so query support, write cost, and maintenance tradeoffs are understood.
---

# Indexing Basics

## Goal

Align index choices with real query patterns while keeping write overhead and maintenance cost visible.

## Workflow

1. Start from the real filters and sort patterns.
   Design indexes around the most important read paths, not around field popularity alone.
2. Check selectivity and order.
   The order of fields in a composite index should reflect how queries narrow and sort the data.
3. Consider write cost.
   Every extra index affects insert, update, storage, and rebuild behavior.
4. Review coverage.
   Decide whether the index fully supports the query or still leaves expensive fetch or scan work.
5. Plan lifecycle and cleanup.
   Stale indexes, redundant indexes, and temporary migration indexes should not live forever.
6. Verify with evidence.
   Use query plans, profile output, or documented patterns rather than intuition only.

## Output

Describe:

- supported query pattern
- proposed index shape
- expected read benefit
- write or storage tradeoff
- validation method

## Guardrails

- Do not add indexes without naming the query they exist to support.
- One oversized catch-all index is rarely better than a deliberate one.
- Index advice without evidence should remain a suggestion, not a claim.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [query-review-checklist](../../../references/query-review-checklist.md)
- [data-performance-baseline](../../../references/data-performance-baseline.md)
