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

## Processing Contract

- Record the message schema, version, required identifiers, tenant or account scope, and idempotency key.
- Validate before side effects. Reject or quarantine malformed messages instead of letting partial work proceed.
- Make each external side effect idempotent through natural keys, dedupe tables, leases, compare-and-set updates, or reconciliation-safe writes.
- Separate retryable failures from terminal failures. Backoff and max-attempt policy should be explicit and tied to dead-letter handling.
- Handle poison messages with evidence: payload identifier, failure reason, attempts, timestamps, and replay instructions.
- Graceful shutdown should stop intake, finish or checkpoint in-flight work, release locks, and report unfinished jobs.

## Operational Checks

- queue depth, lag, age, throughput, retry count, and dead-letter count are observable
- worker can resume after crash without duplicating non-idempotent side effects
- per-tenant or per-key ordering assumptions are documented
- replay tools preserve validation, authorization, and idempotency behavior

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

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [reliability-basics](../../references/reliability-basics.md)
- [tenant-context](../../references/tenant-context.md)
- [logging-and-observability](../../references/logging-and-observability.md)
