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

## References

- [network-client-pattern](../../references/network-client-pattern.md)
- [mobile-testing-baseline](../../references/mobile-testing-baseline.md)
