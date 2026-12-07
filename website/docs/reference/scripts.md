---
title: Scripts
description: Every script in scripts/ and .githooks/, with what it does, when to run it, and what it reads and writes.
keywords: [scripts, sync-skills, sync-rules, sync-instructions, sync-docs, docs-impact, validate-skill-quality, run-skill-evals, installability smoke test, installer, pre-commit, aw-memory]
---

# Scripts

Every script runs with plain Node.js (20 or newer) from the repository root, or with Bash or PowerShell for the installers. None of them has npm dependencies; only the docs site in `website/` does. Scripts that have a `--check` mode write nothing in that mode and exit 1 when the generated files differ from what they would write.

## Install and uninstall

### `install-aw-unix.sh` and `install-aw-windows.ps1`

```bash
bash scripts/install-aw-unix.sh
```

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-aw-windows.ps1
```

- **Does**: requires `node`, runs `sync-rules`, `sync-instructions`, and `sync-skills`, links the shared assets, Claude subagents, and Antigravity instructions/rules/subagents, and copies Codex role files into the Codex home `agents/` directory. It prints the installed paths and instructions for registering the optional memory MCP server.
- **When**: first setup, and after pulling changes to skills or instructions. See [Install](../getting-started/install.mdx).
- **Reads**: the canonical sources, `AW_HOME` (default `$HOME`, or `%USERPROFILE%` on Windows), `CODEX_HOME` (default `.codex/` under `AW_HOME`), and `GEMINI_CONFIG_DIR` (default `.gemini/config` under `AW_HOME`).
- **Also**: runs `aw-skills.mjs apply --user` to merge the skill listing overrides into `~/.claude/settings.json` (backed up first) and `--target antigravity` to register `.agents/skills` in `~/.gemini/config/skills.json`, runs `aw-memory.mjs hooks install --user` across `claude`, `codex`, and `antigravity`, runs `aw-skills.mjs hooks install --user` across `claude` and `antigravity` to add the routing nudge hook, runs `aw-model-split.mjs install --user` to add the Sonnet-main and Opus-advisor hooks (and `"model": "sonnet"` when no model is set), and writes `aw-memory` and `aw-skills` wrappers to `~/.agents/bin` (it prints a PATH line if needed and never edits shell profiles). The uninstallers undo these.
- **Writes**: the generated instruction files and mirror, links to shared assets and Claude/Antigravity customizations, and regular Codex role files. A re-run leaves links to the clone unchanged at paths that still use links and updates copies with the generated role header. The installer moves custom files it needs to replace to `<path>.aw-backup-<UTC timestamp>` and reports the backup.
- **Codex and Antigravity hooks**: the installers add user-level AW memory hooks to `$CODEX_HOME/hooks.json` and `$GEMINI_CONFIG_DIR/hooks.json` (plus `"aw-skill-nudge"` in Antigravity). The uninstallers remove those AW entries.

### `uninstall-aw-unix.sh` and `uninstall-aw-windows.ps1`

```bash
bash scripts/uninstall-aw-unix.sh
```

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\uninstall-aw-windows.ps1
```

- **Does**: removes workspace symlinks, Codex role copies carrying the generated header, and files generated inside the clone. It lists the retained installer backups (`<path>.aw-backup-*`) with the command to restore each.
- **When**: to remove the workspace from a machine. See [Uninstall](../getting-started/uninstall.mdx).
- **Reads**: `AW_HOME`, `CODEX_HOME`, and `GEMINI_CONFIG_DIR`.
- **Writes**: deletes only. It leaves `.aw_rules/AGENTS.md` (committed) and the now-empty `~/.agents`, `~/.claude`, `~/.codex`, `~/.cursor`, and `~/.gemini/config` folders.

## Generators

Each generator is deterministic: running it twice produces the same bytes. See [Generated outputs](./generated-outputs.md) for every output in one table.

### `sync-rules.mjs`

`node scripts/sync-rules.mjs [--check]`

- **Does**: validates the rule manifest (unique ids, known severities and domains, non-empty statements, registered references) and compiles the rules digest.
- **When**: after editing `.aw_rules/rule-manifest.json`.
- **Reads**: `.aw_rules/rule-manifest.json`, `.aw_registry/registry.json`.
- **Writes**: `.aw_rules/AGENTS.md` (committed).

