# Network Client Pattern

Flutter services should keep transport details behind a typed client boundary.

## Checks

- shared client or wrapper owns low-level HTTP concerns
- service methods return typed success or failure results
- response mapping and error mapping are centralized
- callers do not parse raw payload maps everywhere
- cancellation, retries, or timeouts are handled deliberately
- raw client responses and transport exceptions do not leak into stores or widgets
- typed failures distinguish behaviorally different outcomes
- repeated requests cannot overwrite newer state with stale data
- request identifiers, tenant or account context, and auth headers are explicit at the service boundary

## Mapping Expectations

- Decode payloads once at the service boundary.
- Convert status codes and transport errors into typed failures.
- Keep retry, cancellation, and timeout policy visible.
- Cover success, known failure, malformed payload, and cancellation in tests.

## Review Question

- Can a caller understand the result contract without reading transport code?
