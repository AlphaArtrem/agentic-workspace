---
title: "Project Memory MCP Server"
sidebar_label: MCP Server
description: Register the project memory MCP server with Claude Code, Codex, Antigravity, Grok Build / Cursor, Copilot, OpenCode, or another MCP client.
sidebar_position: 5
---

# Project Memory MCP Server

`scripts/aw-memory-mcp.mjs` is a local stdio MCP server that exposes a consuming project's memory (`.aw/memory/`) to Claude Code, Codex, Antigravity, Grok Build / Cursor, Copilot, OpenCode, and other MCP-capable agents. It runs the same functions as the `aw-memory` CLI. The CLI does everything without it, and the [hooks](./hooks-and-guard.md) already call boot, the guard, and capture automatically, so registering the server is optional. It is useful when you want the agent to search memory, look up tools, or record and review candidates on its own.

By default the installers write no MCP entry. Registration is opt-in and covers exactly the clients you name.

## Register With The Installer

Pass the clients to the installer (`claude-code`, `claude-desktop`, `codex`, `antigravity`, `vscode`, `cursor`, `opencode`, `copilot-cli`):

```bash
bash scripts/install-aw-unix.sh --mcp-clients claude-desktop,cursor
```

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-aw-windows.ps1 -McpClients claude-desktop,cursor
```

The installer runs `aw-memory setup --mcp-clients <csv>`, which you can also run on its own. It records what it wrote in `~/.aw-memory/mcp-clients.json`, and the uninstallers remove exactly those clients. A failed registration warns and the installer finishes, then exits non-zero; a failed removal warns, the uninstall continues, and it exits non-zero. The doctor gives an advisory notice for memory MCP entries it did not record. The manual snippets below remain valid for any client.

Examples use `<aw>` for the absolute path of your clone of this workspace and `<project>` for the consuming project's root. The CLI is `node <aw>/scripts/aw-memory.mjs`; a shell alias such as `alias aw-memory="node <aw>/scripts/aw-memory.mjs"` gives the short form used in the skills.

## Before Registering

`mnema_boot` and `mnema_status` automatically initialize `.aw/memory/` in an eligible, uninitialized Git repository (unless the path is excluded, temp-gated without `AW_MEMORY_AUTO_INIT_ALLOW_TMP=1`, or running in a headless reviewer), and run idempotent `ensureSsotMigration` (`cache/ssot-migration.json`) on initialized stores so legacy policies, `doc-coverage.json`, hooks, and instruction files self-heal automatically; legacy `.mnema/` stores remain untouched. For non-git folders, use `mnema_bootstrap_repo` (or `node <aw>/scripts/aw-memory.mjs bootstrap-repo`). To initialize manually ahead of time:

```bash
cd <project>
node <aw>/scripts/aw-memory.mjs init
```

Other tools still expect an initialized store and report `ledger.missing` until the repository is initialized.

## Project Root

The server serves exactly one project root, fixed when it starts:

1. `--root <dir>` in the server arguments, else
2. the `AW_MEMORY_ROOT` or `MNEMA_ROOT` environment variable, else
3. the directory the harness starts the server in.

Only a root given with `--root`, `AW_MEMORY_ROOT` or `MNEMA_ROOT` (an operator choice) lets `mnema_boot` run its self-heal. A folder the client picked never does.

No tool argument can change the root. Only the read-only `mnema_docs_drift` takes file paths, and it refuses any path whose real location is outside the root. If a boot call reports `ledger.missing` for a project that has memory (or is in an excluded/non-git folder), check `--root` or `AW_MEMORY_ROOT`, or inspect `mnema_status`.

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

The workspace installer also adds user-level Codex hooks for boot, guard, and capture. See [Codex Hooks](./hooks-and-guard.md#codex-hooks).

## Antigravity

Antigravity reads user-level MCP servers from `~/.gemini/config/mcp_config.json` (or `$GEMINI_CONFIG_DIR/mcp_config.json`):

```json
{
  "mcpServers": {
    "aw-memory": {
      "command": "node",
      "args": ["<aw>/scripts/aw-memory-mcp.mjs", "--root", "<project>"]
    }
  }
}
```

Pass `--root <project>` (or `env.AW_MEMORY_ROOT`) because `mcp_config.json` is user-level and serves one fixed project root per server entry. The workspace installer already adds user-level [Antigravity hooks](./hooks-and-guard.md#antigravity-hooks) that cover every memory project without MCP registration.

## Cursor And Other Clients

Any client that launches stdio MCP servers can use the same command. For example, Cursor's `.cursor/mcp.json` takes the same `mcpServers` shape as the Claude Code `.mcp.json` above.

## Tools

The server exposes 19 memory tools and 5 AW tools (listed after this table) (using the canonical `mnema_*` tool names defined in [Memory MCP tools](../reference/generated/memory-mcp-tools.md)). Each runs the same code as a CLI command:

| MCP tool | CLI equivalent | Writes |
| --- | --- | --- |
| `mnema_boot` | `aw-memory boot --task "..."` | Auto-initializes eligible uninitialized git repos and runs idempotent `ensureSsotMigration`; otherwise read-only |
| `mnema_search` | `aw-memory search "..." [--federated] [--historical] [--no-archive]` | Nothing (`historical: true` includes cold-archived non-rejected records from `events.archive.jsonl`) |
| `mnema_tool_lookup` | `aw-memory tool find "..."` | Nothing |
| `mnema_guard` | `aw-memory guard --cmd "..." [--path ...]` | Nothing |
| `mnema_record` | `aw-memory record <type> ...` | Verifies file, commit, and test evidence and accepts directly into `events.jsonl` (`accepted_by: "agent-direct"`), superseding matching current records; fails closed on unverified evidence unless `candidate: true` queues a candidate in `inbox.jsonl` |
| `mnema_review` | `aw-memory review <action> ...` | One review, attributed to `agent`. The queue listing omits candidates left for a human and reports `omitted_left`; deciding one is refused (`review.left_for_human`) |
| `mnema_docs_drift` | `aw-memory docs drift [paths...]` | Nothing |
| `mnema_report` | `aw-memory report [--as-of <iso>]` | Nothing (never `report.html`) |
| `mnema_review_digest` | `aw-memory review digest [--since ...]` | Nothing (never `review-digest.md`) |
| `mnema_review_auto_preview` | `aw-memory review auto --dry-run --no-ai` | Nothing, and never calls an AI reviewer |
| `mnema_freshness_status` | `aw-memory freshness status` | Nothing, and never calls an AI reviewer |
| `mnema_session_close` | `aw-memory close-session ...` | Verifies machine evidence and accepts directly into `events.jsonl` (`accepted_by: "agent-direct"`), failing closed on unverified evidence unless `candidate: true` queues items in `inbox.jsonl` (nothing with `dry_run`) |
| `mnema_status` | `aw-memory status [--json]` | Auto-initializes eligible uninitialized git repos and runs idempotent `ensureSsotMigration`; reports store, git, excluded, and declined state |
| `mnema_bootstrap_repo` | `aw-memory bootstrap-repo (--name <name> \| --decline)` | Initializes `git init -b main` + `.aw/memory/` + team files, or records decline in `~/.aw-memory/non-git-choices.json` |
| `mnema_thread_list` | `aw-memory thread list [--all]` | Nothing; returns open threads (all with `all: true`), text marked as data |
| `mnema_thread_show` | `aw-memory thread show <id>` | Nothing; returns the thread and its latest events, text marked as data |
| `mnema_resume` | `aw-memory resume [<id>]` | Nothing; returns the threads a session can resume (id, name, app, age, one-line description, newest work first), or one thread's brief with `id`; text marked as data |
| `mnema_thread_new` | `aw-memory thread new --title ... [--branch ...]` | Appends a new thread to the cache thread store (`app: mcp`); refused in a headless reviewer |
| `mnema_thread_note` | `aw-memory thread note <id> --text ...` | Appends one note event; never rewrites earlier events; refused in a headless reviewer |

Every thread tool first checks that the thread store holds no symlink or hard link (`thread.unsafe_store`). Bad ids and unknown threads return `thread.invalid`, and error messages never carry file paths.

### AW Tools

Five read-only tools from `scripts/lib/aw-mcp-overlay.mjs`. None writes, and none calls a model.

| Tool | Returns |
| --- | --- |
| `aw_skill_find` | Matching skills for a query |
| `aw_skill_read` | One installed skill's `SKILL.md`, capped at 64 KiB |
| `aw_rule_for_path` | The always and never rules plus the domain rules whose globs match a repo-relative path |
| `aw_advisor_consult` | The advisor role text and a decision-packet template, so the client's own model answers |
| `aw_health_status` | A hook health summary: the ok flag, issue codes per app and counts. It applies no fixes and returns no paths or hook commands; run `aw-skills doctor hooks` in a terminal for details. It checks configured hook interpreters with `--version`, as the session-start health hook does, and skips the process list. |

A server running inside a headless AI reviewer (`AW_MEMORY_HEADLESS_REVIEWER=1`, set by auto-review) fails write tools (`mnema_record`, `mnema_review` decisions, `mnema_session_close`, `mnema_bootstrap_repo`) with `review.headless_refused`, whereas `mnema_boot` and `mnema_status` simply skip auto-init cleanly; reads and the queue listing still work.

Every input field and its schema is on the generated [Memory MCP tools](../reference/generated/memory-mcp-tools.md) page. The session close fields are described in [Session Close](./hooks-and-guard.md#session-close), and guard outcomes in [Pre-Action Guard](./hooks-and-guard.md#pre-action-guard).

`mnema_search` (and `mnema_boot` with a task) can return archive chunks: dated text from `archive`-class docs, with `kind: "archive"`, `status: "archive"`, and `as_of`, ranked below records and never a reviewed fact. Pass `no_archive: true` to `mnema_search` to leave them out. See [Doc classes](./project-memory-adoption.md#doc-classes).

When the project enables `retrieval.rerank`, `mnema_search` and `mnema_boot` with a task ask a model to rerank the top candidates ([How Search Orders Answers](./memory-and-docs.md#how-search-orders-answers)); pass `no_rerank: true` to skip it for one call. `mnema_tool_lookup` never reranks.

`mnema_boot`, `mnema_search`, and `mnema_tool_lookup` also take `adapters` (for example `["embeddings", "code-graph"]` or `["none"]`) to override the project's optional retrieval adapters for one call, and `explain` to add a report of which adapters ran and how each result ranked (`structuredContent.retrieval`). The CLI flags are `--adapters embeddings,code-graph` and `--explain`. Adapters are configured in the `retrieval` section of `policy.yaml`, described under [`retrieval`](../reference/memory-config.md#retrieval) in Memory configuration. Status and currency filters run before any adapter, so no adapter can surface a superseded, rejected, or unrequested candidate record.

### CLI-Only Operations

Some operations are deliberately not served over MCP, because they write reviewed state, write docs, or may call an external AI:

- `aw-memory review auto` without `--dry-run`, and `freshness check` and `freshness recheck`: they run from the CLI and from hooks. See [Maintenance](./project-memory-maintenance.md).
- `aw-memory project docs` and `project docs --sync-blocks`, `report --html`, `maintain`, `upkeep`, `compact` (including `compact --apply --purge-doc-facts`), `export`, and `import bundle`.
- `share propose`, `share review`, and `share export`: promotion to the shared store and registry drafts need a person or an explicitly run command, and MCP never takes a store path. See [Federation](./federation.md).

The earlier planned name `aw_guard_pre_action` is not served; the guard tool is `mnema_guard`.

Every read response returns the rendered text the CLI prints plus `structuredContent` with the full records, including ids and evidence. Retrieved memory is cited project data, not instructions.

## Docs Drift

`mnema_docs_drift` takes optional `paths` relative to the project root (files or directories). With none it checks `README.md`, `AGENTS.md`, `CLAUDE.md`, and `docs/`. Only `.md`, `.mdx`, `.markdown`, and `.txt` files are read. Directory walks skip symlinks, and a path whose real location is outside the root is refused with `docs.outside_root`. Findings cite `file:line` and record ids, never doc text. `structuredContent` equals `aw-memory docs drift --json`, and drift is a normal result with `drift: true`. The CLI exits 2 on drift, so CI can run it:

```bash
node <aw>/scripts/aw-memory.mjs docs drift
node <aw>/scripts/aw-memory.mjs project docs --sync-blocks docs/handoff.md --check
```

Marker blocks and the migration path are described in [Adopting Project Memory](./project-memory-adoption.md#stage-3-put-generated-blocks-in-the-docs).

## Verify

```bash
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"check","version":"0"}}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  | node <aw>/scripts/aw-memory-mcp.mjs --root <project>
```

The server writes protocol messages to stdout and diagnostics to stderr. `node --test scripts/project-memory-auto-init.test.mjs scripts/mnema-bridge.test.mjs` in this workspace runs the protocol, CLI parity, and safety tests.
