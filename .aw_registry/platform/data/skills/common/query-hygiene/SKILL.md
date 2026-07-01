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

## References

- [query-review-checklist](../../../references/query-review-checklist.md)
- [data-performance-baseline](../../../references/data-performance-baseline.md)
