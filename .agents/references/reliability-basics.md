# Reliability Basics

Service reliability comes from explicit handling of time, failure, and recovery.

## Core Controls

- timeouts on all outbound calls
- bounded retries with jitter where idempotent
- circuit breakers for cascading dependency risk
- rate limiting for overload and fairness
- dead-letter or quarantine handling for poison messages
- graceful shutdown for workers and servers

## Decision Checks

- What happens when the dependency is slow, not just down?
- Which failures should retry, and which should fail fast?
- Can this operation run twice without corruption?
- What signal tells an operator where the bottleneck is?

## Anti-Patterns

- unbounded retries
- hidden default timeouts
- assuming background work is less critical than request handling
- treating logs as a replacement for metrics
