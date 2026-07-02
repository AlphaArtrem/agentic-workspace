# Migration Safety

Use this reference when planning or reviewing data migrations.

## Safety Topics

- compatibility window between old and new shapes
- idempotent rerun behavior
- chunking or batching strategy
- validation method
- rollback or stop condition
- live-write handling during the migration window

## Review Question

- If this migration stops halfway through, what state is the system left in?
