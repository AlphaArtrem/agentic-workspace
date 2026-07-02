---
name: platform-services:structured-logging
description: Use when adding or reviewing service logs so events carry stable fields, trace context, and safe operational detail.
---

# Structured Logging

## Goal

Produce logs that are searchable, correlated, and safe to keep in centralized observability systems.

## Workflow

1. Use structured events, not ad hoc strings.
   Prefer stable fields for tenant, request, dependency, job, and outcome context.
2. Propagate correlation context.
   Carry request IDs, trace IDs, and job IDs through sync and async execution paths.
3. Separate severity from detail.
   Keep high-cardinality payloads and stack traces at the right level instead of burying them in generic info logs.
4. Redact sensitive data.
   Never log secrets, raw credentials, or avoidable personal data.
5. Align logs with failure handling.
   Emit one meaningful error event per failure boundary, not a cascade of duplicates.
6. Verify queryability.
   Check that the chosen fields support debugging, alerting, and audit trails.

## Output

Define:

- logging schema or core fields
- context propagation path
- redaction rules
- event naming conventions
- log-based troubleshooting expectations

## Guardrails

- Avoid `console.log` style output in long-lived services.
- Do not rely on free-form strings when a stable field would be better.
- Logging every internal step is not observability; log the decision points and state transitions that matter.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [logging-and-observability](../../references/logging-and-observability.md)
- [tenant-context](../../references/tenant-context.md)
