---
title: "Quality Gates"
weight: 50
draft: false
---

# Quality Gates

Every consuming project should define gates that match its risk profile.

## Baseline Gates

- Unit and integration tests for behavior changes.
- Static analysis or linting for the active language.
- Type checks where the stack supports them.
- Secret scanning.
- Documentation updates for public contracts.
- Build verification before merge.

## Agent Workspace Gates

Run:

```bash
node --test scripts/generic-workspace.test.mjs
hugo --quiet
```
