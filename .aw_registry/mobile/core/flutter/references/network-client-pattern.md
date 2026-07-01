# Network Client Pattern

Flutter services should keep transport details behind a typed client boundary.

## Checks

- shared client or wrapper owns low-level HTTP concerns
- service methods return typed success or failure results
- response mapping and error mapping are centralized
- callers do not parse raw payload maps everywhere
- cancellation, retries, or timeouts are handled deliberately

## Review Question

- Can a caller understand the result contract without reading transport code?
