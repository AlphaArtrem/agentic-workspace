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

## References

- [reliability-basics](../../references/reliability-basics.md)
- [tenant-context](../../references/tenant-context.md)
