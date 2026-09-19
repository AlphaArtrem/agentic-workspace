---
title: Add a reference
description: Add a reusable reference document to the registry, link it from skills or rules, and regenerate the mirror and the catalog.
sidebar_position: 3
keywords: [add a reference, reference, registry.json, references mirror, used by skills]
---

# Add a reference

A reference is durable supporting material, such as a checklist, template, or contract, that skills and rules point to instead of repeating it. Like a skill, it is one Markdown file in `.aw_registry/` plus one entry in `.aw_registry/registry.json`.

## 1. Write the file

Put it in the `references/` folder of its domain, for example `.aw_registry/workspace/references/` or `.aw_registry/platform/core/references/` (the domain table is on [Add a skill](./add-a-skill.md#1-pick-the-domain-and-folder)).

- Start with a level-one heading; the catalog uses it as the page title.
- No frontmatter is needed, and the skill rubric (required sections, description prefixes) does not apply to references.
- Keep it project-neutral: the neutrality scan in `node --test scripts/generic-workspace.test.mjs` covers every file in `.aw_registry/`.
- Relative links must resolve to other registered files. References are copied **as-is** into the flat `.agents/references/` folder, so a link from one reference to another only keeps working in the mirror when both end up side by side there. `node scripts/installability-smoke-test.mjs` reports any that break.

## 2. Register it

The entry for the existing release notes template:

```json
{
  "name": "workspace:release-notes-template",
  "type": "reference",
  "path": "workspace/references/release-notes-template.md",
  "description": "Template for organizing release notes by features, improvements, fixes, and required actions.",
  "status": "stable",
  "domain": "workspace",
  "reviewedAt": "2026-07-02"
}
```

The fields are the same as for a skill, except that a reference has no `phases` and no `mirrorSlug`. `name` is `<domain>:<file name without .md>` and must be unique, and `path` must point at an existing file. Every file under `.aw_registry/` except `registry.json`, `registry.schema.json`, `fidelity-map.json`, `AW-PROTOCOL.md`, `quality/`, and `evals/` must be registered, or the workspace tests fail.

In the mirror the file keeps its name, `.agents/references/<file>.md`. When two registered references share a file name, both get a name built from their path instead, so neither overwrites the other.

## 3. Use it

- **From a skill**: link it with a relative path from the `SKILL.md`, usually in a `## References` section. The skill mirror rewrites the link to the mirror location, and the reference's catalog page lists the skill under "Used by skills".
- **From a rule**: set the rule's `reference` field to the reference `name`; see [Add a rule](./add-a-rule.md). The compiled rule then ends with a pointer such as `` (details: `security-checklist` in the installed references) ``.

## 4. Regenerate and validate

```bash
node scripts/sync-skills.mjs
node scripts/sync-docs.mjs
node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
node scripts/installability-smoke-test.mjs
node scripts/sync-docs.mjs --check
npm --prefix website run build
```

The catalog page appears at `website/docs/catalog/references/<category>/<name>.md`, and its "Edit this page" link opens the canonical file in `.aw_registry/`.
