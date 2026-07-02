# E2E Scope

End-to-end tests should protect the critical paths that matter most to users and release confidence.

## Good Candidates

- core signup, purchase, booking, or save flows
- permission-sensitive journeys
- workflows that span multiple services or UI areas
- regressions that lower-level tests repeatedly miss

## Poor Candidates

- exhaustive validation matrices
- low-level formatting checks
- every branch of business logic when API or unit tests can cover it faster

## Scope Rule

Use E2E to prove integrated behavior, not to carry the entire testing pyramid alone.

## Automation Structure

- Use Page Object or screen-object helpers for repeated workflows and selectors.
- Keep helpers behavior-oriented so tests still read like user journeys.
- Capture trace, screenshot, and log evidence for critical release paths.
