## Workspace Contract

- Use this workspace as a generic engineering template.
- Do not introduce organization-specific names, private URLs, cloud project identifiers, or product assumptions unless the user explicitly asks for a project-specific fork.
- Keep guidance concise, reusable, and easy to adapt across repositories and teams.

## Rules And Sources

- Treat `.aw_registry/` as the canonical reusable source for skills, references, and shared workflow guidance.
- Treat `.agents/skills/` and `.agents/references/` as generated tool-facing outputs.
- The Engineering Rules section below is compiled from `.aw_rules/rule-manifest.json`; edit the manifest, not the generated files.

## Skill Usage

- Use the generated skill catalog when a relevant workflow or domain skill applies.
- Mirrored skills are named `aw-<category>-<slug>`; `.agents/skills/README.md` lists them all by category and task phase.
- Prefer narrow, relevant skills over broad “do everything” behavior.
- Regenerate generated outputs after changing canonical skills or canonical instruction sources.

## Working Style

- Prefer reusable guidance over company-specific policy.
- Preserve the separation between reusable template content and consuming-project local overrides.
- Keep documentation actionable, implementation guidance focused, and examples neutral.

## Validation

- Run `node scripts/sync-rules.mjs` and `node scripts/sync-instructions.mjs` after changing `.aw_rules/rule-manifest.json` or this canonical instruction source.
- Run `node scripts/sync-skills.mjs --check` after changing canonical skills.
- Before considering workspace changes ready, run:
  - `node --test scripts/generic-workspace.test.mjs`
  - `node --test scripts/installer-setup.test.mjs`
  - `hugo --quiet`
  - `git diff --check`
