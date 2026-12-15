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
- In this workspace, `website/docs/` is a built Docusaurus surface (`product_docs`): a change to scripts, hooks, CI, or canonical sources updates the pages `node scripts/docs-impact.mjs` names and adds an entry to `website/docs/changelog.md` in the same commit (or `Docs-Impact: none — <reason>`). Internal/agent prose docs stay memory-SSOT.
- Before considering workspace changes ready, run:
  - `node --test scripts/generic-workspace.test.mjs`
  - `node --test scripts/installer-setup.test.mjs`
  - `node --test scripts/aw-skills.test.mjs scripts/global-instructions.test.mjs` (includes the skill routing eval: top-3 recall must stay at or above 0.8)
  - `node scripts/sync-docs.mjs --check`
  - `node scripts/docs-impact.mjs --staged` and `node scripts/docs-impact.mjs --references`
  - `npm --prefix website ci && npm --prefix website run build`
  - `git diff --check`

## Releasing A Change

Every tested change to this workspace ships the same way, without the user having to ask; details in `website/docs/contributing/release-procedure.md`.

1. Work on a branch in its own worktree, so the main checkout (which this machine's install runs from) stays on `main`.
2. In the same commits: tests for behaviour changes, the docs pages `node scripts/docs-impact.mjs` names, and a changelog entry in the release format (what and why, then Added, Improved, Fixed, Removed, How to use, as they apply).
3. Run the Validation stack, push, and open a pull request.
4. Have an independent reviewer read the diff; fix and re-run until no high-severity finding remains.
5. Before merging, merge or rebase the branch onto the latest `origin/main`, push, and wait for CI on the new head; merge only when the required checks pass on that result.
6. Deploy on this machine: in the main checkout run `git pull --ff-only` and `bash scripts/install-aw-unix.sh`, then check `node scripts/sync-skills.mjs --check` and that `aw-memory boot --lite` prints the session card in a memory project.
7. Record the new stage with `aw-memory stage`, and the slice's verified results, decisions and traps with `aw-memory record` (tests with `aw-memory attempt`), or `aw-memory close-session`.

A project pinned to its own checkout of the workspace moves to the new release only on the user's explicit yes.

## No Manual Steps For Users

A user who installed the workspace once gets the benefit of every change, fix, update, and optimisation without running anything or editing settings. The one-time install (and its PATH hint, which has a fallback) and opting a project into memory are the only setup.

- If a change needs something done on the user's machine (a new or changed hook, a setting, a skill listing, a data migration), the change makes the installer do it, idempotently, and a test covers it. Never ship a "run X to pick this up" step.
- A changelog entry's **How to use** says what now happens on its own and how to notice it, not a command for the user.
- Until updates install themselves, updating (pull, then the installer) remains manual. Codex requires review of new or changed user-level hooks in `/hooks`. Supported installer authorization remains open work.
- Agents, not users, decide where guidance lives: every-session lines in `global.md`, file-specific rules in the manifest, procedures in skills, project facts in AW memory. A line that will not fit goes into a skill with a one-line pointer, or the cap is raised in its own reviewed change.
