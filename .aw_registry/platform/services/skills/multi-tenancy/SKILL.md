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

## References

- [tenant-context](../../references/tenant-context.md)
- [reliability-basics](../../references/reliability-basics.md)
