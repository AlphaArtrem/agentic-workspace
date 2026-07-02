---
name: platform-services:async-endpoint-worker-pattern
description: Use when synchronous HTTP work should hand off to background processing so request contracts, status tracking, retries, and callbacks stay explicit.
---

# Async Endpoint Worker Pattern

## Goal

Move long-running or fire-and-forget work off synchronous request paths without making delivery, status, or recovery behavior ambiguous.

## Workflow

1. Decide whether async handoff is warranted.
   Use the pattern when request time, dependency latency, or operational risk makes synchronous completion a poor fit.
2. Define the handoff contract.
   Specify what the request returns immediately, how callers identify the job, and whether results come back through polling, callback, webhook, or another explicit channel.
3. Preserve trusted context.
   Carry identity, tenant scope, idempotency keys, and correlation identifiers into the job so the worker can act safely later.
4. Separate acceptance from completion.
   Returning `accepted` means the job was queued, not that the underlying action finished successfully.
5. Design retry and replay behavior.
   Background work must tolerate duplicate delivery, partial completion, cancellation, and worker restart without corrupting state.
6. Expose operational visibility.
   Operators and callers need enough status, logs, metrics, and failure information to understand whether work is queued, running, succeeded, failed, or abandoned.

## Pattern Review Surface

- synchronous vs async decision
- request acceptance contract
- job identity and status model
- callback or polling semantics
- retry, replay, and idempotency behavior
- observability and recovery path

## Output

Produce:

- handoff trigger
- acceptance contract
- job status and result model
- retry and replay rules
- callback or polling strategy
- operational verification plan

## Guardrails

- Do not hide background execution behind a success-looking synchronous response.
- A worker pattern without idempotency and status visibility is incomplete.
- Transport choice is secondary; the caller and operator contract must be clear first.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [reliability-basics](../../references/reliability-basics.md)
- [internal-client-pattern](../../references/internal-client-pattern.md)
