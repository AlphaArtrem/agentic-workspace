# CLAUDE.md

Use this workspace as a generic engineering template. Do not introduce organization-specific names, private URLs, cloud project identifiers, or product assumptions unless the user asks for a project-specific fork.

Canonical reusable skills live in `.aw_registry/workspace/skills/`.
If you update those skills, regenerate `.agents/skills/` with:

```bash
node scripts/sync-skills.mjs
```

Before completing work, run:

```bash
node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
hugo --quiet
```
