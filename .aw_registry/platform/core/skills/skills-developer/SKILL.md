---
name: platform-core:skills-developer
description: Use when adding, creating, changing, or retiring a workspace skill end to end: write, register, eval, sync mirror and docs, make it discoverable, validate, publish.
---

# Skills Developer

## Goal

Take a skill from idea to published, discoverable, and validated, with canonical files as the only source.

## Workflow

1. Search first: `node scripts/aw-skills.mjs find "<what the skill does>"` and the catalog. Extend a close skill
   instead of copying it; the quality check rejects more than 40% shared long lines or an identical description.
2. Pick the domain and folder. The domain table is `MIRROR_CATEGORIES` in `scripts/lib/registry.mjs`; a new domain
   also needs a blurb in `CATEGORY_BLURBS` in `scripts/lib/docs-catalog.mjs`.
3. Write `<folder>/<slug>/SKILL.md`: frontmatter `name` as `<domain>:<slug>`; a `description` of at most 200
   characters that starts with `Use when` and uses the words a user would type, because agents match on it; the
   `## Goal`, `## Workflow`, `## Output`, `## Guardrails` sections; relative links to registered files only.
4. Register it in `.aw_registry/registry.json`: name, type, path, description, domain, `status: experimental`,
   phases, reviewedAt. Set `mirrorSlug` only to avoid a stutter; leave `tier` unset unless it must always be listed.
5. Optional eval pair in `.aw_registry/evals/fixtures/<slug>.json` and `.aw_registry/evals/expected/<slug>.json`.
   A skill with an eval must be `stable`.
6. Regenerate: `node scripts/sync-skills.mjs` (mirror and skill-overrides) then `node scripts/sync-docs.mjs`
   (catalog page and phase lists).
7. Make it discoverable: run `node scripts/aw-skills.mjs find "<phrasing>"` with two or three phrasings a user would
   type. The skill should rank in the top 3; if not, sharpen the description and body wording and rerun step 6.
8. Update the local install: run the workspace installer (or `node scripts/aw-skills.mjs apply --user` for Claude Code
   and `node scripts/aw-skills.mjs apply --user --target antigravity` for Antigravity). Home links and `skills.json`
   already point at the mirror, so start a new agent session to pick the skill up.
9. Docs and changelog: `git add` the changes, run `node scripts/docs-impact.mjs --staged`, update the pages it
   names (always the human guide when the process changed), and add a `website/docs/changelog.md` entry.
10. Validate: `sync-skills.mjs --check`, `validate-skill-quality.mjs`, `run-skill-evals.mjs`, the
    `node --test` suites (`generic-workspace`, `installer-setup`, `aw-skills` with its routing eval at a 0.8
    top-3 recall bar, `global-instructions`), `installability-smoke-test.mjs`,
    `sync-docs.mjs --check`, `docs-impact.mjs --references`, `npm --prefix website ci && npm --prefix website run build`,
    and `git diff --check`.
11. Publish: commit the canonical source, registry, eval, docs, and changelog together (generated `.agents/` is
    gitignored). Push or open a PR per repo policy, only with the user's go-ahead and never with failing checks.
12. Other machines: `git pull`, then rerun the workspace installer (`bash scripts/install-aw-unix.sh` or
    `.\scripts\install-aw-windows.ps1`), which regenerates outputs and updates Claude Code, Codex, Cursor, and Antigravity.

To change a skill, edit the canonical file, update `reviewedAt`, and rerun steps 6 to 10. To deprecate, set
`status: deprecated` and `replacement`. To remove, delete the folder, registry entry, eval, and inbound links.

## Output

- canonical path and registry entry
- eval pair, if any
- mirror slug (`aw-<category>-<slug>`)
- discovery query results with the skill's rank
- docs pages updated and the changelog entry
- validation commands with results
- commit and push status
- local install status

## Guardrails

- Generated files (`.agents/`, `website/docs/catalog/`, `AGENTS.md`, `CLAUDE.md`, `AGENT.md`, `.cursor/rules/`) are never the source; regenerate them.
- Ask before pushing or opening a PR.
- No private names, URLs, or secrets; rewrite or drop dependencies on unavailable private tools.
- Do not raise a skill to the `core` tier without a reason; it costs listing budget in every session.
- Keep the body short; move long checklists into a shared reference.

## References

- [plan-templates](../../references/plan-templates.md)
- [rule-writing-guidelines](../../references/rule-writing-guidelines.md)
