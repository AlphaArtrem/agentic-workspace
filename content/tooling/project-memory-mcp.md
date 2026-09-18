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
| `aw_session_close` | `aw-memory close-session ...` | Appends typed session candidates to `inbox.jsonl` (nothing with `dry_run`). Reports git changes, open questions that may now be answered, projections to regenerate, and the strict check. |

`aw_memory_boot`, `aw_memory_search`, and `aw_tool_lookup` also take `adapters` (for example `["embeddings", "code-graph"]` or `["none"]`) to override the project's optional retrieval adapters for one call, and `explain` to add a report of which adapters ran and how each result ranked (`structuredContent.retrieval`). The CLI flags are `--adapters embeddings,code-graph` and `--explain`. Adapters are configured in the `retrieval` section of `policy.yaml`, described under Retrieval in the `workspace:project-memory-policy` reference. Status and currency filters run before any adapter, so no adapter can surface a superseded, rejected, or unrequested candidate record.

The earlier planned name `aw_guard_pre_action` is not served; the guard tool is `aw_memory_guard`. No planned tools remain. `aw-memory project docs` and `project docs --sync-blocks`, which write projections and hand-written docs, stay CLI-only, as do `report --html`, `maintain`, `compact`, `export`, and `import bundle` (see [Project Memory Maintenance](project-memory-maintenance.md)). `share propose`, `share review`, and `share export` are CLI-only too: promotion to the shared store and registry drafts need a person or an explicitly run command, and MCP never takes a store path. They are described in the `workspace:project-memory-sharing` reference.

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

### Claude Code PreToolUse Hook

A hook can run the guard before every Bash call. Claude Code passes the tool input as JSON on stdin and treats exit code 2 as "block this call and show stderr to Claude". This sketch needs `jq`:

```sh
#!/bin/sh
# <project>/.claude/hooks/aw-memory-guard.sh
cmd=$(jq -r '.tool_input.command // empty')
[ -z "$cmd" ] && exit 0
node <aw>/scripts/aw-memory.mjs guard --root "$CLAUDE_PROJECT_DIR" --cmd "$cmd" >&2
```

Register it in `<project>/.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [{ "type": "command", "command": "$CLAUDE_PROJECT_DIR/.claude/hooks/aw-memory-guard.sh" }]
      }
    ]
  }
}
```

With this hook, `block` and `needs_human` stop the call and Claude sees the cited records. `needs_review` (exit 3) is shown to the user without stopping the call. `allow` and `warn` let the call run. Warnings on exit 0 are only visible in verbose output, so agents should also call `aw_memory_guard` or `aw-memory guard` themselves before risky steps. Hooks are persistent project configuration, so add one only when the project owner wants it.

### Git Pre-Commit Hook Or Wrapper

For human workflows, a pre-commit hook can guard the staged paths:

```sh
#!/bin/sh
# <project>/.git/hooks/pre-commit
files=$(git diff --cached --name-only)
[ -z "$files" ] && exit 0
set --
while IFS= read -r file; do set -- "$@" --path "$file"; done <<EOF
$files
EOF
node <aw>/scripts/aw-memory.mjs guard "$@"
```

Any non-zero exit stops the commit, so `needs_review`, `needs_human`, `block`, and guard errors all need attention, and `git commit --no-verify` is the deliberate override. The guard accepts at most 100 paths per call. The same pattern works as a shell wrapper around a risky command: run `aw-memory guard --cmd "$*"` and only run the command when it exits 0.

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
