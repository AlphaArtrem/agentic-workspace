# Agent Instructions

This repository is a generic engineering workspace. Keep all changes project-agnostic unless the user explicitly asks to customize it for a specific organization or product.

## Working Rules

- Prefer reusable guidance over company-specific policy.
- Keep documentation concise, actionable, and easy to adapt.
- Use `.aw_rules/AGENTS.md` as the first stop for coding standards.
- Load only the domain rule files relevant to the task.
- Treat registered skill entries under `.aw_registry/` as the canonical reusable skill source.
- Treat `.agents/skills/` as generated output; regenerate it after changing canonical skills.
- Preserve the separation between reusable template content and consuming-project local overrides.
- Do not commit secrets, internal URLs, private team names, or organization-specific repository names.

## Validation

Run these checks before considering a change ready:

```bash
node --test scripts/generic-workspace.test.mjs
hugo --quiet
git diff --check
node scripts/sync-skills.mjs --check
```

## Editing Guidance

- Keep rule files small and point to references for detail.
- Keep skill files concise and practical; prefer focused workflows over broad “do everything” agents.
- Prefer examples with neutral names such as `tenantId`, `accountId`, `ProjectService`, and `ExampleClient`.
- For frontend guidance, require centralized design tokens and a design system without naming a specific vendor.
- For infrastructure guidance, describe provider-neutral outcomes before adding cloud-specific examples.
