# Reliability Checklist

Use this checklist when reviewing runtime safety and recovery behavior.

## Review Areas

- bounded timeout or cancellation behavior
- safe retry posture and idempotency
- error handling for async and background work
- graceful shutdown or cleanup behavior
- null, empty, and partial-data handling
- user-visible or operator-visible fallback behavior
- observability for failure diagnosis

## Blocking Signals

- critical flow can fail silently
- retry loop can amplify failure
- background work can corrupt or duplicate state
- dependency failure leaves no usable fallback or visibility
