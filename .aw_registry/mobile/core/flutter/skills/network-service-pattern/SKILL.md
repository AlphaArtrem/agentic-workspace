---
name: mobile-core-flutter:network-service-pattern
description: Use when building Flutter service clients so requests, typed results, error mapping, and client ownership stay consistent.
---

# Flutter Network Service Pattern

## Goal

Wrap network access behind typed service classes that isolate transport concerns from stores and widgets.

## Workflow

1. Define the service boundary.
   Group related endpoints or operations into a named service rather than scattering raw HTTP calls.
2. Standardize request and response handling.
   Status validation, payload mapping, and exception conversion should happen in one predictable place.
3. Return typed outcomes.
   Services should expose clear success or failure results that callers can pattern-match without transport leakage.
4. Keep the service stateless.
   Configuration and client dependencies belong in construction, not in hidden global side effects.
5. Make error semantics explicit.
   Distinguish network, validation, cancellation, and server-side failures where that changes caller behavior.
6. Verify from the outside in.
   Unit tests should prove the mapping and error behavior without requiring a full app boot.

## Service Contract Rules

- Services own endpoint paths, request construction, response decoding, and error mapping. Stores and widgets should not parse raw transport responses.
- Return typed results such as `Result<Failure, T>` or an equivalent sealed outcome. Callers should not infer success from nullable data or inspect low-level HTTP exceptions.
- Map low-level errors into caller-meaningful categories: no network, timeout, cancellation, validation failure, authentication failure, authorization failure, not found, conflict, and server failure.
- Keep request models and response mappers close to the service boundary. A mapper should make field renames, default values, and unknown enum handling visible.
- Support cancellation, stale-response checks, retries, or timeouts when the UI can trigger repeated requests or leave the screen while a request is in flight.
- Avoid storing user or tenant context inside long-lived service state unless the lifecycle and invalidation behavior are explicit.

## Test Cases

- successful response maps to the expected model
- malformed payload returns a typed failure
- known status codes map to distinct failures where behavior differs
- network timeout or cancellation does not update stale state
- request includes required identifiers, headers, and query parameters
- service does not expose raw client responses to callers

## Output

Describe:

- client ownership
- request contract
- response mapping
- error mapping
- test strategy

## Guardrails

- Avoid raw network calls directly inside widgets or stores.
- Do not return ambiguous loosely typed maps when a model exists.
- Service methods should tell callers what happened, not force them to guess from low-level exceptions.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [network-client-pattern](../../references/network-client-pattern.md)
- [mobile-testing-baseline](../../references/mobile-testing-baseline.md)
