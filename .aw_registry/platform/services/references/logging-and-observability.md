# Logging And Observability

Observability for services should make failures explainable without leaking secrets or flooding the signal.

## Baseline Signals

- request and job identifiers
- tenant or scope context when safe
- dependency latency and error category
- retry counts and queue lag for async systems
- health and saturation indicators

## Logging Rules

- prefer structured fields over interpolated strings
- emit one authoritative error event per failure boundary
- keep sensitive data out of logs
- use stable event names when alerts or dashboards depend on them

## Metrics And Traces

- track latency, throughput, error rate, and saturation for important paths
- propagate trace context through async boundaries when the platform supports it
- align alerts with user-visible or operator-visible impact
