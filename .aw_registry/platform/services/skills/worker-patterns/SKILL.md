---
name: platform-services:worker-patterns
description: Use when designing background workers, consumers, or job processors so message handling, retries, shutdown, and observability are consistent.
---

# Worker Patterns

## Goal

Build background processing that handles retries, idempotency, and shutdown safely under production load.

## Workflow

1. Define the unit of work.
   Make the worker responsible for one message or job contract with clear success and failure semantics.
2. Validate payloads before side effects.
   Reject malformed or incomplete messages early.
3. Make processing idempotent.
   Assume retries, redelivery, and partial failure will happen.
4. Separate retriable from terminal failures.
   Decide what should retry automatically, move to dead-letter handling, or alert an operator.
5. Support graceful shutdown.
   Stop accepting new work, finish or checkpoint in-flight work, and release leases cleanly.
6. Emit worker-specific telemetry.
   Track throughput, retries, age, lag, and poison-message patterns.

## Output

For each worker, define:

- payload contract
- idempotency strategy
- retry and dead-letter rules
- shutdown behavior
- metrics and logs

## Guardrails

- Do not let unknown message shapes fall through silently.
- Avoid side effects before durable validation or deduplication checks.
- A worker that only succeeds in ideal conditions is incomplete.

## References

- [reliability-basics](../../references/reliability-basics.md)
- [tenant-context](../../references/tenant-context.md)
- [logging-and-observability](../../references/logging-and-observability.md)
