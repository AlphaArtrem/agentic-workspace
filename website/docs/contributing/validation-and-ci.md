---
title: Validation and CI
description: Every check the pre-commit hook and the CI workflow run, why each exists, and the full local validation stack.
sidebar_position: 6
keywords: [validation, CI, GitHub Actions, validate.yml, pre-commit, checks, pull request template]
---

# Validation and CI

Three layers run the same checks with different weight: the pre-commit hook (fast, local), the full local stack (before a pull request), and the CI workflow (on every pull request and every push to `main`). Merge only with CI green; that is also one of the workspace's own [engineering rules](../reference/generated/rules.md#universal/no-failing-checks).

## CI workflow

`.github/workflows/validate.yml` runs on `ubuntu-latest` with Node.js 22 and `contents: read` permission. The steps, in order:

| Step | Command | Why |
| --- | --- | --- |
| Setup Node | `actions/setup-node` with an npm cache keyed on `website/package-lock.json` | Node 22 for every script; the cache speeds up the docs install. |
| Check generated rules digest | `node scripts/sync-rules.mjs --check` | `.aw_rules/AGENTS.md` is committed and must match the manifest. |
| Generate mirror | `node scripts/sync-skills.mjs` | `.agents/` is gitignored, so CI builds it before anything reads it. |
| Check generated mirror | `node scripts/sync-skills.mjs --check` | Confirms the generator is deterministic and the mirror matches the registry. |
| Run workspace tests | `node --test scripts/generic-workspace.test.mjs` | Neutrality and secret scan, registry contract, mirror, links, rules digest. |
| Run installer setup tests | `node --test scripts/installer-setup.test.mjs` | Installers and README stay consistent. |
| Run project memory tests | `node --test scripts/project-memory-contract.test.mjs scripts/memory-*.test.mjs` | The 205 memory tests. `sqlite3` and `git` are preinstalled on the runner; the code falls back when they are missing. |
| Validate canonical skill quality | `node scripts/validate-skill-quality.mjs` | The skill rubric and the duplication checks. |
| Run deterministic skill evals | `node scripts/run-skill-evals.mjs` | Skills keep their required concepts. |
| Run installability smoke test | `node scripts/installability-smoke-test.mjs` | The mirror works when copied into another repository. |
| Generate coverage matrix | `node scripts/generate-coverage-matrix.mjs` | Builds the optional report, so the docs build below is checked with a report page present. |
| Generate fidelity report when available | `node scripts/generate-fidelity-report.mjs` | Prints a skip message; no backup directory exists in CI. |
| Generate docs catalog | `node scripts/sync-docs.mjs` | Generated pages are gitignored. |
| Check generated docs catalog | `node scripts/sync-docs.mjs --check` | The generator is deterministic. |
| Run docs catalog tests | `node --test scripts/sync-docs.test.mjs` | Generator contract, sidebar coverage, and the memory configuration defaults. |
| Install docs site dependencies | `npm ci` in `website/` | Exact versions from the lockfile. |
| Build docs site | `npm run build` in `website/` | Fails on any broken link, anchor, or image, and on MDX errors. |
| Check whitespace | `git diff --check` | No trailing whitespace or conflict markers in the checked-out tree. |

Publishing the site is a separate workflow, `.github/workflows/deploy-docs.yml` (**Deploy Docs Site**). It builds the site the same way and deploys it to GitHub Pages, but only when the repository variable `DOCS_DEPLOY_ENABLED` is `true`; otherwise its jobs are skipped. It does not rerun the validation steps above. See [Docs site: Deployment](./docs-site.md#deployment).

## Pre-commit hook

Enable it once per clone:

```bash
./.githooks/install.sh
```

It runs `sync-rules --check`, `sync-skills --check`, the workspace tests, `sync-docs --check`, and `git diff --check`, and stops the commit on the first failure. It skips the memory tests and the docs build to stay fast. Because it checks generated files, run `node scripts/sync-skills.mjs` and `node scripts/sync-docs.mjs` once after cloning (the installer covers the first).

## Full local stack

Run this before opening a pull request. It matches CI:

```bash
node scripts/sync-rules.mjs --check
node scripts/sync-skills.mjs && node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
node --test scripts/installer-setup.test.mjs
node --test scripts/project-memory-contract.test.mjs scripts/memory-*.test.mjs
node scripts/validate-skill-quality.mjs && node scripts/run-skill-evals.mjs && node scripts/installability-smoke-test.mjs
node scripts/sync-docs.mjs && node scripts/sync-docs.mjs --check && node --test scripts/sync-docs.test.mjs
npm --prefix website ci && npm --prefix website run build
git diff --check
```

Apart from the docs build (up to about 30 seconds without a cache), the memory tests are the slowest step (about 12 seconds on a recent laptop). Run them whenever you touch `scripts/aw-memory.mjs` or `scripts/lib/memory/`.

## Pull requests

`.github/pull_request_template.md` asks for a summary, ticks for the workspace tests, `sync-docs --check`, the docs build, and `git diff --check`, and notes on project-specific assumptions or follow-ups. Issue templates in `.github/ISSUE_TEMPLATE/` cover bug reports and feature requests.

## When a check fails

| Failure | Usual cause | Fix |
| --- | --- | --- |
| `... is out of sync` from a `--check` | A source changed without regenerating | Run the generator without `--check` and commit the source (and `.aw_rules/AGENTS.md` for rules). |
| Neutrality scan lists a file and pattern | A company, product, or private name, or something that looks like a secret | Replace it with a neutral example; for a false positive, adjust `.aw_registry/quality/neutrality-patterns.json` deliberately. |
| Link test lists `file -> target` | A relative link that does not resolve, or a site-absolute `/route` link | Link to the file with a relative path; see [Docs site](./docs-site.md#links). |
| Docs build: broken link or anchor | A renamed page or heading | Update the link; do not loosen the `throw` settings. |
| Skill quality or eval failure | See the table in [Add a skill](./add-a-skill.md#what-the-checks-catch) | |
| Orphan docs test | A new page is in no sidebar | Add it to `website/sidebars.js`. |
