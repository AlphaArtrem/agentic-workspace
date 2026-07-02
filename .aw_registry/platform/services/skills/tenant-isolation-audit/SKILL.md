---
name: platform-services:tenant-isolation-audit
description: Use when auditing backend code for tenant-context sourcing, propagation, and enforcement so cross-tenant leaks are caught before release.
---

# Tenant Isolation Audit

## Goal

Review tenant-boundary handling with an auditor’s lens so trusted tenant context survives controllers, services, caches, workers, and integrations.

## Workflow

1. Identify the trusted tenant source.
   Start from authentication, signed metadata, or verified lookup rather than client-supplied identifiers.
2. Trace the tenant context path.
   Follow the context through handlers, service clients, repositories, caches, queues, and background work.
3. Check every enforcement point.
   Verify reads, writes, exports, logs, and side effects stay scoped to the active tenant.
4. Review async and cached paths separately.
   Worker payloads, replay flows, shared caches, and scheduled jobs often lose isolation in places synchronous code does not.
5. Look for cross-tenant exception rules.
   Administrative or parent-account behavior should have an explicit authorization and audit model, not an accidental bypass.
6. Produce concrete proof.
   Call out trusted source, boundary checked, leak risk, and the denial or verification cases that should exist.

## Audit Checklist

- trusted tenant source is named
- repositories and outbound calls receive tenant context explicitly
- cache keys or partitions include tenant scope where required
- async jobs and retries preserve context safely
- logs and responses do not expose unrelated tenant data
- denial cases exist for cross-tenant reads, writes, and cache hits

## Output

Produce:

- resource or surface audited
- trusted tenant source
- boundaries checked
- findings or passes
- leak scenarios
- verification cases

## Guardrails

- Never accept client-supplied tenant identifiers as authoritative without verification.
- A hidden default that applies tenant scope implicitly is weaker than explicit reviewable code.
- Shared infrastructure needs the same isolation scrutiny as request handlers.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [tenant-context](../../references/tenant-context.md)
- [reliability-basics](../../references/reliability-basics.md)
