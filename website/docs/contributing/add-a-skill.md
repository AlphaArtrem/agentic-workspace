---
title: Add a skill
description: Write a canonical skill, register it, add an optional eval, regenerate the mirror and docs, make it discoverable, update your install, pass validation, and publish.
sidebar_position: 2
keywords: [add a skill, new skill, SKILL.md, registry.json, mirrorSlug, phases, skill quality, evals, skills-developer, discovery, install, publishing, changelog]
---

# Add a skill

A skill is one `SKILL.md` file in `.aw_registry/`, listed in `.aw_registry/registry.json`. Everything else (the `.agents/skills/` mirror, the catalog page, the phase listings) is generated from those two. The steps below were run end to end on a scratch copy of this repository with a sample skill, `workspace:changelog-entry`; every command passed, and the failure messages quoted here are what the validators printed when a step was skipped.

To have an agent do this with you, use the `aw-core-skills-developer` skill ([Skills Developer](../catalog/skills/core/skills-developer.md)). It runs this whole guide, including discovery, local install, docs, changelog, and publishing.

## 1. Pick the domain and folder

The `domain` decides where the file lives, which catalog category it lands in, and the prefix of its mirror slug.

| Domain | Skill folder under `.aw_registry/` | Category | Mirror slug prefix |
| --- | --- | --- | --- |
| `workspace` | `workspace/skills/` | workspace | `aw-workspace-` |
| `platform-core` | `platform/core/skills/` | core | `aw-core-` |
| `platform-frontend` | `platform/frontend/skills/` | frontend | `aw-frontend-` |
| `platform-services` | `platform/services/skills/` | services | `aw-services-` |
| `platform-review` | `platform/review/skills/` | review | `aw-review-` |
| `platform-design` | `platform/design/skills/` | design | `aw-design-` |
| `platform-sdet` | `platform/sdet/skills/` | sdet | `aw-sdet-` |
| `platform-data` | `platform/data/skills/common/` | data | `aw-data-` |
| `mobile-core-flutter` | `mobile/core/flutter/skills/` | flutter | `aw-flutter-` |
| `mobile-core-quality` | `mobile/core/quality/skills/` | mobile-quality | `aw-mobile-quality-` |
| `mobile-core-product` | `mobile/core/product/skills/` | product | `aw-product-` |

The mapping lives in `MIRROR_CATEGORIES` in `scripts/lib/registry.mjs`. A new domain needs an entry there and a one-sentence blurb in `CATEGORY_BLURBS` in `scripts/lib/docs-catalog.mjs`; the tests and the docs generator fail without them.

Search the [Catalog](../catalog/index.md) first. The quality check fails when two skills share more than 40% of their longer content lines (60 characters or more) or have the same description, so extend a close skill instead of adding a near copy.

## 2. Write `SKILL.md`

Create `<skill folder>/<slug>/SKILL.md`. The folder name is the slug: lowercase words joined by hyphens.

```markdown
---
name: workspace:changelog-entry
description: Use when a merged change needs a short changelog entry that says what changed for users and how to adopt it.
---

# Changelog Entry

## Goal

Record one user-visible change as a short, dated changelog entry.

## Workflow

1. Read the merged diff and its pull request description.
2. Name the change in one line, from the reader's point of view.
3. Add how to adopt it when readers must act.

## Output

- one dated heading
- one to three bullets

## Guardrails

- Do not list internal refactors that change nothing for readers.
```

An optional `## References` section links the references the skill relies on. The sample linked the release notes template with the relative path `../../references/release-notes-template.md`.

The rules, from `.aw_registry/quality/skill-rubric.json` and the workspace tests:

- **Frontmatter** with `name` and `description`. `name` is `<domain>:<slug>` and must equal the registry name.
- **`description`** starts with `Use when`, `Use at`, `Trigger when`, or `Apply when`, is at most 200 characters, and is not identical to another skill's. It is what agents read to decide whether to load the skill, so name the situation, not the topic.
- **Sections**: `## Goal`, `## Workflow`, `## Output`, and `## Guardrails`, exactly as level-two headings. A skill that genuinely has no workflow or output can be excused in `.aw_registry/quality/skill-exceptions.json` (`allowMissingSections`); say why in the pull request.
- **Links** are relative file links to other registered files, such as a reference in the same domain or in `.aw_registry/platform/core/references/`. They must resolve; the mirror and the catalog rewrite them for their own layout.
- **Neutral content**: no company, product, or customer names, private URLs, or secrets. The rubric's banned terms and phrases and the neutrality scan (`.aw_registry/quality/neutrality-patterns.json`) enforce part of this.
- **Short and specific**. Move long checklists into a reference and link to it.

## 3. Register it

Add an entry to the `entries` array in `.aw_registry/registry.json`:

