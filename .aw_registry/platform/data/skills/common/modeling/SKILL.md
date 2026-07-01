---
name: platform-data:modeling
description: Use when designing or reviewing data models so schema shape, mutability, and access patterns stay explicit and maintainable.
---

# Data Modeling

## Goal

Choose a model shape that fits the actual access patterns, consistency needs, and evolution path of the data.

## Workflow

1. Start from the main access patterns.
   Identify the reads, writes, filters, and aggregation paths the model must support.
2. Decide the unit of change.
   Make clear what updates together, what can evolve independently, and where duplication is acceptable.
3. Model for mutability honestly.
   Distinguish append-only, frequently updated, and derived data instead of treating everything as the same shape.
4. Keep derived and source data legible.
   If denormalization or projection is used, record what remains canonical and how drift is controlled.
5. Design for evolution.
   Anticipate nullable fields, backfills, compatibility windows, and safe schema transitions.
6. Review the model against performance and query cost.
   A clean schema that cannot serve the main queries efficiently is incomplete.

## Output

Document:

- primary access patterns
- entity or document boundaries
- mutation rules
- normalization or denormalization choices
- schema evolution considerations

## Guardrails

- Do not model only for today’s insert path while ignoring tomorrow’s reads.
- Avoid duplicating data without a clear source of truth.
- If a field’s lifecycle is unclear, the model is not ready yet.

## References

- [modeling-checklist](../../../references/modeling-checklist.md)
- [data-performance-baseline](../../../references/data-performance-baseline.md)
