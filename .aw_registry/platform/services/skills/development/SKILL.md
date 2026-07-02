---
name: platform-services:development
description: Use when building or reviewing backend service code so module structure, validation, data access, and operational concerns stay coherent.
---

# Service Development

## Goal

Provide a repeatable baseline for backend services that balances delivery speed with maintainability and production safety.

## Workflow

1. Start from a clear module boundary.
   Group transport, domain logic, data access, and shared contracts so responsibilities are easy to locate.
2. Validate all external input.
   Parse and validate request bodies, query parameters, event payloads, and config before using them.
3. Keep business logic out of transport code.
   Controllers, handlers, and consumers should translate requests and delegate decisions to services or domain components.
4. Isolate persistence concerns.
   Keep query construction and storage-specific behavior behind repositories or focused data-access helpers.
5. Design for operation, not just compilation.
   Add timeouts, retries, logging, health checks, and metrics where they matter.
6. Verify with layered tests.
   Cover pure logic first, then transport and integration seams.

## Output

For a new or changed service area, define:

- module or package boundary
- validation approach
- storage and dependency seams
- observability hooks
- test coverage plan

## Guardrails

- Do not let controllers or handlers become the home for business rules.
- Avoid service modules that mix unrelated domains just because they share a datastore.
- Prefer explicit contracts over framework magic when behavior crosses module boundaries.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [service-module-structure](../../references/service-module-structure.md)
- [reliability-basics](../../references/reliability-basics.md)
