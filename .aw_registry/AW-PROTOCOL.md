# Agent Workspace Protocol

This protocol defines reusable expectations for AI-assisted engineering workflows.

## Phase Banners

Use clear phase names when a workflow has multiple stages:

```text
WORKSPACE > DISCOVERY
WORKSPACE > IMPLEMENTATION
WORKSPACE > VERIFICATION
```

## Status Values

- `complete`: finished and verified.
- `failed`: attempted and did not pass verification.
- `in_progress`: actively running.
- `pending`: not started.

## Execution Expectations

1. Understand the task and relevant project context.
2. Load only the rules and references needed for the active domain.
3. Make small changes with tests or validation.
4. Record assumptions when project-specific information is missing.
5. Verify before reporting completion.

## Learning Capture

When a reusable lesson emerges, save it as a project-neutral note under `.aw_registry/workspace/references/` or in the consuming project's local documentation.

Do not store secrets, private incidents, customer information, or internal URLs in reusable registry material.
