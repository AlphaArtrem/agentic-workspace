---
name: platform-services:multi-tenancy
description: Use when a service handles tenant-scoped data, permissions, cache keys, or background work that must preserve isolation boundaries.
---

# Multi-Tenancy

## Goal

Keep tenant data, authorization, and side effects isolated even when services share infrastructure.

## Workflow

1. Derive tenant context on the server side.
   Read tenant identity from trusted auth, signed system metadata, or validated internal context.
2. Scope every data read and write.
   Database queries, cache keys, search indexes, and file paths should carry the tenant boundary explicitly.
3. Propagate tenant context across async work.
   Queues, jobs, and events should carry the minimum trusted tenant fields needed for later validation.
4. Validate cross-tenant operations deliberately.
   Administrative or parent-account workflows need an explicit authorization path, not an implicit bypass.
5. Audit responses and logs.
   Ensure output only contains data for the active tenant and logs do not mix tenant records.
6. Test leak paths.
   Add proof for missing filters, cache collisions, and worker replay scenarios.

## Isolation Surfaces

- API handlers derive tenant context from trusted authentication or signed internal metadata before invoking domain logic.
- Data access requires tenant-scoped predicates, partition keys, row-level policies, or equivalent datastore controls on every read, write, update, and delete.
- Cache keys include tenant and user scope where data visibility differs. Shared caches must not reuse values across tenants by convenience key alone.
- Search, analytics, exports, files, and object storage paths preserve the same tenant boundary as transactional data.
- Background jobs, events, retries, and scheduled tasks carry enough trusted tenant context to re-check authorization before side effects.
- Administrative cross-tenant workflows require an explicit permission model, audit trail, and response-shaping rule.

## Verification Cases

- missing tenant context fails closed
- tenant A cannot read, update, cache-hit, export, or receive tenant B data
- worker replay preserves tenant isolation
- batch jobs and async fan-out do not drop tenant predicates
- logs and metrics contain identifiers needed for debugging without exposing unrelated tenant data

## Output

Produce or review:

- trusted tenant context source
- required scoping fields
- async propagation path
- cross-tenant exception rules
- isolation tests

## Guardrails

- Never trust client-supplied tenant identifiers without verification.
- Do not hide tenant scoping inside helper defaults that reviewers cannot see.
- Shared caches and batch jobs need the same isolation rigor as HTTP handlers.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [tenant-context](../../references/tenant-context.md)
- [reliability-basics](../../references/reliability-basics.md)
