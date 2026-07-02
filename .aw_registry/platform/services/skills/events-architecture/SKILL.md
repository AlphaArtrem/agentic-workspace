---
name: platform-services:events-architecture
description: Use when designing or reviewing event-driven backend flows so producers, consumers, contracts, replay, and fan-out behavior stay deliberate.
---

# Events Architecture

## Goal

Design event-driven service behavior that is observable, replay-safe, and explicit about contracts instead of treating events as unstructured side effects.

## Workflow

1. Define the event boundary.
   Be clear about what business fact or state transition emits an event and which consumers are expected to react to it.
2. Separate event types deliberately.
   Distinguish domain events, integration events, change-data-capture streams, and internal workflow messages rather than mixing them by convenience.
3. Specify the event contract.
   Define identifiers, ordering expectations, versioning, idempotency fields, and the minimum consumer context needed to process safely.
4. Plan fan-out and failure behavior.
   Decide which consumers are independent, which are critical-path, and what happens when one downstream path is slow or unavailable.
5. Design replay and deduplication.
   Consumers should tolerate retries, duplicates, and restart behavior without corrupting projections or external side effects.
6. Verify operations and observability.
   Make publication, lag, dead-letter handling, and replay procedures visible enough for operators to trust the system.

## Event Review Surface

- event producer and emission trigger
- contract fields and versioning rule
- ordering and idempotency expectations
- consumer ownership and fan-out shape
- replay, retry, and dead-letter behavior
- logs, metrics, tracing, and operational controls

## Output

Produce:

- event boundary
- contract definition
- producer and consumer map
- delivery and replay expectations
- failure handling model
- verification plan

## Guardrails

- Do not publish events with implicit contracts that only one producer currently understands.
- A consumer that cannot tolerate duplicates or replay is not ready for asynchronous delivery.
- If an event is operationally critical, its observability and recovery path must be explicit.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [logging-and-observability](../../references/logging-and-observability.md)
- [reliability-basics](../../references/reliability-basics.md)
