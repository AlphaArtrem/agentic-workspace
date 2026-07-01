# Testing Patterns

Use the narrowest test that gives confidence in the behavior.

- Unit tests for pure logic and local branches.
- Integration tests for adapters, persistence, and service boundaries.
- Contract tests for APIs, events, and shared schemas.
- End-to-end tests for critical user journeys.

Prefer realistic inputs and public behavior over private implementation details.
