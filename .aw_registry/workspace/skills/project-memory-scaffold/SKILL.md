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
   a project or asks for a new scaffold; `create-new` skips `docs/` (`docs/state.md`,
   `docs/hazards.md`) by default unless `--with-docs` is passed. Run `workspace:project-docs-scaffold`
   first only when the user explicitly asks for human docs, and pass `--with-docs` when creating
   placeholder docs alongside memory.
3. Preserve local ownership.
   The command writes only missing files and never edits an existing doc, instruction file, or
   policy. The one merge is hooks: it adds aw-memory entries to `.claude/settings.json` (plus
   `.codex/hooks.json`, `.cursor/hooks.json`, `.github/hooks/aw-hooks.json`, `.agents/hooks.json`,
   or `.opencode/plugins/mnema/` when requested) and chains existing git hooks, keeping user hooks.
   Agent instructions for an existing file go to `.aw/memory/proposals/agent-instructions.patch.md`:
   the protocol section, plus a diff replacing passages that tell agents to read internal docs for
   context ("read docs/handoff.md first"), route findings to internal docs, or dual-write between
   memory and internal docs; style, output, validation, and safety lines stay. Show that proposal
   instead of applying it silently.
   A new policy writes `defaultPolicy()`: `context.docs_access: "block"` (symmetric read and write
   block on internal `human_docs` — `docs/**` — unless the user explicitly asks in the current
   turn) and `context.product_docs: []` (`detectBuiltDocSurfaces` evaluates built documentation
   frameworks — Docusaurus, Astro Starlight, Fumadocs/Nextra, VitePress, MkDocs, Sphinx/Breathe,
   mdBook, Antora, DocFX, Sandcastle, Mintlify/Fern, TypeDoc, Doxygen, OpenAPI/Swagger/Redoc/Scalar,
   Storybook, Widgetbook — dynamically at runtime in hooks). On `SessionStart` across all 6 apps,
   first `mnema_boot`/`mnema_status`, and `upkeep --all`, `ensureSsotMigration`
   (`cache/ssot-migration.json`) self-heals stores automatically, writing `doc_sync_mode:
   "explicit-only"` and adding detected `context.product_docs` globs when present.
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
   or `--import none`, `--with-docs` if the user wants `docs/` placeholders in `create-new`,
   `--human-only "<pattern>"` for each operator-only command, and `--guard-mode block-capable` only
   when the user asks for command/domain guard blocks.
5. Register initial accepted memory sparingly.
   The scaffold accepts nothing automatically: passive imports (`import docs`, `import scripts`,
   `import git`) and open setup questions enter `inbox.jsonl` (`status: "candidate"`) for the
   `workspace:project-memory-maintenance` workflow. Explicit user decisions recorded with
   `aw-memory record decision ... --evidence ...` (or `close-session`, `attempt`, `stage`,
   `handoff`) with verified evidence accept directly (`accepted_by: "agent-direct"`), while
   unverified drafts pass `--candidate`. Docs import as typed facts citing their lines (rules only
   in the scaffold); run `aw-memory import docs` afterwards to add AI extraction, which drops any
   fact whose quote is not at its cited lines and continues across runs.
6. Generate projections.
   The command writes `.aw/memory/projections/` (each file capped at `<= 64 KiB`). After review or
   when the user asks to update internal docs containing `aw-memory` or `mnema` markers, run
   `aw-memory project docs` and `aw-memory project docs --sync-blocks <docs>`.
7. Wire the agent protocol.
   In `create-new`, missing `AGENTS.md` and `CLAUDE.md` are created with the protocol. Otherwise
   show the proposal and, once the user agrees, run `aw-memory instructions apply --yes` (it refuses
   a file that changed since the proposal and backs each file up; `aw-memory instructions propose`
   rewrites a stale proposal, `status` shows what is left). The protocol: memory as SSOT for
   project context, internal docs for humans (read/write only when asked), built `product_docs`
   updated normally, boot, guard, tool lookup, and session close. Hooks automate boot, guard, the
   symmetric docs-access check, and capture:
   `--hooks claude,git` is the default, `codex`, `cursor`, `copilot`, `antigravity`, `opencode`, and
   `pre-commit` are opt-in, and `--hooks none` skips them (user-level hooks installed by the
   workspace installer across all 6 apps already cover memory projects automatically). For an
   existing project, use `aw-memory hooks install|status`.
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
- Do not force one doc layout. Compose with existing docs; `create-new` skips `docs/` by default
  unless `--with-docs` is passed, and placeholders appear only where no equivalent file exists.
- Do not enable guard command/domain blocks unless the user asks; `mode: "warn-only"` is the
  default. `context.docs_access: "block"` IS the default (symmetric read and write block on
  internal `human_docs` unless the user asks in the session, while `product_docs` are exempt).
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
