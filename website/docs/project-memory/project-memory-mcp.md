---
title: "Project Memory MCP Server"
weight: 56
draft: false
---

# Project Memory MCP Server

`scripts/aw-memory-mcp.mjs` is a local stdio MCP server that exposes a consuming project's memory (`.aw/memory/`) to Claude Code, Codex, Cursor, and other MCP-capable agents. It runs the same functions as the `aw-memory` CLI. The CLI does everything without it, so registering the server is optional.

The installers do not register the server. Registration writes per-harness configuration and depends on which project the server should serve, so it is an opt-in step. The installers print the server's absolute path so you can paste it into the snippets below.

Examples use `<aw>` for the absolute path of your clone of this workspace and `<project>` for the consuming project's root. The CLI is `node <aw>/scripts/aw-memory.mjs`; a shell alias such as `alias aw-memory="node <aw>/scripts/aw-memory.mjs"` gives the short form used in the skills.

## Before Registering

Initialize memory in the consuming project once:

```bash
cd <project>
node <aw>/scripts/aw-memory.mjs init
```

The server never creates `.aw/memory/`. Against an uninitialized root, every tool returns a `ledger.missing` error.

## Project Root

The server serves exactly one project root, fixed when it starts:

1. `--root <dir>` in the server arguments, else
2. the `AW_MEMORY_ROOT` environment variable, else
3. the directory the harness starts the server in.

No tool argument can change the root. Only the read-only `aw_memory_docs_drift` takes file paths, and it refuses any path whose real location is outside the root. If a boot call reports `ledger.missing` for a project that has memory, the harness started the server somewhere else: pass `--root` or set `AW_MEMORY_ROOT`.

## Claude Code

Project scope, shared with the repository through a checked-in `.mcp.json` at `<project>`:

```json
{
  "mcpServers": {
    "aw-memory": {
      "command": "node",
      "args": ["<aw>/scripts/aw-memory-mcp.mjs"]
    }
  }
}
```

Or register it from the command line, run inside `<project>`:

```bash
claude mcp add --scope project aw-memory -- node <aw>/scripts/aw-memory-mcp.mjs
```

Use `--scope local` to keep the registration private to your machine. Claude Code asks for approval before it starts a project-scoped server for the first time. `claude mcp list` shows whether the server connected.

Because `<aw>` is a machine-specific path, teams that check in `.mcp.json` usually point every clone at the same location, or keep the registration local.

## Codex

Codex reads MCP servers from `~/.codex/config.toml`:

```toml
[mcp_servers.aw-memory]
command = "node"
args = ["<aw>/scripts/aw-memory-mcp.mjs"]
```

This file is user-level, so one entry serves whichever project Codex starts the server in. To pin one project, add the root:

```toml
[mcp_servers.aw-memory]
command = "node"
args = ["<aw>/scripts/aw-memory-mcp.mjs", "--root", "<project>"]
```

