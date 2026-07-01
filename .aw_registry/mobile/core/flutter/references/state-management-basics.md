# State Management Basics

Use this reference when reviewing or designing Flutter state.

## Checks

- one clear owner for mutable state
- derived state separated from source state
- side effects live near the state owner
- reactions or listeners are disposed cleanly
- widgets are not duplicating long-lived state locally

## Review Question

- If this state changes unexpectedly, where would an engineer look first?
