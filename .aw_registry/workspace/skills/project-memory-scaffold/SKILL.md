---
name: workspace:project-memory-scaffold
description: Use when adding AW project memory to an existing repository, or creating a new project with docs and project memory scaffolded together from the start.
---

# Project Memory Scaffold

## Goal

Give a repository working project memory in one pass: a concrete file plan, an initialized
`.aw/memory/`, existing facts queued as review candidates, generated projections, and an agent
protocol, without overwriting local work or accepting anything automatically.

## Workflow

1. Inspect the target repository.
   Run `aw-memory scaffold <mode> --dry-run`. It lists agent instruction files, docs with their
   roles (state, handoff, traps, plan), marker blocks, scripts, tests, generated output, and
   existing memory, then prints the file plan. Nothing is written.
   For a repository with many docs, also run `aw-memory scaffold adopt-existing --plan`: it
   reports the docs and expected candidates per class, the AI calls, runs, provider, and an
   estimated time, with no write and no model call. Show the numbers to the user and set doc
   classes, trusted sections, and batch size before importing.
2. Choose the scaffold mode.
   `adopt-existing` for a repository with real history. `create-new` only when the user is starting
   a project or asks for a new scaffold; run the `workspace:project-docs-scaffold` workflow first
   when they want the full document set, so this step adds memory to it instead of placeholders.
3. Preserve local ownership.
   The command writes only missing files and never edits an existing doc, instruction file, or
   policy. The one merge is hooks: it adds aw-memory entries to `.claude/settings.json` (plus
   `.codex/hooks.json` or `.agents/hooks.json` when requested) and chains existing git hooks, keeping user hooks. Agent instructions for an existing file go to
   `.aw/memory/proposals/agent-instructions.patch.md`: the protocol section, plus a diff replacing
   only the passages that tell agents to read docs for context ("read docs/handoff.md first");
   style, output, validation, and safety lines stay. Show that proposal instead of applying it
   silently. A new policy sets `context.docs_access: warn` with `docs/**` and the root handoff,
   tracker, and traps files it found, so the hooks note doc reads the user did not ask for.
   A new policy turns on automatic review from the stop and post-commit hooks with AI provider
   `auto`, which uses the owner's own AI with no key by default: an OpenAI-compatible endpoint the
   owner configured, else a signed-in Claude Code CLI (`claude -p`, including the build bundled
   with the Claude desktop app), else a signed-in Codex CLI, else machine checks only. Redacted
   evidence excerpts go to whichever model that is. Run `aw-memory ai status` and tell the user
   what it resolved to; set `auto_review.ai.provider` to `none` when project content must stay
   on the machine. It also turns on the post-commit freshness check with automatic recheck
   (`freshness`), which re-fingerprints the evidence of records a commit touched, and semantic
   retrieval with embeddings provider `auto` (the owner's endpoint, else a local LM Studio with an
   embedding model, else Ollama, else Voyage AI when `VOYAGE_API_KEY` is set, else offline); set
   the provider to `local` when record text must stay on the machine. Keys never go in files:
   `aw-memory ai set-key <ENV_NAME>` stores one in the macOS Keychain from stdin.
4. Initialize the memory directory.
   Run the command without `--dry-run`, passing what the user decided: `--import docs,scripts,git`
   or `--import none`, `--human-only "<pattern>"` for each operator-only command, and
   `--guard-mode block-capable` only when the user asks for blocks.
5. Register initial accepted memory sparingly.
   The command accepts nothing. Record explicit user decisions with `aw-memory record decision ...`
   and `aw-memory review accept <id> --reviewer human`. Imported docs, old session notes, and inferred
   traps stay in the review queue for the `workspace:project-memory-maintenance` workflow. Docs
   import as typed facts citing their lines (rules only in the scaffold); run
   `aw-memory import docs` afterwards to add AI extraction, which drops any fact whose quote is not
   at its cited lines and continues across runs.
6. Generate projections.
   The command writes `.aw/memory/projections/`. After review, run `aw-memory project docs`, and
   `aw-memory project docs --sync-blocks <docs>` for docs that hold marker blocks.
7. Wire the agent protocol.
   In `create-new`, missing `AGENTS.md` and `CLAUDE.md` are created with the protocol. Otherwise
   show the proposal and, once the user agrees, run `aw-memory instructions apply --yes` (it refuses
   a file that changed since the proposal and backs each file up; `aw-memory instructions propose`
   rewrites a stale proposal, `status` shows what is left). The protocol: memory for project
   context, docs for humans, boot, guard, tool lookup, and session close. Hooks automate boot,
   guard, the docs-access check, and capture:
   `--hooks claude,git` is the default, `codex`, `antigravity`, and `pre-commit` are opt-in, and `--hooks none`
   skips them (user-level Claude Code, Codex, and Antigravity hooks installed by the workspace installer already cover memory projects automatically). For an existing project, use `aw-memory hooks install|status`.
   The command also installs the nightly upkeep job in the user's own scheduler (launchd on
   macOS, a systemd user timer or crontab line on Linux) and prints each file and how to remove
   it; relay that to the user. `--schedule none` skips it, and `aw-memory schedule
   install|uninstall|status` manages it later. Missed runs catch up at the next session start.
   The CI workflow (`aw-memory schedule install --ci github`) is opt-in because it needs
   repository settings.
8. Validate.
   Run the commands the report lists: `aw-memory validate`, `aw-memory project docs --check`,
   `aw-memory boot --task "<task>"`, `aw-memory guard --cmd "<command>"`, `aw-memory docs drift`,
   `aw-memory schedule status`, and `aw-memory upkeep --dry-run`,
   plus the project's own checks when the user asks.

## Output

Report, from the command's report:

- the mode, and each path created, generated, proposed, kept, or skipped
- each hook created, updated, chained, unchanged, or skipped, and the CLI path it calls
- the scheduled upkeep entry and job script, the nightly time, and the removal command
- candidates imported per source, with skipped and invalid counts
- open setup questions by record id, and who must answer each
- what needs human review: the queue, the instruction proposal, and a kept policy that differs from the request
- the validation commands run and their results

## Guardrails

- Do not accept imported or inferred facts because they came from existing docs.
- Do not overwrite hand-authored docs or instruction files; propose, or write generated output to `.aw/memory/projections/`.
- Do not force one doc layout. Compose with existing docs; placeholders appear only in `create-new`
  and only where no equivalent file exists.
- Do not enable guard blocks unless the user asks; `warn-only` is the default. The same goes for
  `context.docs_access: block`; `warn` is the default.
- Hooks are persistent project configuration. Tell the user they were installed, and pass
  `--hooks none` when they do not want them.
- The upkeep schedule is user-level configuration outside the repository. Tell the user what
  was installed and how to remove it, and pass `--schedule none` when they do not want it.
- Do not hide unresolved choices. Unanswered human-only commands, import scope, and doc
  boundaries stay as candidate open questions.
- Do not depend on optional retrieval, graph, or embedding adapters.
- Keep project facts in the project. Never write them into the AW registry.

## References

- [project-memory-scaffold-template](../../references/project-memory-scaffold-template.md)
- [project-memory-model](../../references/project-memory-model.md)
- [project-memory-policy](../../references/project-memory-policy.md)
