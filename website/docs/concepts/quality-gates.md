---
title: "Quality Gates"
sidebar_position: 50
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
node scripts/validate-skill-quality.mjs
npm --prefix website ci && npm --prefix website run build
```

Reusable canonical skills are expected to keep frontmatter, actionable trigger language, required structural sections, and resolvable relative references. Exceptions should be recorded explicitly in `.aw_registry/quality/skill-exceptions.json` rather than silently bypassed in scripts.
