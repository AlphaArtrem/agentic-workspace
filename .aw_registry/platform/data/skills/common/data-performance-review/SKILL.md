---
name: platform-data:data-performance-review
description: Use when reviewing data-layer changes for query cost, payload size, indexing fit, and datastore performance risk.
---

# Data Performance Review

## Goal

Evaluate whether a data change is likely to create latency, throughput, or cost problems in the real workload.

## Workflow

1. Identify the hot path.
   Focus on the query, aggregate, write pattern, or background process that is likely to matter most.
2. Review read amplification.
   Look for extra scanned rows, documents, partitions, shards, or fetched fields beyond what the request needs.
3. Review write amplification.
   Account for secondary indexes, denormalized copies, reprocessing, and migration overhead.
4. Check pagination and batching behavior.
   Offset scans, giant pages, and oversized batches often hide performance risk.
5. Match the review to the datastore model.
   The same issue can appear differently in relational, document, columnar, or search-backed systems, but the cost still needs naming.
6. Tie severity to workload impact.
   A theoretical inefficiency is different from a regression on a high-volume or latency-critical path.

## Output

Provide:

- affected data path
- performance concern
- evidence
- expected impact
- severity and next step

## Guardrails

- Do not block on tiny optimizations without impact evidence.
- Performance review should name the cost surface clearly enough to verify later.
- A green query plan in isolation may still be risky at production volume.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [data-performance-baseline](../../../references/data-performance-baseline.md)
- [query-review-checklist](../../../references/query-review-checklist.md)
