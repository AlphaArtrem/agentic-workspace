---
name: platform-services:fastapi-development
description: Use when building or reviewing FastAPI services so routers, dependency boundaries, request models, async behavior, and testing stay explicit.
---

# FastAPI Development

## Goal

Build FastAPI services with clear router, dependency, validation, and async boundaries instead of letting framework convenience hide structure or operational risk.

## Workflow

1. Start from the route and module boundary.
   Separate routers, request and response models, service logic, persistence, and shared dependencies so each concern is easy to locate.
2. Validate through explicit models.
   Use typed request, response, and dependency models deliberately so contracts remain auditable instead of being inferred from ad hoc dictionaries.
3. Keep business logic out of route handlers.
   Path operations should parse inputs, enforce framework-level concerns, and delegate decisions to services or domain helpers.
4. Design dependencies consciously.
   Authentication, database sessions, settings, and external clients should enter through explicit dependency boundaries rather than hidden globals.
5. Treat async boundaries seriously.
   Distinguish CPU work, network I/O, blocking libraries, background tasks, and transaction scope so async handlers do not accidentally become unsafe or misleading.
6. Verify at multiple layers.
   Cover route contracts, dependency overrides, service logic, and failure behavior with tests that match the boundary being changed.

## FastAPI Review Surface

- router and module boundaries
- request and response model clarity
- dependency injection and lifecycle handling
- async and blocking behavior
- auth, settings, and DB session seams
- route, service, and integration test coverage

## Output

Produce:

- route and module map
- model and dependency choices
- async boundary notes
- persistence and auth seams
- verification plan

## Guardrails

- Do not let route handlers become the home for business rules or direct persistence logic.
- Dependency injection should make lifecycle and ownership clearer, not more magical.
- Async handlers should not silently wrap blocking work without an explicit boundary.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).