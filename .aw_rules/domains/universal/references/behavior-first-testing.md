# Behavior-First Testing

Tests should describe what users, callers, or downstream systems observe.

Prefer:

- Inputs and outputs.
- State changes visible through public APIs.
- Events, calls, or persisted records that form a contract.

Avoid:

- Private method assertions.
- Snapshot tests that hide intent.
- Tests that only mirror implementation details.