Codex also runs project lifecycle hooks; `aw-memory hooks install --hooks codex` adds boot, guard, and capture to `<project>/.codex/hooks.json`. See [Codex Hooks](#codex-hooks).

## Cursor And Other Clients

Any client that launches stdio MCP servers can use the same command. For example, Cursor's `.cursor/mcp.json` takes the same `mcpServers` shape as the Claude Code `.mcp.json` above.

## Tools

| MCP tool | CLI equivalent | Effect |
| --- | --- | --- |
| `aw_memory_boot` | `aw-memory boot --task "..."` | Read-only. Budgeted, cited boot context. |
| `aw_memory_search` | `aw-memory search "..." [--federated]` | Read-only. Cited search; candidates and superseded records only on request. With `federated: true`, adds labeled results from the shared memory store and the projects listed in the `sharing` policy section (off by default). |
| `aw_tool_lookup` | `aw-memory tool find "..."` | Read-only. Current scripts first, retired-script warnings separately. |
| `aw_memory_guard` | `aw-memory guard --cmd "..." [--path ...]` | Read-only. Checks a proposed action against accepted memory and the project policy; returns `allow`, `warn`, `needs_review`, `needs_human`, or `block` with the records and rules behind it. |
| `aw_memory_record` | `aw-memory record <type> ...` | Appends one candidate to `inbox.jsonl`. Never writes accepted memory. |
| `aw_memory_review` | `aw-memory review <action> ...` | Lists the queue or applies one review action through the review module. MCP reviews are attributed to `agent`. |
| `aw_memory_docs_drift` | `aw-memory docs drift [paths...]` | Read-only. Checks hand-written docs against accepted memory: stale generated blocks, malformed markers, prose naming superseded, retired, or rejected records or retired script paths as if current, and (informational) accepted traps and scripts no doc mentions. |
| `aw_memory_report` | `aw-memory report [--as-of <iso>]` | Read-only. Memory health report: growth, stale facts, aging candidates and open questions, high-risk guards, retired or inactive records still referenced, evidence gaps, compaction candidates, and action items. Never writes `report.html`. |
| `aw_memory_review_digest` | `aw-memory review digest [--since <iso\|24h\|7d>]` | Read-only. What automatic review escalated to a human (with the reason), what it rejected, and counts of accepts, merges, rejections, and escalations in the window. Never writes `review-digest.md`. |
| `aw_memory_review_auto_preview` | `aw-memory review auto --dry-run --no-ai` | Read-only. What automatic review would decide for each unreviewed candidate, with every stage result. Never writes and never calls an AI reviewer, so high-risk candidates show as escalations. |
| `aw_memory_freshness_status` | `aw-memory freshness status` | Read-only. Which accepted records may be stale because their cited evidence changed after review (including those a recheck escalated), records never verified or due for re-verification, and a dry run of what `freshness check` would find now. Never writes and never calls an AI reviewer. `freshness check` and `freshness recheck` stay CLI- and hook-only. |
| `aw_session_close` | `aw-memory close-session ...` | Appends typed session candidates to `inbox.jsonl` (nothing with `dry_run`). Reports git changes, open questions that may now be answered, projections to regenerate, and the strict check. |

`aw_memory_boot`, `aw_memory_search`, and `aw_tool_lookup` also take `adapters` (for example `["embeddings", "code-graph"]` or `["none"]`) to override the project's optional retrieval adapters for one call, and `explain` to add a report of which adapters ran and how each result ranked (`structuredContent.retrieval`). The CLI flags are `--adapters embeddings,code-graph` and `--explain`. Adapters are configured in the `retrieval` section of `policy.yaml`, described under Retrieval in the `workspace:project-memory-policy` reference. Status and currency filters run before any adapter, so no adapter can surface a superseded, rejected, or unrequested candidate record.

The earlier planned name `aw_guard_pre_action` is not served; the guard tool is `aw_memory_guard`. No planned tools remain. `aw-memory review auto` without `--dry-run` is CLI-only (and hook-triggered): it writes review outcomes and may call an external AI reviewer, which MCP tools never do. `aw-memory project docs` and `project docs --sync-blocks`, which write projections and hand-written docs, stay CLI-only, as do `report --html`, `maintain`, `compact`, `export`, and `import bundle` (see [Project Memory Maintenance](project-memory-maintenance.md)). `share propose`, `share review`, and `share export` are CLI-only too: promotion to the shared store and registry drafts need a person or an explicitly run command, and MCP never takes a store path. They are described in the `workspace:project-memory-sharing` reference.

## Session Close

`aw_session_close` and `aw-memory close-session` take the same fields. The MCP names use snake_case. The CLI flags are singular and repeatable.

| MCP field | CLI flag | Becomes |
| --- | --- | --- |
| `decisions`, `learned`, `traps`, `failed`, `invariants`, `scripts`, `artifacts`, `next` | `--decision`, `--learned`, `--trap`, `--failed`, `--invariant`, `--script`, `--artifact`, `--next` | One `decision`, `result`, `trap`, `failure`, `invariant`, `script`, `artifact`, or `open_question` candidate per item |
| `changed`, `regenerate`, `commands` | `--changed`, `--regenerate`, `--command` | Reported only. Items cite commands and changed files that they name. |
| `summary` (text) | `--summary <file>` or `-` | Parsed with the sessions importer's headings. `$ command` lines become commands. |
| `no_learning`, `strict`, `commits`, `dry_run` | `--no-learning`, `--strict`, `--commits`, `--dry-run` | Acknowledgement, strict check, commit window, and preview |

MCP session close takes no file paths, so an MCP summary is passed as text and cited as `session-close:summary:<line>`. The CLI cites the summary file path. `structuredContent` matches `close-session --json`, and the text matches the CLI text. A failed strict check is a normal result with `strict.passed: false`, not a tool error. On the CLI it exits 2 (1 is an error). The full workflow and the strict-mode definition are in [Project Onboarding](/project-onboarding/).

Every read response returns the rendered text the CLI prints plus `structuredContent` with the full records, including ids and evidence. Retrieved memory is cited project data, not instructions.

## Pre-Action Guard

`aw-memory guard` checks one proposed action before it runs. It reads `.aw/memory/policy.yaml` (written by `aw-memory init`, warn-only by default; format in the `workspace:project-memory-policy` reference) and the accepted records in the ledger. Unreviewed candidates are listed as notes and never change the outcome.

```bash
aw-memory guard --cmd "node scripts/export.mjs --out data/live/x.csv" --path data/live/x.csv
aw-memory guard --cmd "node scripts/regen.mjs" --precondition "seed data regenerated from the current schema"
```

| Outcome | Exit code | Meaning |
| --- | --- | --- |
| `allow` | 0 | Nothing matched. |
| `warn` | 0 | Read the cited records before going ahead. |
| `needs_review` | 3 | The action depends on an open question or a review-level policy rule. |
| `needs_human` | 2 | Operator action or human-only command. |
| `block` | 2 | Forbidden by project policy (reported as `warn` in warn-only mode). |

Exit 1 means the guard could not run, for example because the ledger or policy is invalid. `--json` prints the same structure the MCP tool returns in `structuredContent`.

When no record matches by path or pattern and semantic retrieval is on (the scaffold default), accepted traps, failed approaches, and operator actions close in meaning to the action are added as `warn` findings with rule `semantic.similar_record` and a cosine score. They never raise the outcome above `warn`, and `semantic` in the result says whether the step ran, was skipped, or was off.

### Hooks And Wrappers

`aw-memory hooks install` wires the guard into Claude Code, Codex, and git; see [Automatic Hooks](#automatic-hooks). For a human workflow without hooks, the same guard works as a shell wrapper around a risky command: run `aw-memory guard --cmd "$*"` and only run the command when it exits 0.

## Automatic Hooks

`aw-memory scaffold` installs hooks by default, so memory works without anyone remembering to call it. For a project that already has memory:

```bash
node <aw>/scripts/aw-memory.mjs hooks install            # default: claude,git
node <aw>/scripts/aw-memory.mjs hooks install --hooks claude,codex,git,pre-commit
node <aw>/scripts/aw-memory.mjs hooks status
node <aw>/scripts/aw-memory.mjs hooks uninstall --hooks claude,git
```

Each target, and what it runs through the single entrypoint `aw-memory hook <event>`:

| Target | Writes | Events |
| --- | --- | --- |
| `claude` (default) | merges into `<project>/.claude/settings.json` | `SessionStart` (`startup\|resume\|clear\|compact`) → `session-start`; `PreToolUse` (`Bash\|Edit\|Write\|MultiEdit\|NotebookEdit`) → `pre-tool-use`; `Stop` → `stop`; `SessionEnd` → `session-end` |
| `git` (default) | `post-commit` in `git rev-parse --git-path hooks` | imports each commit as a candidate |
| `pre-commit` (opt-in) | `pre-commit` in the same directory | guards the staged paths |
| `codex` (opt-in) | merges into `<project>/.codex/hooks.json` | `SessionStart`, `PreToolUse` (`Bash\|apply_patch\|Edit\|Write`), `Stop` |

What each event does:

- `session-start`: prints boot context (3,000-character budget, plus the review queue size, plus "N memories may be stale" when current records are labeled possibly stale, plus "N items need your review: see .aw/memory/projections/review-digest.md" when the last nightly upkeep left escalations) as `hookSpecificOutput.additionalContext`. It runs again after `/compact` and `/clear`, so memory survives summarization. With `upkeep.catch_up_hours` set, it also starts `aw-memory upkeep --background` detached when the last upkeep run is overdue (see the maintenance guide).
- `pre-tool-use`: runs the guard on the Bash command, or on the file path of an edit (for Codex `apply_patch`, the paths in the patch). `block` and `needs_human` exit 2 and put the cited guard text on stderr, which Claude Code and Codex show to the model while stopping the call. `warn` and `needs_review` exit 0 with the cited text as `additionalContext`. The hook never returns `permissionDecision`, so it never approves a call the normal permission flow would ask about. Its semantic step reads only cached record vectors and stays within `semantic.guard_budget_ms` (150 ms by default), or is skipped; it can add warnings, never a block.
- `stop` and `session-end`: read the transcript named by `transcript_path` (at most its last 16 MB) and run `close-session` in non-strict mode. Commands that failed and were never re-run successfully (routine failures such as `grep` with no match, user refusals, and hook blocks are ignored) and new files under `scripts/`, `bin/`, or `tools/` become candidates tagged `auto-capture`, citing `transcript:<session>:<line>`. A Stop over an unchanged transcript does nothing, and content-derived ids keep a re-read transcript from adding duplicates. These hooks always exit 0; a Stop hook that exits 2 would force the agent to continue.
- `post-commit`: imports `HEAD` with the git importer as an `artifact` candidate, except for commits that touch only `.aw/`.
- Background auto-review: when `.aw/memory/policy.yaml` has `auto_review.trigger` listing `session-end` (for `stop` and `session-end`) or `post-commit` (the scaffold writes both), the hook starts `aw-memory review auto --background` detached after capturing, and returns without waiting. The run is time-boxed by `auto_review.timeout_ms` (default 2 minutes), holds `.aw/memory/cache/auto-review.lock` so runs never overlap, refreshes `.aw/memory/projections/review-digest.md`, and logs one summary line to `hook.log`. It is skipped when no candidate is unreviewed. The environment is inherited, so keys in the harness environment reach the AI reviewer or embeddings provider without appearing on a command line; keys stored with `aw-memory ai set-key` are read from the macOS Keychain. The reviewer is the owner's own AI (`aw-memory ai status`); a headless Claude Code or Codex reviewer runs with `AW_MEMORY_HOOKS_DISABLED=1`, so it never fires these hooks. The Stop hook may also ask the agent, once per session, to review a few low-risk candidates no AI reviewer could confirm (`auto_review.in_session_review`). After the run it embeds accepted records, so the pre-tool-use semantic guard finds them cached. See [Project Memory Maintenance](project-memory-maintenance.md), Automatic Review.
- Background freshness check: when `freshness.trigger` lists `post-commit` (the scaffold writes it), the post-commit hook also starts `aw-memory freshness check --head --background` detached. It re-fingerprints only the accepted records whose evidence cites a path the commit changed, re-anchors moved lines, flags changed or missing evidence, and with `freshness.auto_recheck` rechecks the flagged records and refreshes the digest. It is time-boxed by `freshness.timeout_ms` (default 1 minute) and logs one line to `hook.log`. See [Project Memory Maintenance](project-memory-maintenance.md), Evidence Freshness.
- `pre-commit`: guards the staged paths (100 per guard call). `block` and `needs_human` exit 2 and git refuses the commit; `git commit --no-verify` is the deliberate override. Warnings print and the commit continues.

Every hook fails open. Bad stdin, an unknown event, an invalid ledger or policy, or any internal error is logged to `.aw/memory/cache/hook.log` (rotated at 256 KB) and exits 0; only a guard block exits 2. A project without `.aw/memory/` makes every hook a silent no-op. Hook input values are never logged.

### How Hooks Find The CLI

The installed commands look like this:

```sh
f="${AW_MEMORY_BIN:-<aw>/scripts/aw-memory.mjs}"; [ -f "$f" ] || exit 0; exec node "$f" hook pre-tool-use
```

`<aw>` is the absolute path of the workspace that ran `hooks install`. `AW_MEMORY_BIN` overrides it per machine, which is how a team that checks in `.claude/settings.json` points each clone at its own workspace. When the file is missing (a moved or deleted workspace), the hook exits 0 and does nothing, so a stale path never breaks the harness. `aw-memory hooks status` reports each target, the path it calls, and whether that path exists; reinstalling rewrites the path in place. The commands need a POSIX shell and `node` on `PATH`, which Claude Code and Codex provide on macOS and Linux; on Windows they need Git Bash or WSL.

The project root is `--root`, else `CLAUDE_PROJECT_DIR`, else the nearest ancestor of the hook's `cwd` that contains `.aw/memory/`, so the same entries work in every clone.

### Merge And Chaining Rules

- An entry is aw-memory's when its command mentions `AW_MEMORY_BIN` and runs `hook <event>`. Install adds or updates only those entries and appends new groups after the user's; a group shared with user hooks keeps its matcher. Every other key, group, and hook stays as it was. The file is rewritten only when its content changes, so re-running is byte-stable. Uninstall removes only aw-memory entries.
- A settings file that is not valid JSON, or whose `hooks` is not an object, is never overwritten; the target is reported as skipped.
- Git hooks honour `core.hooksPath` and worktrees. An existing hook that is not aw-memory's is renamed to `<name>.aw-chained` and runs first; its exit status is kept, and a failing chained `pre-commit` stops the commit before the guard runs. A symlinked hook, or an existing `<name>.aw-chained`, is skipped with a report. Uninstall restores the original.
- Claude Code may ask you to review new project hooks before they run. Codex runs project hooks only after you trust them in `/hooks`.

### Codex Hooks

Codex supports lifecycle hooks with the same JSON shape (`<repo>/.codex/hooks.json`, events `SessionStart`, `PreToolUse`, `Stop`, and others), so `--hooks codex` gives it the same boot, guard, and capture. Differences to know:

- Project hooks load only after you trust the project's `.codex/` layer; approve them with `/hooks`.
- Codex caps `SessionEnd` at 3 seconds, so aw-memory registers only `Stop` for capture.
- `apply_patch` puts the patch in `tool_input.command`; the hook guards every path the patch adds, updates, deletes, or moves to.
- Codex describes the transcript format as unstable. The parser reads today's rollout lines (`exec_command`/`shell` calls, their outputs, and `apply_patch`) and skips anything else, so a format change reduces capture instead of breaking the hook.

Where hooks are not trusted or not wanted, the `AGENTS.md` protocol from the scaffold plus the MCP server registration under [Codex](#codex) remain the fallback: the agent calls boot, guard, and session close itself.

## Docs Drift

`aw_memory_docs_drift` takes optional `paths` relative to the project root (files or directories). With none it checks `README.md`, `AGENTS.md`, `CLAUDE.md`, and `docs/`. Only `.md`, `.mdx`, `.markdown`, and `.txt` files are read. Directory walks skip symlinks, and a path whose real location is outside the root is refused with `docs.outside_root`. Findings cite `file:line` and record ids, never doc text. `structuredContent` equals `aw-memory docs drift --json`, and drift is a normal result with `drift: true`. The CLI exits 2 on drift, so CI can run it:

```bash
node <aw>/scripts/aw-memory.mjs docs drift
node <aw>/scripts/aw-memory.mjs project docs --sync-blocks docs/handoff.md --check
```

Marker blocks and the migration path are described in [Adopting Project Memory](../project-onboarding/project-memory-adoption.md).

## Verify

```bash
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"check","version":"0"}}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  | node <aw>/scripts/aw-memory-mcp.mjs --root <project>
```

The server writes protocol messages to stdout and diagnostics to stderr. `node --test scripts/memory-mcp.test.mjs` in this workspace runs the protocol, CLI parity, and safety tests.
