# Testing Patterns

Use the narrowest test that gives confidence in the behavior.

- Unit tests for pure logic and local branches.
- Integration tests for adapters, persistence, and service boundaries.
- Contract tests for APIs, events, and shared schemas.
- End-to-end tests for critical user journeys.

Prefer realistic inputs and public behavior over private implementation details.

## Behavior-First Assertions

Tests should describe what users, callers, or downstream systems observe.

Assert on:

- Inputs and outputs.
- State changes visible through public APIs.
- Events, calls, or persisted records that form a contract.

Avoid:

- Private method assertions.
- Snapshot tests that hide intent.
- Tests that only mirror implementation details.
