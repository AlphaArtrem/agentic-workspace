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

## References

- [service-module-structure](../../references/service-module-structure.md)
- [internal-client-pattern](../../references/internal-client-pattern.md)
