# Testing Hooks

Frontend tests stay more stable when UI surfaces expose durable ways to interact and assert.

## Good Hooks

- accessible roles and names
- stable data attributes where roles are insufficient
- public component outputs and state changes
- predictable loading, empty, and error markers

## Avoid

- selectors tied to visual class names only
- brittle DOM-depth assertions
- tests that depend on internal implementation shape instead of behavior

## Review Question

- If the visual styling changes, will the test still prove the same behavior?
