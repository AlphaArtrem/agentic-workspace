---
name: platform-services:circuit-breaker
description: Use when outbound dependencies need resilience controls such as circuit breakers, monitoring-only rollout, or degraded-mode handling.
---

# Circuit Breaker

## Goal

Prevent one failing dependency from turning into a broader service outage.

## Workflow

1. Identify the dependency boundary.
   Apply circuit breaking only where a downstream failure can cascade meaningfully.
2. Define the open and close conditions.
   Choose error-rate, timeout, or latency thresholds that reflect real risk.
3. Start with monitoring if needed.
   Observe baseline behavior before enforcing traffic blocking on a new dependency.
4. Plan degraded behavior.
   Decide what the caller sees when the circuit is open: fallback data, partial functionality, or explicit failure.
5. Store state consistently.
   Shared circuit state should behave predictably across instances.
6. Review recovery paths.
   Half-open and reset behavior should allow safe re-entry without causing another surge.

## Rollout And Threshold Guidance

- Start in observe-only mode when dependency behavior, traffic volume, or baseline latency is unknown.
- Define thresholds from meaningful windows: minimum request volume, failure rate, timeout rate, latency percentile, and consecutive failure count.
- Keep timeout, retry, and circuit-breaker policy coherent. Retrying too aggressively can trip or sustain an open circuit.
- Design the open-circuit response before enforcement: cached data, partial response, queued work, explicit unavailable error, or skipped optional feature.
- Half-open probes should be limited and observable so recovery does not create a surge.
- Alert on breaker state changes, fallback volume, probe failures, and user-visible degradation.

## Review Questions

- What customer or upstream behavior changes while the circuit is open?
- Is the dependency optional, required, or required only for a subset of operations?
- Can operators tell the difference between downstream failure, caller misuse, and circuit misconfiguration?

## Output

Document:

- protected dependency
- trip conditions
- recovery policy
- degraded-mode behavior
- rollout and monitoring plan

## Guardrails

- Do not enable aggressive thresholds without enough request volume to make them meaningful.
- A circuit breaker without fallback or clear failure behavior is only half designed.
- Use this for dependency resilience, not as a substitute for fixing chronic caller bugs.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [reliability-basics](../../references/reliability-basics.md)
- [logging-and-observability](../../references/logging-and-observability.md)
