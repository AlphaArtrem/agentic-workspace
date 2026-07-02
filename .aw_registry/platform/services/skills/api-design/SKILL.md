---
name: platform-services:api-design
description: Use when designing or evolving service APIs so resources, errors, versioning, and backward compatibility stay deliberate.
---

# API Design

## Goal

Design APIs that are consistent to use, clear to evolve, and safe to version.

## Workflow

1. Start from the resource or capability.
   Name stable nouns and operations before thinking about framework routes.
2. Keep the contract explicit.
   Define request schema, response schema, error shape, and pagination or filtering rules up front.
3. Separate transport from semantics.
   HTTP method, route shape, and status codes should reinforce the business meaning of the action.
4. Plan versioning intentionally.
   Backward-incompatible changes need an explicit migration path rather than a quiet contract drift.
5. Design for validation and authorization.
   Make required identity, tenant context, and permissions obvious in the contract.
6. Verify consumer impact.
   Document what changes are additive, deprecated, or breaking.

## Contract Detail

- Define resource identifiers, ownership, tenant or account context, and authorization requirements as part of the API, not as implementation notes.
- Specify request validation, default values, pagination, sorting, filtering, idempotency keys, and conditional update behavior when relevant.
- Use a stable error envelope with machine-readable code, human-readable message, field-level detail when useful, correlation identifier, and retry guidance if applicable.
- Keep response shape consumer-oriented. Do not expose persistence fields, internal status names, or partial backend joins unless they are part of the product contract.
- Version or deprecate breaking changes. Additive fields still need compatibility notes for strict clients, generated SDKs, and cached payloads.
- Include examples for success, validation failure, authorization failure, not found, conflict, and rate-limited or dependency-failure responses when those paths exist.

## Review Questions

- Can a client implement this contract without reading server internals?
- What happens when the request is repeated, partially valid, unauthorized, or paginated past the end?
- Which changes can ship safely to old clients, and which require migration coordination?

## Output

For each API surface, define:

- resource model
- operation semantics
- request and response contract
- error contract
- versioning or migration notes

## Guardrails

- Avoid verb-heavy routes when the underlying concept is a stable resource.
- Do not leak internal storage shape directly into public API contracts.
- If a contract change would surprise consumers, it needs explicit versioning or deprecation handling.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [service-module-structure](../../references/service-module-structure.md)
- [internal-client-pattern](../../references/internal-client-pattern.md)
