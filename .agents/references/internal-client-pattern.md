# Internal Client Pattern

Wrap outbound service calls in focused clients instead of scattering transport details across the codebase.

## Client Responsibilities

- know the dependency route or operation names
- attach auth, tenant, and trace context
- set timeout and retry policy
- normalize dependency failures
- expose typed or validated responses to callers

## Caller Responsibilities

- pass only the context and payload needed for the call
- handle documented failure modes
- avoid rebuilding transport concerns inline

## Review Questions

- Is there one clear owner for the dependency contract?
- Are retry and timeout rules local to the client?
- Can the dependency be mocked or swapped without changing business logic?
