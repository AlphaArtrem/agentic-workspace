---
name: platform-data:query-hygiene
description: Use when reviewing or writing queries so scope, limits, filters, and operational safety stay explicit across datastores.
---

# Query Hygiene

## Goal

Keep queries safe, bounded, and aligned with the actual question being asked.

## Workflow

1. Constrain the scope.
   Filter by tenant, time window, identifier set, or other meaningful boundary before widening the search.
2. Bound execution.
   Apply limits, timeouts, pagination, or batch sizes appropriate for the operation.
3. Avoid scan-heavy patterns.
   Review regex, wildcard, offset, join, and large projection behavior for unnecessary work.
4. Return only what is needed.
   Keep the selected fields or payload size tight enough for the consumer and datastore.
5. Treat ad hoc production queries carefully.
   Know the blast radius, peak window, and abort plan before running anything heavy.
6. Explain the hygiene decision.
   A reviewer should understand why the query is safe enough for its intended environment.

## Operational Review

- Confirm the query uses the intended index, partition, clustering key, materialized view, or search field for the leading filters.
- Bound pagination by cursor or stable keyset when offset pagination would scan or skip large ranges.
- Avoid unbounded regex, wildcard, negative filters, wide joins, and full-document projections unless the dataset and execution environment are known safe.
- For write-side queries, define batch size, retry behavior, idempotency, lock or lease behavior, and partial-failure recovery.
- For production investigations, name the time window, estimated rows, peak-hour risk, abort condition, and read-only or write mode before running.
- Log or capture query plan evidence when the cost is uncertain or the change introduces a new access pattern.

## Red Flags

- tenant or permission filter applied after fetching records
- helper hides a missing limit or timeout
- query returns full payloads when only identifiers are needed
- migration or backfill query has no checkpoint or resume strategy
- test data is too small to reveal scan behavior

## Output

For each important query or query class, define:

- scope constraints
- timeout or limit strategy
- scan risk
- projection or payload discipline
- operational notes if production-facing

## Guardrails

- An unbounded query is a bug until proven otherwise.
- Do not hide dangerous production query behavior behind convenience helpers.
- Ad hoc investigation still needs the same discipline as product code.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [query-review-checklist](../../../references/query-review-checklist.md)
- [data-performance-baseline](../../../references/data-performance-baseline.md)