### `sync-instructions.mjs`

`node scripts/sync-instructions.mjs [--check]`

- **Does**: joins the canonical instructions and the compiled rules digest into every repo instruction file, builds the small user-level files (`.agents/global/CLAUDE.md` and `.agents/global/GEMINI.md`, each capped at 4,300 bytes, and `.agents/global/AGENTS.md`, capped at 7,000), writes path-scoped `.agents/rules/aw-<domain>.md` (Claude Code) and brace-expanded `.agents/antigravity-rules/aw-<domain>.md` (`trigger: glob`, Antigravity) per domain with `domainPaths`, mirrors the canonical subagents into `.agents/claude-agents/`, writes Antigravity-native subagents into `.agents/agents/` and Codex role files into `.agents/codex-agents/`, and removes stale rule, agent, and role files. Fails when an agent names a Claude model with no Codex or Antigravity equivalent, when the digest is over 8 KiB, or when a cap is exceeded. `--check` fails when any output is stale.
- **When**: after editing the instruction source or the rule manifest (run `sync-rules` first).
- **Reads**: `.aw_registry/workspace/instructions/agent-workspace.md` and `global.md`, the rule manifest, the registry.
- **Writes**: `AGENTS.md`, `CLAUDE.md`, `AGENT.md`, `.cursor/rules/agentic-workspace.mdc`, `.agents/global/`, `.agents/rules/`, `.agents/antigravity-rules/`, `.agents/agents/`, `.agents/claude-agents/`, `.agents/codex-agents/` (all gitignored).

### `sync-skills.mjs`

`node scripts/sync-skills.mjs [--check]`

- **Does**: rebuilds the mirror from the registry: one `aw-<category>-<slug>/SKILL.md` per skill (plus any files beside the canonical `SKILL.md`, copied verbatim) with its links rewritten to mirror paths, a verbatim copy of each reference, and a README catalog grouped by category and phase. Without `--check` it deletes and rewrites both directories, then verifies them.
- **When**: after adding, renaming, or editing a skill or reference.
- **Reads**: `.aw_registry/registry.json` and every registered file.
- **Writes**: `.agents/skills/`, `.agents/references/`, and `.agents/skill-overrides.json` (the generated Claude Code `skillOverrides`, checked by `--check`).

### `aw-skills.mjs`

`node scripts/aw-skills.mjs report | apply --user [--target claude|antigravity] | hooks install|uninstall|status --user [--target claude|antigravity] | find "<query>" | use <stack...>`

