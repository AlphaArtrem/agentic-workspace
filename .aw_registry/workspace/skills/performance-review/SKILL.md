---
name: workspace:performance-review
description: Use when reviewing changes for user-facing latency, inefficient rendering, heavy queries, bundle growth, or other performance regressions.
---

# Performance Review

## Goal

Catch regressions that increase cost, latency, or resource usage in meaningful paths.

## Checklist

### Hot Path Awareness

- Identify whether the change affects startup, navigation, render loops, background jobs, or frequently called endpoints.

### Client Performance

- Check for unnecessary rerenders, oversized assets, blocking work on the main thread, and unbounded list rendering.
- Review code-splitting and lazy-loading when the change increases client weight.

### Server and Data Performance

- Check for N+1 patterns, missing pagination, repeated external calls, or queries lacking obvious selectivity.
- Review caching, batching, and timeouts where relevant.

### Measurement

- Prefer evidence such as benchmarks, traces, request timings, or before/after comparisons when available.
- If precise measurement is unavailable, explain the likely cost model instead of asserting certainty.

## Output

Provide:

- likely regression risks
- evidence or reasoning behind them
- recommended measurement or mitigation

## Guardrails

- Focus on meaningful paths, not theoretical micro-optimizations.
- Distinguish confirmed regressions from suspicious patterns that need measurement.
