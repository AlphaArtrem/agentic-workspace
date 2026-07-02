---
name: platform-services:rate-limiting
description: Use when protecting service endpoints, internal APIs, or background triggers from abuse, overload, or noisy-neighbor traffic.
---

# Rate Limiting

## Goal

Constrain request volume in ways that protect availability without breaking legitimate traffic.

## Workflow

1. Choose the protected boundary.
   Decide whether the limit applies per endpoint, tenant, user, API key, source service, or global capacity bucket.
2. Pick the algorithm intentionally.
   Fixed window, sliding window, token bucket, and concurrency limits solve different problems.
3. Define the identity key.
   Use the smallest stable key that matches the abuse or overload pattern you are controlling.
4. Set response behavior.
   Decide how to reject, defer, or shed traffic and what metadata to expose to callers.
5. Coordinate with downstream capacity.
   Align limits with datastore, worker, or dependency constraints rather than guessing.
6. Verify both protection and false-positive risk.
   Test burst traffic, retries, internal callers, and tenant fairness.

## Configuration Shape

- Name the protected operation and whether the limit is per route, method, tenant, user, API key, source service, queue, or global pool.
- Define the algorithm, window, capacity, refill rate, burst allowance, and concurrency cap where relevant.
- Choose a storage backend that matches consistency needs. Local in-memory counters are not equivalent to distributed enforcement.
- Specify failure behavior: status code, retry metadata, backoff guidance, queue deferral, or graceful degradation.
- Exemptions, internal callers, and elevated tiers need explicit rules and monitoring, not scattered bypasses.
- Add metrics for allowed, blocked, delayed, and over-capacity traffic by key and endpoint.

## Abuse And Fairness Checks

- one tenant or user cannot exhaust a shared pool for others
- retry storms are dampened rather than amplified
- authentication failures and expensive validation paths have limits before heavy work
- background triggers have concurrency or queue-depth controls
- limits can be adjusted or disabled safely during incident response

## Output

Document:

- limit scope
- keying strategy
- chosen algorithm
- failure response
- capacity rationale

## Guardrails

- Do not key all traffic on a shared identifier when tenant or user isolation matters.
- Avoid limits that are lower than normal legitimate burst patterns.
- Rate limiting is not a substitute for authorization or input validation.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [reliability-basics](../../references/reliability-basics.md)
- [tenant-context](../../references/tenant-context.md)