- **Does**: `report` estimates the Claude Code skill-listing size, `apply --user [--target claude|antigravity] [--remove]` merges or removes the generated `aw-*` `skillOverrides` in `~/.claude/settings.json` (default `claude`) or registers/removes `.agents/skills` in `~/.gemini/config/skills.json` (`antigravity`), `hooks install|uninstall|status --user [--target claude|antigravity]` manages the routing nudge hook in `~/.claude/settings.json` or `~/.gemini/config/hooks.json`, `find` searches skills and references by keyword (top 3 by default), `use` enables stacks for one project. Details in [Skill tiers](../concepts/skills-and-naming.md#skill-tiers).
- **When**: run by the installers and uninstallers; run `report` to see the saving and `use` when a project needs a stack in full.
- **Reads**: `.agents/skill-overrides.json`, the registry, and the Claude or Antigravity config files.
- **Writes**: only the settings or manifest file you point it at (default `~/.claude/settings.json`, or `~/.gemini/config/{skills,hooks}.json` for `--target antigravity`) or the project's `.claude/settings.local.json`.

### `skill-nudge-hook.mjs`

Run by Claude Code (`PostToolBatch`) and Antigravity (`PostToolUse` + `PostInvocation` via `--antigravity`), not by hand: the hook that `aw-skills hooks install --user` adds.

- **Does**: counts, per prompt in the main session, the files read and searches run before the first edit, the files edited, and the lines changed; the first time a task crosses 12 reads and searches before its first edit, 6 edited files, or about 200 changed lines, it adds one line telling the agent to load `aw-workspace-subagent-orchestration` (at most once per prompt, never after the skill is loaded or a subagent is invoked). Prints nothing (`{}` in Antigravity) otherwise. See [Routing nudge for big tasks](../concepts/skills-and-naming.md#routing-nudge-for-big-tasks).
- **Reads**: the hook input on stdin. `AW_SKILLS_NUDGE=off` silences it.
- **Writes**: per-session counts in `~/.cache/aw-skills/nudge/` (`AW_SKILLS_STATE_DIR` overrides), pruned after 7 days, and errors to `hook.log` there. Never exits non-zero.

### `aw-model-split.mjs`

`node scripts/aw-model-split.mjs install|uninstall|status --user [--settings <path>] [--dry-run] [--json]`

- **Does**: `install` adds the `SessionStart` and `UserPromptSubmit` hooks that run `model-split-hook.mjs`, and sets `"model": "sonnet"` when the settings name no model, unless you removed that setting after an earlier install; `uninstall` removes the hooks, and the model only if it is still the `sonnet` the installer set; `status` reports both. See [Sonnet runs the session, Opus advises](../guides/claude-code.md#sonnet-runs-the-session-opus-advises).
- **When**: run by the installers and uninstallers.
- **Reads**: the settings file (default `~/.claude/settings.json`); refuses one that is not valid JSON.
- **Writes**: that file, backed up first and only when it changes, and `aw-model-split.json` next to it, recording that the installer set the model.

### `model-split-hook.mjs`

Run by Claude Code, not by hand: the hook `aw-model-split install --user` adds.

- **Does**: works out the session's model (the transcript, then the launching `claude` command's `--model`, then `ANTHROPIC_MODEL`, then the settings files). Only in an interactive Sonnet session (the CLI, desktop app or an IDE extension; never `claude -p` or the Agent SDK), it adds the routing guide at session start, and on a review or decision message runs Opus (the same `claude` binary that started the session, else `claude` on PATH; `-p --model opus` with only Read, Grep and Glob, the brief on stdin, $2 cap, 280-second limit) and adds its decision packet to the turn. Cancelling the message stops the Opus run.
- **Reads**: the hook input on stdin and the session transcript. `AW_MODEL_SPLIT=off` silences it.
- **Writes**: one line per advisor run to `~/.cache/aw-model-split/runs.jsonl` and errors to `hook.log` there (`AW_MODEL_SPLIT_STATE_DIR` overrides). Never exits non-zero; when the advisor fails, the message goes through without it.

### `sync-docs.mjs`

`node scripts/sync-docs.mjs [--check]`

- **Does**: generates the docs catalog (one page per skill and reference, category and phase pages), the rules page, the memory CLI page, the memory MCP tools page, and the edit-link map. Writes only changed files and removes stale ones. Fails on a missing registry path, a skill without frontmatter, an unresolved link, a category without a blurb, or an unknown phase.
- **When**: after changing a skill, reference, rule, the memory CLI usage, or the MCP tool definitions. `npm --prefix website run start` and `run build` run it first.
- **Reads**: the registry and its files, the rule manifest, the output of `node scripts/aw-memory.mjs`, and `scripts/lib/memory/mcp-tools.mjs`.
- **Writes**: `website/docs/catalog/`, `website/docs/reference/generated/`, `website/generated/edit-sources.json`.

### `generate-coverage-matrix.mjs`

`node scripts/generate-coverage-matrix.mjs`

- **Does**: counts skills, references, eval fixtures, and quality passes per registry domain.
- **When**: optional, before previewing the reports; CI runs it.
- **Reads**: the registry, the quality rubric and exceptions, `.aw_registry/evals/fixtures/`.
- **Writes**: `website/docs/reference/reports/coverage-matrix.md`.

### `generate-fidelity-report.mjs`

`node scripts/generate-fidelity-report.mjs --backup <dir>`

- **Does**: compares each entry in `.aw_registry/fidelity-map.json` with a backup copy (word counts, exact or changed). Without `--backup` it prints a skip message and exits 0.
- **When**: only when you have a backup workspace to compare against.
- **Reads**: `.aw_registry/fidelity-map.json`, the backup directory.
- **Writes**: `website/docs/reference/reports/fidelity-report.md`.

## Validators and tests

### `generic-workspace.test.mjs`

`node --test scripts/generic-workspace.test.mjs`

- **Checks** (20 tests): the project-neutrality and secret scan over every text file (patterns in `.aw_registry/quality/neutrality-patterns.json`); documentation entry points; the registry schema and contract (every registered file exists, every canonical file is registered, unique names, paths, and mirror slugs, domain to category mapping, no slug stutter, lifecycle metadata, phases); frontmatter names matching the registry; the mirror matching the registry; relative Markdown links in registry files, hand-written docs, and the README (links into generated pages are checked against the generator output); the rules digest in every instruction file; the restoration backlog; and skill quality.
- **When**: before every commit; the pre-commit hook runs it.

### `memory-background-hard-stop.test.mjs`

`node --test scripts/memory-background-hard-stop.test.mjs`

- **Does**: checks the hard stop for detached `--background` runs: the default and `AW_MEMORY_BACKGROUND_MAX_S`, the unref'd timer, the group kill and its fallback, and end to end that a freshness run stuck on a `git` that ignores SIGTERM is killed with that `git` and logs the stop to `hook.log`. Every process it starts carries its own temp dir, and only those are killed.
- **When**: after changing `background-hard-stop.mjs` or the `--background` commands in `aw-memory.mjs`.

### `memory-baseline-cut.test.mjs`

`node --test scripts/memory-baseline-cut.test.mjs`

- **Does**: checks `aw-memory review triage --before`: candidates before the cut are rejected, kept types survive unless they have an accepted near-duplicate, `--keep-types` changes the list, and accepted records are untouched. Also `aw-memory review auto --since`: only recent candidates are reviewed.
- **When**: after changing `runTriage` or the `since` option of `runAutoReview` in `auto-review.mjs`.

### `memory-cli-friction.test.mjs`

`node --test scripts/memory-cli-friction.test.mjs`

- **Does**: checks the CLI's error handling: `<command> --help` prints only that command's usage, a usage error prints one line plus that command's usage (never the full help), tags are normalised to lowercase with a warning, and over-length attempt fields are shortened at a word boundary with a warning.
- **When**: after changing argument parsing or usage text in `aw-memory.mjs`.

### `memory-context-cards.test.mjs`

`node --test scripts/memory-context-cards.test.mjs`

- **Does**: checks the session and subagent cards: attempts budgets (1,500 and 600 characters), cuts at word boundaries, the stale-handoff marker, local dates, the write-syntax line, and that redaction keeps file names while still masking real secrets.
- **When**: after changing `boot-card.mjs`, `attempts.mjs`, `stage-handoff.mjs`, or `redaction.mjs`.

### `memory-guard-precision.test.mjs`

`node --test scripts/memory-guard-precision.test.mjs`

- **Does**: checks that the guard reads commands precisely (heredoc bodies as data, data arguments of `grep` and similar, write-then-run detection, stricter path tokens, doc-imported facts matching only an exact path) and that the guard index in `scripts/lib/memory/guard-index.mjs` gives the same answers as a full load.
- **When**: after changing `guard.mjs`, `guard-index.mjs`, or the guard path in `operations.mjs`.

### `memory-hooks-lean.test.mjs`

`node --test scripts/memory-hooks-lean.test.mjs`

- **Does**: checks the leaner hooks: oversized input, the guard-unavailable notice, per-subagent warnings, incremental Stop reading, resume and compact cards, and the worktree "capture is off" line.
- **When**: after changing `hooks.mjs` or `hook-state.mjs`.

### `memory-retention.test.mjs`

`node --test scripts/memory-retention.test.mjs`

- **Does**: checks append-only supersession, the cold archive, freshness compaction, cache pruning in `scripts/lib/memory/retention.mjs`, the once-a-day `retention` upkeep step, and that archived records are still found by `show`.
- **When**: after changing `retention.mjs`, `latest-wins.mjs`, `freshness*.mjs`, `store.mjs`, or `upkeep.mjs`.

### `memory-ledger-merge.test.mjs`

`node --test scripts/memory-ledger-merge.test.mjs`

- **Does**: checks the three-way ledger merge in `scripts/lib/memory/ledger-merge.mjs` and the `aw-memory merge-driver` command, including a real two-clone git merge, the later-timestamp rule, and unparseable input falling back to a git conflict.
- **When**: after changing `ledger-merge.mjs`, the merge driver wiring in `hook-install.mjs`, or ledger formats.

### `memory-team-files-safety.test.mjs`

`node --test scripts/memory-team-files-safety.test.mjs`

- **Does**: checks that team-file setup never writes outside the project: a Codex user Stop hook writes no pin, team files or merge driver, a Claude session start skips a symlinked or hard-linked `.gitattributes` and logs why, and a normal project still gets its team files.
- **When**: after changing the team files, the pin or the merge driver setup in `hook-install.mjs`, or `initMemoryProject` in `store.mjs`.

### `memory-spool-archive.test.mjs`

`node --test scripts/memory-spool-archive.test.mjs`

- **Does**: checks that draining the write spool skips ids already moved to `events.archive.jsonl`.
- **When**: after changing `write-layer.mjs` or retention.

### `memory-precompact.test.mjs`

`node --test scripts/memory-precompact.test.mjs`

- **Does**: checks the `pre-compact` hook (exit 0 and the summariser instructions on stdout for manual and auto, transcript capture, no transcript, invalid input, no memory) and the session card's record-each-test and after-compaction lines in temporary directories. It verifies a single, idempotent `PreCompact` entry in Claude project and user installs and confirms that the Codex project target omits the entry.
- **When**: after changing `preCompactHook` or `compactInstructions` in `hooks.mjs`, the hook entries in `hook-install.mjs`, or the attempts hint in `attempts.mjs`.

### `codex-user-hooks.test.mjs`

`node --test scripts/codex-user-hooks.test.mjs`

- **Does**: exercises gated Codex user hooks using recorded hook payloads and scratch projects. Covers settings ownership, repeat installation, advisory guard output, worktree handling, pre-compaction capture, and session card replay.
- **When**: after changing Codex user hook installation or dispatch.

### `memory-user-hooks.test.mjs`

`node --test scripts/memory-user-hooks.test.mjs`

- **Does**: checks the user-level hook install and uninstall (merge, backup, idempotence, invalid JSON, other hooks kept), the shell gate, the project-level skip, and that `init` writes the shim and `.gitignore` files, all in temporary directories.
- **When**: after changing `hook-install.mjs` or `initMemoryProject`.

### `aw-skills.test.mjs`

`node --test scripts/aw-skills.test.mjs`

- **Does**: checks `find` ranking and a routing eval (top-3 recall over `scripts/fixtures/skill-routing.json`), sibling-file mirroring, tier resolution, the generated `skill-overrides.json`, and `aw-skills` `report`, `apply`, and `use` against temporary settings files, never your real `~/.claude`.
- **When**: after changing tiers, the registry `tier`/`stacks` fields, or `aw-skills.mjs`.

### `context-trim.test.mjs`

`node --test scripts/context-trim.test.mjs`

- **Checks**: the bundled-skill `skillOverrides`: the seven name-only skills are added only where the user has no entry, what AW added is recorded, and `apply --remove` deletes only entries still holding AW's value.
- **When**: after changing `skill-overrides.mjs` or `apply` in `aw-skills.mjs`.

### `skill-nudge.test.mjs` and `skill-nudge-install.test.mjs`

`node --test scripts/skill-nudge.test.mjs scripts/skill-nudge-install.test.mjs`

- **Does**: checks the nudge thresholds, once-per-prompt firing, the skill-loaded and subagent exclusions, the off switch, the hook's output shape and silent failure; and that installing and removing the hook keeps every other hook, including the aw-memory ones, against temporary settings files.
- **When**: after changing `skill-nudge-hook.mjs`, `scripts/lib/skill-nudge*.mjs`, or the `hooks` command in `aw-skills.mjs`. CI runs both.

### `model-split.test.mjs`

`node --test scripts/model-split.test.mjs`

- **Does**: checks that the hook adds the guide and runs the advisor only in an interactive Sonnet session and only on decision messages; that it skips Opus, `claude -p`, the off switch and the advisor's own run; that it fails open when the advisor fails or hangs, leaving no process behind; and that install and uninstall keep every other hook and a model you set, against temporary settings files and a stub `claude`.
- **When**: after changing `model-split-hook.mjs`, `scripts/lib/model-split.mjs`, or `aw-model-split.mjs`. CI runs it.

### `global-instructions.test.mjs`

`node --test scripts/global-instructions.test.mjs`

- **Checks**: the global `CLAUDE.md` stays within 4,000 bytes and holds only cross-project guidance, the global `AGENTS.md` has every rule domain, each rules file has `paths` frontmatter and only its domain's rules, repo files keep Validation and the full digest, stale rule files are removed, and the Windows scripts link the new paths.

### `installer-setup.test.mjs`

`node --test scripts/installer-setup.test.mjs`

- **Checks**: the installers exist and print the MCP server path and the MCP docs page without registering anything, the instruction source exists, and the README documents clone-and-run usage for both platforms.
- **When**: after changing an installer, the README install section, or the MCP docs page.

### `installer-team.test.mjs`

`node --test scripts/installer-team.test.mjs`

- **Checks**: the team-sharing setup: the hook command resolution chain and the "not installed" notice, the committed `.aw/memory/.gitignore` and `.gitattributes` lines, and that the installers add `autoCompactWindow` per model only when absent.
- **When**: after changing the installers or `hook-install.mjs`.

### `validate-skill-quality.mjs`

`node scripts/validate-skill-quality.mjs`

- **Checks**: every registered skill against `.aw_registry/quality/skill-rubric.json`: frontmatter with a `description` that starts with an allowed prefix and fits 200 characters, the required `##` sections, resolvable relative links, and no banned terms or phrases. Across the corpus: no line of 60 characters or more repeated in five or more skills, no two skills sharing over 40% of those lines, and no identical descriptions. Exceptions come from `.aw_registry/quality/skill-exceptions.json`.
- **When**: after writing or editing a skill.

### `run-skill-evals.mjs`

`node scripts/run-skill-evals.mjs`

- **Checks**: for each fixture in `.aw_registry/evals/fixtures/*.json`, the named skill must exist and contain every `requiredConcepts` string and none of the `forbiddenConcepts` strings from the file of the same name in `.aw_registry/evals/expected/` (case-insensitive substring match). A fixture without an expected file, or an expected file without a fixture, is reported by path with the file to add; the other fixtures are still checked.
- **When**: after editing a skill that has a fixture, or adding a fixture.

### `installability-smoke-test.mjs`

`node scripts/installability-smoke-test.mjs`

- **Checks**: copies `.agents/` into a temporary target repository and looks for leaked absolute paths (the current user's home directory and this clone's absolute path), banned terms, broken relative links, and duplicate skill folders. Folders another tool keeps in the mirror, such as `.agents/skills/synced/`, are left out of the copy and not checked. Run `sync-skills` first.
- **When**: before release, and in CI.

### `sync-docs.test.mjs`

`node --test scripts/sync-docs.test.mjs`

- **Checks**: the docs generator (one page per registry entry, JSON front matter, every generated link resolves, deterministic output, blurbs and phase pages, rule anchors, edit sources, and the `--check` failure modes on a scratch copy of the repository); that every docs page is in a sidebar; and that the defaults on the [Memory configuration](./memory-config.md) page match the code.
- **When**: after changing the generator, the sidebars, or the memory configuration page.

### `docs-impact.mjs`

`node scripts/docs-impact.mjs [--staged [--message-file <file>] | --range <from>..<to> | --range <base>...<head> | --references | --hook stop [--antigravity]] [--root <dir>] [--map <file>]`

- **Checks**: without options, that your uncommitted changes (including new files) update the docs: every changed file in an area of `.aw_registry/quality/docs-impact-map.json` needs one of that area's pages and the changelog changed too, unless it is a test, a fixture, a whitespace-only edit, or covered by a `Docs-Impact: none — <reason>` commit trailer. `--staged` checks the staged change (the `commit-msg` hook passes the message with `--message-file`); `--range` checks commits, as CI does. `--references` instead checks that hand-written docs name no missing script, option, `aw-memory` command, or repository path, that every script in `scripts/` is on this page, and that every glob in the map matches a file. `--hook stop` is the Claude Code, Codex, and Antigravity (`--antigravity`) Stop hook: it reads the hook JSON on stdin, asks the agent once per session to update the listed docs, and exits 0 on any error.
- **Exit codes**: 0 ok, 1 docs missing or stale references, 2 a usage, map, or Git error.
- **When**: before committing; the Git hooks and CI run it. See [Writing docs](../contributing/writing-docs.md).
- **Reads**: the map, Git (the diff, commit messages, `.gitignore`), the hand-written docs, and the `aw-memory` usage. **Writes**: nothing, except the Stop hook's per-session record in the Git directory (`docs-impact-stop.json`).

### `docs-impact.test.mjs`

`node --test scripts/docs-impact.test.mjs`

- **Checks**: the docs impact check on temporary Git repositories: missing docs named with their pages, docs plus changelog passing, the trailer, the exemptions, pull request and push ranges including the zero SHA and a force-push, the reference checks, map validation, and the Stop hook asking once per session and failing open.
- **When**: after changing `docs-impact.mjs`, its library, or the map.

### Project memory tests

`node --test scripts/project-memory-contract.test.mjs scripts/memory-*.test.mjs`

- **Checks**: the record contract and fixtures, ledger, projections, index, retrieval, guard, importers, MCP server, session close, docs drift, reports, archive and compaction, scaffold, hooks, auto-review, freshness, semantic judgement, upkeep, concurrency and self-repair, AI providers, federation, doc fact extraction, the memory-first protocol, the pilot fixes, and the adoption acceptance tests on `scripts/fixtures/memory-onboarding/` (the handoff, report-table, trusted-section, and present-tense ranking tests now pass; the rest are marked `todo` until the slice that enables them lands), the doc classes `archive` and `transient`, trusted live-state sections (stamp state, live-value extraction, auto-review without AI, re-stamp retirement), the review queue order (live-state first, newest source doc first, the deterministic path and its `free_limit`), and batched review (one call per doc section, partial and malformed answers, quota, tiers, budget), and search that applies query intent, eras, trust, and supersede chains to a pool before the limit, embeds archive chunks, steps imported inventory back for questions, drops question words from queries, and reranks the top candidates with a mocked model or a command stub (the prompt as data, partial and garbage answers, the failure circuit, auto-local discovery limited to loopback, key handling, and that hooks and the guard never call it). They are hermetic: temporary directories, `AW_MEMORY_DISCOVERY=off`, fake CLIs and schedulers, and a mocked network.
- **Files**, one per area: `memory-ledger`, `memory-projections`, `memory-index`, `memory-retrieval`, `memory-guard`, `memory-importers`, `memory-mcp`, `memory-session-close`, `memory-stage-handoff`, `memory-attempts`, `memory-attempts-hooks`, `memory-attempts-boot-redaction`, `memory-attempts-review-fixes`, `memory-root-resolution`, `memory-docs-drift`, `memory-report`, `memory-archive`, `memory-scaffold`, `memory-hooks`, `memory-auto-review`, `memory-freshness`, `memory-semantic`, `memory-upkeep`, `memory-concurrency`, `memory-ai-providers`, `memory-ai-health`, `memory-federation`, `memory-doc-extract`, `memory-first-protocol`, `memory-pilot-fixes`, `memory-phase24-fixes`, `memory-phase26-briefing`, `memory-phase28-retrieval`, `memory-phase30-reconcile`, `memory-phase31-live-state`, `memory-phase33-eras`, `memory-phase34-sections`, `memory-phase34-supersession`, `memory-phase35-classes`, `memory-phase35-archive`, `memory-phase35-hygiene`, `memory-phase35-trusted`, `memory-phase35-queue`, `memory-phase35-batch`, `memory-phase35-plan`, `memory-phase36-ranking`, `memory-phase36-retrieval2`, `memory-phase36-rerank`, `memory-phase36-disputes`, `memory-phase36-concurrency`, `memory-phase38-migrate`, `memory-phase41-change-rows`, `memory-phase41-plan-results`, `memory-phase41-diversity`, `memory-phase41-carry-forward`, `memory-phase42-review-speed`, `memory-phase42-embeddings-store`, `memory-phase42-embeddings-f16`, `memory-phase42-validated-snapshot`, `memory-phase42-search-speed`, `memory-phase42-lexical-store`, `memory-phase42-lexical-store-search`, `memory-phase42-embeddings-prefetch`, `memory-phase42-records-snapshot`, `memory-phase42-scoring-speed`, `memory-phase43-compact-output`, `memory-phase43-triage`, `memory-phase42-lexical-index`, `memory-phase41-bold-label`, `memory-antigravity-hooks`, `memory-onboarding`, and `project-memory-contract`.
- **When**: after changing `scripts/aw-memory.mjs` or anything under `scripts/lib/memory/`.

## Project memory

### `aw-memory.mjs`

`node scripts/aw-memory.mjs <command> [--root <dir>]`

The project memory CLI: init and scaffold, record and review, boot and search, the guard, hooks, freshness, upkeep, sharing, export and import. It works on the project in the current directory or `--root`. With no arguments it prints its usage and exits 0; that usage is the [Memory CLI](./generated/memory-cli.md) page. Start from [Project Memory](../project-memory/index.md).

### `aw-memory-mcp.mjs`

`node scripts/aw-memory-mcp.mjs [--root <dir>]`

A local stdio MCP server (newline-delimited JSON-RPC 2.0) that serves the [memory tools](./generated/memory-mcp-tools.md) for one project root, fixed at startup: `--root`, else `AW_MEMORY_ROOT`, else the working directory. Diagnostics go to stderr. Registration is in [MCP Server](../project-memory/project-memory-mcp.md).

### `memory-doc-extract-eval.mjs`

`node scripts/memory-doc-extract-eval.mjs [--ai auto|off] [--review] [--max-reviews <n>] [--json]`

Measures `aw-memory import docs` on the fixture in `scripts/fixtures/memory-doc-extract/`: facts per doc, quotes dropped by verification, AI calls, and time, scored against hand-labelled expected facts. It works on a temporary copy. `--ai auto` uses the same AI as auto-review and can spend model calls; `--ai off` measures the rules alone. With `--review` it also runs auto-review on the extracted candidates. The hermetic regression test for the same fixture is `memory-doc-extract.test.mjs`.

## Supporting files

| Path | What it is |
| --- | --- |
| `scripts/lib/` | Shared modules: `paths.mjs` (repository paths), `registry.mjs` (registry loading, `MIRROR_CATEGORIES`, mirror slugs), `mirror.mjs` (mirror contents, `SKILL_PHASES`, link rewriting), `rules.mjs` (manifest validation and the digest), `quality.mjs` (the skill rubric checks), `markdown.mjs` (frontmatter, headings, links), `neutrality.mjs` (neutrality patterns), `reporting.mjs` (report tables and paths), `docs-catalog.mjs` (the docs generator), `docs-impact.mjs` (the docs impact map, trailer, and reference checks), and `memory/` (the project memory system). |
| `scripts/codemods/remove-ponytail-lens-bullets.mjs` | A one-off codemod kept for history: it removed a restated bullet from every canonical skill when that guidance became a compiled rule. Running it again changes nothing. |
| `scripts/fixtures/empty-target-repo/` | Documents the shape of the empty target repository the installability smoke test copies into. |

## Git hooks

| File | What it does |
| --- | --- |
| `.githooks/install.sh` | Run from the repository root (`./.githooks/install.sh`), in a clone or a linked worktree. Sets `git config core.hooksPath .githooks` and makes the hooks executable. Git does not use these hooks until you run it. |
| `.githooks/pre-commit` | Runs `sync-rules --check`, `sync-skills --check`, the workspace tests, `sync-docs --check`, `docs-impact --references`, and `git diff --check`. Any failure stops the commit. It does not build the docs site or run the memory tests; CI does. Because the generated docs are gitignored, run `node scripts/sync-docs.mjs` once before the first commit. |
| `.githooks/commit-msg` | Runs `node scripts/docs-impact.mjs --staged --message-file <file>`, which stops a commit that changes a mapped area without its docs and a changelog entry, unless the message has a `Docs-Impact: none — <reason>` trailer. |
| `.githooks/README.md` | The same instructions in the repository. |

These are this repository's own hooks. Project memory installs separate hooks into the projects that use it; see [Hooks And The Guard](../project-memory/hooks-and-guard.md).
