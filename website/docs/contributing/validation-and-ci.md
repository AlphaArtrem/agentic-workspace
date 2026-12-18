---
title: Validation and CI
description: Every check the pre-commit hook and the CI workflow run, why each exists, and the full local validation stack.
sidebar_position: 6
keywords: [validation, CI, GitHub Actions, validate.yml, pre-commit, checks, pull request template]
---

# Validation and CI

Three layers run the same checks with different weight: the Git hooks (fast, local), the full local stack (before a pull request), and the CI workflow (on every pull request and every push to `main`). Merge only with CI green; that is also one of the workspace's own [engineering rules](../reference/generated/rules.md#universal/no-failing-checks).

## CI workflow

`.github/workflows/validate.yml` runs on `ubuntu-latest` with Node.js 22 and `contents: read` permission. The steps, in order:

| Step | Command | Why |
| --- | --- | --- |
| Checkout | `actions/checkout` with `fetch-depth: 0`, `submodules: true` | Full history for the docs impact diff, plus the Mnema submodule under `packages/mnema`. |
| Setup Node | `actions/setup-node` with an npm cache keyed on `website/package-lock.json` | Node 22 for every script; the cache speeds up the docs install. |
| Check docs impact | `node scripts/docs-impact.mjs --range <base>...<head>` on a pull request, `--range <before>..<after>` on a push | Changed scripts, hooks, CI, or canonical sources come with their docs and a changelog entry. See [Writing docs](./writing-docs.md#docs-travel-with-the-change). |
| Check docs references | `node scripts/docs-impact.mjs --references` | Hand-written docs name no missing script, option, command, or path, and every script is on the Scripts page. |
| Check generated rules digest | `node scripts/sync-rules.mjs --check` | `.aw_rules/AGENTS.md` is committed and must match the manifest. |
| Generate mirror | `node scripts/sync-skills.mjs` | `.agents/` is gitignored, so CI builds it before anything reads it. |
| Check generated mirror | `node scripts/sync-skills.mjs --check` | Confirms the generator is deterministic and the mirror matches the registry. |
| Run workspace tests | `node --test scripts/generic-workspace.test.mjs` | Neutrality and secret scan, registry contract, mirror, links, rules digest. |
| Run installer setup tests | `node --test scripts/installer-setup.test.mjs` | Installers and README stay consistent. |
| Run skill search and instructions tests | `node --test scripts/aw-skills.test.mjs scripts/global-instructions.test.mjs` | `aw-skills` commands, the mirror's sibling files, and the routing eval: natural prompts in `scripts/fixtures/skill-routing.json` must find their expected skill in the top 3 of `aw-skills find` at least 80% of the time, so a new skill that crowds out others fails CI. Also the generated global instructions and agent mirrors. |
| Run skill nudge tests | `node --test scripts/skill-nudge.test.mjs scripts/skill-nudge-install.test.mjs` | The routing nudge hook: each signal fires once at its threshold and not below it, questions that only read never trigger it, main-session routing ignores subagent batches while `agent_id` subagents get a one-time `300K`-token wrap-up nudge (Claude `PostToolBatch` and Antigravity `PostInvocation`), missing/corrupt/unwritable inputs fail open, and installing or removing it keeps every other hook, including the aw-memory ones. |
| Run model split tests | `node --test scripts/model-split.test.mjs` | The Sonnet-main and Opus-advisor hooks: the guide and the advisor run only in an interactive Sonnet session and only on decision messages, the hook fails open when the advisor fails or hangs, and install or uninstall keep every other hook and a model you chose. |
| Run VM guard and process supervisor tests | `node --test scripts/vm-guard.test.mjs scripts/vm-guard-install.test.mjs scripts/process-supervisor.test.mjs` | The cross-app VM guard denies protected paths and VM control in all six apps, fails closed when it cannot run, installs and uninstalls without losing other hooks, and child process groups are always killed. |
| Run swarm worker registry and orchestrator tests | `node --test scripts/worker-registry.test.mjs scripts/swarm-orchestrator.test.mjs scripts/aw-swarm.test.mjs scripts/swarm-board.test.mjs scripts/swarm-dashboard.test.mjs scripts/transcript-claude.test.mjs scripts/transcript-codex.test.mjs scripts/transcript-copilot.test.mjs scripts/transcript-opencode.test.mjs scripts/transcript-cursor.test.mjs scripts/transcript-agy.test.mjs scripts/transcript-session.test.mjs scripts/transcript-render.test.mjs scripts/limit-eta.test.mjs scripts/model-prices.test.mjs` | Worker profiles build each CLI's headless command without skipping settings or hooks and never store a key, rate-limited profiles cool down and fail over, Wave-2 workers get their own worktree and process group, only a cross-family critic's approval of the exact commit allows a merge, and pruning never deletes unmerged work. The board tests check its sign-in, headers, live updates and idle exit. The transcript tests turn each app's recorded or synthetic session into the expected events and check the renderer against markup injection, unsafe links, code and diffs. The limit and price tests check the pace estimate (and when it stays silent) and the price layers, refresh and refusals. |
| Run AW MCP overlay tests | `node --test scripts/aw-mcp-overlay.test.mjs` | The optional memory MCP server adds five read-only workspace tools (skills, rules, advisor, health) with bounded inputs, never reads outside the installed skills, and serves them next to the memory tools over stdio. |
| Run hook health tests | `node --test scripts/hook-health.test.mjs` | The hook-health doctor and cached SessionStart hook: command parsing, runtime version checks, transcript error aggregation, AW-only `--fix-safe` repairs, once-per-24h user-only notices, and `--health` install/uninstall across Claude, Codex, and Antigravity. |
| Run rtk wiring tests | `node --test scripts/rtk-wiring.test.mjs` | Conditional `rtk` `PreToolUse` hook wiring across Claude, Codex, and Antigravity: `PATH` detection, existing user `rtk` hook preservation, fail-open fallbacks, `aw-added-settings.json` tracking, clean uninstall, and `doctor hooks` compatibility. |
| Run token benchmark and A/B tests | `node --test scripts/token-bench.test.mjs scripts/token-ab.test.mjs scripts/mnema-bridge.test.mjs` | Local transcript metrics in `token-bench.mjs` (without prompt/message text or git-repo writes), A/B harness and S1–S8 and S10 deterministic slice checks in `token-ab.mjs` (policy exit `2` on `claude`, `-pid` process-group teardown, blind-judge anonymization), and AW/Mnema bridge contracts. |
| Run project memory tests | `node --test scripts/project-memory-contract.test.mjs scripts/mnema-shim.test.mjs` and `npm --prefix packages/mnema test` | The memory tests. `sqlite3` and `git` are preinstalled on the runner; the code falls back when they are missing. |
| Validate canonical skill quality | `node scripts/validate-skill-quality.mjs` | The skill rubric and the duplication checks. |
| Run deterministic skill evals | `node scripts/run-skill-evals.mjs` | Skills keep their required concepts. |
| Run installability smoke test | `node scripts/installability-smoke-test.mjs` | The mirror works when copied into another repository. |
| Generate coverage matrix | `node scripts/generate-coverage-matrix.mjs` | Builds the optional report, so the docs build below is checked with a report page present. |
| Generate fidelity report when available | `node scripts/generate-fidelity-report.mjs` | Prints a skip message; no backup directory exists in CI. |
| Generate docs catalog | `node scripts/sync-docs.mjs` | Generated pages are gitignored. |
| Check generated docs catalog | `node scripts/sync-docs.mjs --check` | The generator is deterministic. |
| Run docs catalog tests | `node --test scripts/sync-docs.test.mjs` | Generator contract, sidebar coverage, and the memory configuration defaults. |
| Run docs impact tests | `node --test scripts/docs-impact.test.mjs` | The docs impact check, its exemptions, range handling, reference checks, and Stop hook, on temporary repositories. |
| Install docs site dependencies | `npm ci` in `website/` | Exact versions from the lockfile. |
| Build docs site | `npm run build` in `website/` | Fails on any broken link, anchor, or image, and on MDX errors. |
| Check whitespace | `git diff --check` | No trailing whitespace or conflict markers in the checked-out tree. |

Publishing the site is a separate workflow, `.github/workflows/deploy-docs.yml` (**Deploy Docs Site**). It builds the site the same way and deploys it to GitHub Pages, but only when the repository variable `DOCS_DEPLOY_ENABLED` is `true`; otherwise its jobs are skipped. It does not rerun the validation steps above. See [Docs site: Deployment](./docs-site.md#deployment).

## Git hooks

Enable them once per clone:

```bash
./.githooks/install.sh
```

- **pre-commit** runs `sync-rules --check`, `sync-skills --check`, the workspace tests, `sync-docs --check`, `docs-impact --references`, and `git diff --check`, and stops the commit on the first failure. It skips the memory tests and the docs build to stay fast. Because it checks generated files, run `node scripts/sync-skills.mjs` and `node scripts/sync-docs.mjs` once after cloning (the installer covers the first), and in every new worktree, which starts with no generated files (see [Release procedure](./release-procedure.md#steps)).
- **commit-msg** runs `node scripts/docs-impact.mjs --staged --message-file <file>`: a commit that changes a mapped area must also change one of its docs pages and the changelog, or carry a `Docs-Impact: none — <reason>` trailer. It needs the message, which is why it is not part of pre-commit. See [Writing docs](./writing-docs.md#docs-travel-with-the-change).

`git commit --no-verify` skips both hooks; CI runs the same checks.

Claude Code, Codex, and Antigravity sessions in this repository also get a Stop hook that reminds the agent, once per session, to update the docs before it finishes. See [Agent hooks](./writing-docs.md#agent-hooks).

## Full local stack

Run this before opening a pull request. It matches CI:

```bash
node scripts/docs-impact.mjs --range origin/main...HEAD && node scripts/docs-impact.mjs --references
node scripts/sync-rules.mjs --check
node scripts/sync-skills.mjs && node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
node --test scripts/installer-setup.test.mjs
node --test scripts/aw-skills.test.mjs scripts/global-instructions.test.mjs
node --test scripts/skill-nudge.test.mjs scripts/skill-nudge-install.test.mjs
node --test scripts/token-bench.test.mjs scripts/token-ab.test.mjs scripts/mnema-bridge.test.mjs
node --test scripts/project-memory-contract.test.mjs scripts/mnema-shim.test.mjs
npm --prefix packages/mnema test
node scripts/validate-skill-quality.mjs && node scripts/run-skill-evals.mjs && node scripts/installability-smoke-test.mjs
node scripts/sync-docs.mjs && node scripts/sync-docs.mjs --check && node --test scripts/sync-docs.test.mjs
node --test scripts/docs-impact.test.mjs
npm --prefix website ci && npm --prefix website run build
git diff --check
```

Apart from the docs build (up to about 30 seconds without a cache), the `packages/mnema` memory tests are the slowest step (about 60 seconds for the full suite). Run them whenever you touch `scripts/aw-memory.mjs` or `packages/mnema/`.

## Pull requests

`.github/pull_request_template.md` asks for a summary, a tick that the docs and changelog are updated (or the change has no reader-visible effect), ticks for the workspace tests, `sync-docs --check`, `docs-impact --references`, the docs build, and `git diff --check`, and notes on project-specific assumptions or follow-ups. Issue templates in `.github/ISSUE_TEMPLATE/` cover bug reports and feature requests.

## When a check fails

| Failure | Usual cause | Fix |
| --- | --- | --- |
| `... is out of sync` from a `--check` | A source changed without regenerating | Run the generator without `--check` and commit the source (and `.aw_rules/AGENTS.md` for rules). |
| Neutrality scan lists a file and pattern | A company, product, or private name, or something that looks like a secret | Replace it with a neutral example; for a false positive, adjust `.aw_registry/quality/neutrality-patterns.json` deliberately. |
| Link test lists `file -> target` | A relative link that does not resolve, or a site-absolute `/route` link | Link to the file with a relative path; see [Docs site](./docs-site.md#links). |
| Docs build: broken link or anchor | A renamed page or heading | Update the link; do not loosen the `throw` settings. |
| Skill quality or eval failure | See the table in [Add a skill](./add-a-skill.md#what-the-checks-catch) | |
| Orphan docs test | A new page is in no sidebar | Add it to `website/sidebars.js`. |
| `docs-impact: this change needs its human docs updated` | A mapped file changed without one of its pages or the changelog | Update one of the listed pages and add a changelog entry; or, when nothing a reader would notice changed, add `Docs-Impact: none — <reason>` to the commit message. |
| `docs-impact: the docs name things that do not exist` | A page names a removed script, option, command, or path, or a new script is missing from the Scripts page | Fix the page at the reported line; for a map problem, update `.aw_registry/quality/docs-impact-map.json`. |
