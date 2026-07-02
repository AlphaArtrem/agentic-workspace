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

## Ponytail Default

- Prefer the simplest correct implementation that satisfies the requirement.
- Reuse an existing project pattern, helper, or module before adding a new one.
- Prefer standard library, runtime, and native platform features before adding custom code or new dependencies.
- Add abstraction only when repeated behavior, a real second use, or a volatile boundary justifies it.
- Do not simplify away trust-boundary validation, security controls, accessibility basics, required behavior checks, or the code-path tracing needed to understand the real change.
- Use `.aw_rules/domains/universal/references/ponytail-simplification-ladder.md` for the full ladder and boundaries.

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
