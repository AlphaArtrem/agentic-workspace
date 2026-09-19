---
title: Customize the template
description: Brand the docs site, change instructions, rules, and skills, add project-specific rules, and start your own repository from the template.
sidebar_position: 8
---

# Customize the template

The workspace is a template: you can use it as is, adapt it for a team, or start a new repository from it. Every change goes into a canonical source, followed by the sync script that regenerates what depends on it.

## Brand the docs site

| Change | Where |
| --- | --- |
| Site title, tagline, navbar and footer text | `website/docusaurus.config.js` |
| Site URL, base path, repository link | The `DOCS_SITE_URL`, `DOCS_BASE_URL`, and `DOCS_REPO_URL` environment variables where the site is built. Do not hardcode them. See [Docs site](../contributing/docs-site.md#environment-variables). |
| Logo | Replace `website/static/img/logo.svg` |
| Colors | The color tokens in `website/src/css/custom.css` (light and dark scales) |
| Project-specific pages | Add them under `website/docs/`, for example `website/docs/projects/`, or keep this repository a clean template. |

Check the result with `npm --prefix website run build`; the build fails on broken links.

## Change the agent instructions

1. Edit `.aw_registry/workspace/instructions/agent-workspace.md`.
2. Regenerate the instruction files:

   ```bash
   node scripts/sync-instructions.mjs
   ```

Your agents pick up the change in their next session, because the installed links point at the regenerated files. See [Edit the agent instructions](../contributing/edit-instructions.md) for the full steps.

## Change the engineering rules

1. Edit `.aw_rules/rule-manifest.json`. Each rule has an `id`, a `severity` (`MUST` or `SHOULD`), its `domains`, and a one-sentence `statement`.
2. Regenerate the digest and the instruction files:

   ```bash
   node scripts/sync-rules.mjs
   node scripts/sync-instructions.mjs
   ```

`sync-instructions.mjs` stops if the compiled rules grow beyond 8 KiB, because they are loaded into every session; keep statements short. The `aw-workspace-repo-rule-generation` skill helps write rules that are specific and enforceable. See [Rules system](../concepts/rules-system.md) and [Add a rule](../contributing/add-a-rule.md).

## Add project-specific rules

Rules for one consuming project belong in that project, not in this template. The convention is a `.aw_rules.local/` folder in the consuming project, with rules that may narrow the workspace rules but should not weaken security, privacy, or test requirements.

:::note A convention, not a feature
No script in this workspace reads `.aw_rules.local/`. Its rules reach agents only if the project also puts them where agents look, for example in the project's own `AGENTS.md` or `CLAUDE.md`.
:::

## Add or change skills

1. Add or edit the skill under the matching `.aw_registry/**/skills/` subtree, and register a new one in `.aw_registry/registry.json` with its `name`, `type`, `path`, `description`, `domain`, `phases`, and `status`.
2. Regenerate the mirror and the docs catalog:

   ```bash
   node scripts/sync-skills.mjs
   node scripts/sync-skills.mjs --check
   node scripts/sync-docs.mjs
   ```

3. Validate:

   ```bash
   node --test scripts/generic-workspace.test.mjs
   node scripts/validate-skill-quality.mjs
   ```

The `aw-core-skills-developer` skill walks through writing a skill that stays concise, registered, mirrored, and validated. [Add a skill](../contributing/add-a-skill.md) covers every field, check, and failure message; [Agent Registry](../concepts/registry.md) describes the registry contract.

## Keep it project-neutral, or fork deliberately

The template's tests include a project-neutrality scan (`node --test scripts/generic-workspace.test.mjs`) that fails on company-specific names and secret-like placeholders; its patterns are in `.aw_registry/quality/neutrality-patterns.json`. Keep the template generic. If you need a project-specific fork, make it a separate repository and adjust the scan there on purpose.

## Start your own repository from the template

After validating the template, replace its Git history with your own:

```bash
rm -rf .git
git init
git branch -M main
git add .
git commit -m "Initial generic agentic engineering workspace"
git remote add origin <new-repo-url>
git push -u origin main
```

:::caution
`rm -rf .git` deletes this clone's history. Run it only in a fresh copy you intend to become the new repository. The generated files are gitignored, so they stay out of the first commit; run the [installer](../getting-started/install.mdx) from the new repository to regenerate them and repoint the links in your home directory.
:::

To enable the Git hooks in your copy:

```bash
./.githooks/install.sh
```

The pre-commit hook runs the sync checks, the workspace tests, the docs catalog drift check, and `git diff --check`.
