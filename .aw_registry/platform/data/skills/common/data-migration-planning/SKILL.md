---
name: platform-data:data-migration-planning
description: Use when planning schema or datastore migrations so rollout, backfill, validation, and rollback risks are explicit.
---

# Data Migration Planning

## Goal

Plan data changes in a way that minimizes service risk while keeping validation and rollback practical.

## Workflow

1. Clarify the migration type.
   Identify whether the change is schema-only, backfill, live copy, reindex, repartition, or cross-store movement.
2. Prefer low-risk transition patterns.
   Consider compatibility windows, dual-write, read switching, chunked backfills, or staged rollout before one-shot rewrites.
3. Define idempotency and restart behavior.
   Migration steps should be safe to resume or rerun without corrupting the data.
4. Separate live traffic from historical movement.
   Be explicit about how new writes are handled while older records are being transformed.
5. Plan verification and rollback.
   Decide what counts, samples, checksums, or query comparisons prove success and what action is possible if it fails.
6. Assign operational ownership.
   Heavy data work needs observers, windows, and abort criteria, not just code.

## Output

Produce:

- migration type
- rollout sequence
- compatibility strategy
- validation plan
- rollback or recovery plan

## Guardrails

- Do not treat backfills as "just scripts" with no operational plan.
- A migration without restart and rollback thinking is not ready.
- Cross-store copy is a last resort unless simpler patterns were already ruled out.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [migration-safety](../../../references/migration-safety.md)
- [modeling-checklist](../../../references/modeling-checklist.md)
