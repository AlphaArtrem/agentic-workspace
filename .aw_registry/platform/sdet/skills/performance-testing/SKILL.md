---
name: platform-sdet:performance-testing
description: Use when planning or reviewing load, latency, or runtime performance tests for APIs, workers, or user-facing flows.
---

# Performance Testing

## Goal

Design tests that measure whether a system still meets expected latency, throughput, and stability targets under realistic load.

## Workflow

1. Choose the performance surface.
   Focus on the API, workflow, page, or background process that actually carries risk.
2. Define the key metric.
   Pick latency, throughput, error rate, resource usage, or user-facing vitals that matter for the target.
3. Build realistic load profiles.
   Include at least a smoke case and one representative sustained load case; add stress or spike cases if the system needs them.
4. Set explicit thresholds.
   Tests should fail or warn against named targets, not just emit raw numbers.
5. Isolate the measurement method.
   Use the smallest testing layer that measures the intended bottleneck reliably.
6. Interpret regressions in context.
   Note whether the result is a current blocker, a watch item, or a follow-up tuning task.

## Output

Produce:

- target surface
- metrics and thresholds
- load profile
- environment assumptions
- regression interpretation

## Guardrails

- Do not use slow UI tests as the only measure for backend throughput.
- A performance test without thresholds is only data collection.
- Test environments should reflect the question being asked, not just what is convenient.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [quality-gate-baseline](../../references/quality-gate-baseline.md)
- [e2e-scope](../../references/e2e-scope.md)
