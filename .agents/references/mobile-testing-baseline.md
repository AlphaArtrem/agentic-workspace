# Mobile Testing Baseline

Mobile testing should balance unit, store, widget, and integration coverage instead of overloading one layer.

## Checks

- logic is covered at the smallest useful layer first
- integration tests focus on real user journeys
- testing hooks or semantics are stable
- waits are event-driven rather than time-based
- environment setup is explicit

## Review Question

- Which layer gives the cheapest trustworthy proof for this behavior?