```json
{
  "name": "workspace:changelog-entry",
  "type": "skill",
  "path": "workspace/skills/changelog-entry/SKILL.md",
  "description": "Workflow for writing a short, user-facing changelog entry for a merged change.",
  "phases": ["ship"],
  "status": "experimental",
  "domain": "workspace",
  "reviewedAt": "2026-09-19"
}
```

| Field | Required | Contract |
| --- | --- | --- |
| `name` | yes | `<domain>:<slug>`, unique across the registry, equal to the frontmatter `name`. |
| `type` | yes | `skill` (or `reference`). |
| `path` | yes | Relative to `.aw_registry/`, ends in `/SKILL.md`, unique. |
| `description` | yes | One-line summary shown in catalog tables. The frontmatter `description` is the "when to use" text. |
| `domain` | yes (tests) | One of the domains above. |
| `status` | yes (tests) | `stable`, `experimental`, or `deprecated`. Start new skills as `experimental`; the catalog page shows a caution banner. |
| `phases` | yes for skills (tests) | One or more of `plan`, `build`, `review`, `ship`, `operate`, no duplicates. The skill is listed on each phase page. |
| `reviewedAt` | no | The date you last checked the skill against current practice (`YYYY-MM-DD`). Shown as "Last reviewed". |
| `mirrorSlug` | no | Replaces the folder name in the mirror slug. Use it when the folder repeats the category, for example folder `flutter-unit-tests` in the flutter category would otherwise become `aw-flutter-flutter-unit-tests`; the tests reject that stutter. |
| `tier` | no | `core`, `stack`, or `rare`: how Claude Code lists the skill (full, name-only, name-only). Defaults from the domain; only eight skills are `core`, so leave it unset. See [Skill tiers](../concepts/skills-and-naming.md#skill-tiers). |
| `stacks` | no | Stack ids (for example `flutter`) that `aw-skills use` enables the skill under. Defaults from the domain. |
| `replacement` | when deprecated | The `name` of the registered entry that replaces a deprecated one. |

The mirror slug, which users type in their agent, is `aw-<category>-<mirrorSlug or folder name>`; the sample became `aw-workspace-changelog-entry`. `registry.schema.json` documents these fields. No script validates the registry against the schema as a whole, so a misspelled optional field (`phase` instead of `phases`) is not reported by name; the tests catch it only indirectly, for example as a skill without phases.

## 4. Add an eval (optional)

A deterministic eval checks that the skill's text keeps the concepts it must teach. Add two files with the same name:

```json title=".aw_registry/evals/fixtures/changelog-entry.json"
{
  "skill": "workspace:changelog-entry",
  "prompt": "Write a changelog entry for a merged change that renames a CLI flag."
}
```

```json title=".aw_registry/evals/expected/changelog-entry.json"
{
  "requiredConcepts": ["user-visible", "adopt"],
  "forbiddenConcepts": ["internal refactor details"]
}
```

`node scripts/run-skill-evals.mjs` passes when the `SKILL.md` contains every required concept and none of the forbidden ones (case-insensitive substrings). The `prompt` is documentation for a human or a future model-based eval; nothing sends it anywhere yet.

A skill with an eval must be `stable`. With the sample still `experimental`, the workspace tests failed with `skills with deterministic eval fixtures are marked stable` naming `workspace:changelog-entry`. Mark the skill `stable` when you add the eval, or add the eval later.

Fixtures and expected files must come in pairs with the same file name. If you add the fixture without the expected file, `run-skill-evals.mjs` exits 1 and names the file to add, while still checking every other fixture:

```text
.aw_registry/evals/fixtures/changelog-entry.json: missing expected file .aw_registry/evals/expected/changelog-entry.json; add it with "requiredConcepts" and "forbiddenConcepts" arrays, or remove the fixture
```

An expected file without a fixture is reported the same way as an orphan.

## 5. Regenerate

`sync-skills` rewrites `.agents/skills/` and `.agents/references/`; `sync-docs` rewrites the catalog page and the phase listings.

```bash
node scripts/sync-skills.mjs
node scripts/sync-docs.mjs
```

The skill is now in `.agents/skills/aw-workspace-changelog-entry/SKILL.md` and, because the installer links that directory into your home, available to your agents without reinstalling. Its docs page is `website/docs/catalog/skills/workspace/changelog-entry.md`, and the reference it links to lists it under "Used by skills".

## 6. Make it discoverable

Agents find a skill through its frontmatter `description`, so write it with the words a user would type (add, create, register, publish). Claude Code lists `core` skills with their full description and every other tier by name only; `sync-skills` records that in `.agents/skill-overrides.json`. Leave `tier` unset unless the skill must always be listed ([Skill tiers](../concepts/skills-and-naming.md#skill-tiers)).

Check with two or three phrasings:

```bash
node scripts/aw-skills.mjs find "add a new skill to the workspace" --limit 3
```

The skill should rank in the top 3. If it does not, sharpen the description or body wording and rerun step 5.

## 7. Update your local install

Home links and Antigravity's `~/.gemini/config/skills.json` entry point into this clone's `.agents/skills`, so running `sync-skills` already makes the skill available across agents. To update the Claude Code listing tiers (or re-verify the Antigravity manifest entry), run:

```bash
node scripts/aw-skills.mjs apply --user
node scripts/aw-skills.mjs apply --user --target antigravity
```

Then start a new agent session. On other machines, `git pull` and rerun the installer or the sync scripts, then `apply --user`; see [Update](../getting-started/update.md).

## 8. Validate

```bash
node scripts/sync-skills.mjs --check
node scripts/validate-skill-quality.mjs
node scripts/run-skill-evals.mjs
node --test scripts/generic-workspace.test.mjs
node --test scripts/installer-setup.test.mjs
node --test scripts/aw-skills.test.mjs scripts/global-instructions.test.mjs
node scripts/installability-smoke-test.mjs
node scripts/sync-docs.mjs --check
node --test scripts/sync-docs.test.mjs
node scripts/docs-impact.mjs --staged
node scripts/docs-impact.mjs --references
npm --prefix website ci && npm --prefix website run build
git diff --check
```

`docs-impact --staged` reads the staged files, so `git add` your changes first. The `aw-skills` tests include the routing eval: if adding your skill pushes top-3 recall over `scripts/fixtures/skill-routing.json` below 0.8, they fail (and so does CI); sharpen the descriptions that now win the wrong prompts.

With the sample skill all of these passed: 105 skills validated, the 20 workspace tests and 8 docs tests passed, 223 generated docs files, and the site built. Preview the page with `npm --prefix website run start`.

## What the checks catch

| Mistake | Fails in | What it prints |
| --- | --- | --- |
| Description does not start with an allowed prefix | skill quality | `description must start with one of: ...` and the four prefixes |
| A required section missing, or not a `##` heading | skill quality | `missing required section: Output` |
| A relative link that does not resolve | skill quality, sync-docs | `broken relative reference: ...`, and from sync-docs "does not resolve to a registered entry" |
| File added but not registered | workspace tests | the path, under the test for unregistered canonical files |
| Frontmatter `name` differs from the registry | workspace tests | `registry=<name> frontmatter=<name>` for the file |
| Skill edited, mirror not regenerated | `sync-skills --check` | "generated skill content mismatch for" the mirror file |
| Skill edited, docs not regenerated | `sync-docs --check` | `changed:` and the catalog page path |
| New skill crowds others out of skill search | `aw-skills` tests | `skill routing top-3 recall: <hits>/<total>` and the test "routing eval: top-3 recall over the fixture prompts" |
| Eval on an experimental skill | workspace tests | the test "skills with deterministic eval fixtures are marked stable", naming the skill |

"Skill quality" is `node scripts/validate-skill-quality.mjs` and "workspace tests" is `node --test scripts/generic-workspace.test.mjs`.

## Sibling files

A skill folder can hold more than `SKILL.md`, such as a small launcher script or a template. `sync-skills` copies each of them into the mirror folder with the same relative path, and `sync-skills --check` fails when one is missing, extra, or differs. Claude Code expands `${CLAUDE_SKILL_DIR}/<file>`, while Codex, Antigravity, and Cursor do not, so cross-agent skills should prefer installed wrappers (`aw-skills`, `~/.agents/bin/aw-skills`) or fall back to resolving sibling files relative to the `SKILL.md` path the agent read.

## Change, deprecate, or remove a skill

- **Change**: edit the canonical `SKILL.md`, update `reviewedAt`, and run steps 5 to 8. Never edit `.agents/` or `website/docs/catalog/`; the next sync overwrites them.
- **Deprecate**: set `status` to `deprecated` and `replacement` to the successor's name. The catalog page gets a warning that links to the replacement.
- **Remove**: delete the folder, its registry entry, and any eval fixture, then fix links that pointed to it. The generators remove the stale mirror folder and catalog page.

Each of these also gets a changelog entry (see below).

## Docs, changelog, and publishing

A change to a canonical source needs the docs pages that `node scripts/docs-impact.mjs --staged` names, plus an entry at the top of `website/docs/changelog.md`: a `## YYYY-MM-DD: <title>` heading followed by bold-led bullets. When no reader would notice the change, use the commit trailer `Docs-Impact: none — <reason>` instead. Never edit the generated catalog pages.

Commit the canonical `SKILL.md`, the registry entry, the eval pair, the docs, and the changelog together. `.agents/` is generated and gitignored, so it is not part of the commit. Then push or open a pull request; see [Validation and CI](./validation-and-ci.md) for what CI runs. Do not publish with failing checks.
