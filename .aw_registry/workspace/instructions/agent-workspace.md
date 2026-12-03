## Workspace Contract

- Use this workspace as a generic engineering template.
- Do not introduce organization-specific names, private URLs, cloud project identifiers, or product assumptions unless the user explicitly asks for a project-specific fork.
- Keep guidance concise, reusable, and easy to adapt across repositories and teams.

## Rules And Sources

- Treat `.aw_registry/` as the canonical reusable source for skills, references, and shared workflow guidance.
- Treat `.agents/skills/` and `.agents/references/` as generated tool-facing outputs.
- Regenerate generated outputs after changing canonical skills or canonical instruction sources.
- User-level files (`.agents/global/`, `.agents/rules/`) are generated from `global.md` and the manifest `domainPaths`; edit those, not the outputs.
- The Engineering Rules section below is compiled from `.aw_rules/rule-manifest.json`; edit the manifest, not the generated files.

## Working Style

- Prefer reusable guidance over company-specific policy.
- Preserve the separation between reusable template content and consuming-project local overrides.
- Keep documentation actionable, implementation guidance focused, and examples neutral.

## Validation

- Run `node scripts/sync-rules.mjs` and `node scripts/sync-instructions.mjs` after changing `.aw_rules/rule-manifest.json` or this canonical instruction source.
- Run `node scripts/sync-skills.mjs --check` after changing canonical skills.
- In this workspace, a change to scripts, hooks, CI, or canonical sources updates the docs pages `node scripts/docs-impact.mjs` names and adds an entry to `website/docs/changelog.md`, in the same commit. When no reader of the docs would notice the change, add the commit trailer `Docs-Impact: none — <reason>` instead.
- Before considering workspace changes ready, run:
  - `node --test scripts/generic-workspace.test.mjs`
  - `node --test scripts/installer-setup.test.mjs`
  - `node --test scripts/aw-skills.test.mjs scripts/global-instructions.test.mjs` (includes the skill routing eval: top-3 recall must stay at or above 0.8)
  - `node scripts/sync-docs.mjs --check`
  - `node scripts/docs-impact.mjs --staged` and `node scripts/docs-impact.mjs --references`
  - `npm --prefix website ci && npm --prefix website run build`
  - `git diff --check`
