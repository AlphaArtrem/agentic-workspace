---
name: platform-services:inter-service-communication
description: Use when one service calls another so internal clients, timeouts, auth context, and failure handling stay consistent.
---

# Inter-Service Communication

## Goal

Make service-to-service calls explicit, observable, and resilient instead of scattering raw HTTP logic through the codebase.

## Workflow

1. Define a client boundary.
   Wrap outbound calls in a named internal client or gateway instead of calling dependencies inline.
2. Send trusted context.
   Propagate service identity, tenant context, trace metadata, and version information that downstream systems need.
3. Set hard limits.
   Every outbound call needs a timeout and a clear retry policy.
4. Normalize failures.
   Convert transport and dependency errors into a small set of service-local failure modes.
5. Log and measure the dependency.
   Capture latency, error category, and saturation signals for each internal client.
6. Test degraded paths.
   Verify behavior when the downstream service is slow, unavailable, or returns malformed data.

## Output

For each internal dependency, define:

- client ownership
- request context contract
- timeout and retry policy
- failure mapping
- observability hooks

## Guardrails

- Do not spread direct HTTP client usage across unrelated modules.
- Avoid silent retries on non-idempotent operations.
- If a dependency boundary is important, give it a first-class client abstraction.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [internal-client-pattern](../../references/internal-client-pattern.md)
- [logging-and-observability](../../references/logging-and-observability.md)
- [reliability-basics](../../references/reliability-basics.md)
