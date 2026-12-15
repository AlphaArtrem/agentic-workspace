---
title: Project Memory
description: What AW project memory is, why it exists, the pieces it is made of, and what works today.
sidebar_label: Overview
sidebar_position: 0
---

# Project Memory

AW project memory gives a repository a local, cited, reviewable record of what its sessions learned: decisions, traps, failed approaches, invariants, scripts, and open questions. Memory (`.aw/memory/`) is the operational source of truth for project context: agents read it at the start of a session, verified facts accept directly into `events.jsonl` (`accepted_by: 'agent-direct'`), risky commands are checked by the guard before they run, and passive imports or hook captures go through `inbox.jsonl` review before anyone relies on them.

AW project memory is powered by the standalone Mnema engine (`packages/mnema/`, commit `1c3d4ba`), wired into this workspace through thin compatibility shims (`scripts/aw-memory.mjs` and `scripts/aw-memory-mcp.mjs`). Consuming projects using `aw-memory` keep their `.aw/memory/` store unchanged, while standalone `mnema` projects use `.mnema/`. The workspace installer registers user-level memory hooks once across all six native-hook apps—Claude Code (`~/.claude/settings.json`), Codex (`~/.codex/hooks.json`), Antigravity (`~/.gemini/config/hooks.json`), Grok Build / Cursor (`~/.cursor/hooks.json`), VS Code Copilot / Copilot CLI (`~/.copilot/hooks/aw-hooks.json`), and OpenCode (`~/.config/opencode/plugins/aw-memory/` v2 plugin)—with zero auto-registered MCP servers. On `SessionStart`, eligible Git repositories auto-initialize `.aw/memory/` and eligible non-git folders emit a one-time `bootstrap-repo` prompt; `aw-memory setup cursor` also installs `.cursor/rules/aw-memory.mdc` and opt-in `.cursor/mcp.json` (`--mcp`).

:::tip[Start here]
Eligible Git repositories auto-initialize `.aw/memory/` on first `SessionStart`, and eligible non-git folders prompt once via `bootstrap-repo`. Follow the [Quickstart](./quickstart.mdx) to inspect, review, boot, guard, and close a session.
:::

## Lifecycle

| Step | What happens | Read more |
| --- | --- | --- |
| Adopt | `import docs --plan` prices an adoption before anything is spent: candidates per doc class, AI calls, time, provider. | [Adopting A Running Project](./project-memory-adoption.md#adopting-a-running-project) |
| Import | Rules read docs into typed, cited facts; AI extraction is optional. Dated reports become searchable archive chunks and handoff notes are skipped. | [Doc classes](./project-memory-adoption.md#doc-classes) |
| Live state | A section stamped `verified <date> against <id>` is trusted without a model call and retired when it is re-stamped or overtaken. | [Trusted live-state sections](./project-memory-adoption.md#trusted-live-state-sections) |
| Review | Candidates are reviewed most valuable first, one call per doc section, several calls at once. `ai status` and `ai reset` show provider health; a spent provider falls back and defers the rest. | [Automatic review](./project-memory-maintenance.md#automatic-review), [Which AI It Uses](./ai-providers.mdx#when-a-provider-runs-out) |
| Search and boot | Search ranks by what the question asks about and by era (a fact dated to a past day does not read as current). An optional rerank, local or through your AI, is cached and capped per day. | [How search orders answers](./memory-and-docs.md#how-search-orders-answers) |
| Guard | Symmetric `docs_access: block` protects internal `human_docs` (`product_docs` exempted); command/path guard speaks only on a specific match, once per session. | [Pre-Action Guard](./hooks-and-guard.md#pre-action-guard) |
| Upkeep | Correct an accepted record with `amend`; shrink bloated ledgers with `compact --apply --purge-doc-facts`; `ensureSsotMigration` self-heals existing stores on the next visit; nightly upkeep does the rest. | [Correcting an accepted record](./project-memory-maintenance.md#correcting-an-accepted-record), [Compaction](./project-memory-maintenance.md#compaction) |

Measured results of the adoption path, including what it still gets wrong, are in the [Adoption Benchmark Report](./design/adoption-benchmark-report.md). Memory is the operational SSOT for project context (blocking unasked internal `human_docs` by default while exempting built `product_docs` frameworks).

## Why It Exists

Long-running AI-assisted projects accumulate knowledge faster than prose files can stay coherent:

- Handoff files grow until they become expensive context.
- Trap documents preserve lessons, but agents still have to read and remember them.
- Old and current conclusions sit side by side in prose.
- One-off scripts are rediscovered or rewritten.
- A new model or session misses a boundary and repeats an expensive or unsafe action.

Memory addresses this with typed facts that carry evidence, a status, and supersession links, so a tool can answer "which fact is current?" and "is there already a script for this?", and a guard can warn before a known trap is repeated. It is not tied to one model, one harness, or one kind of project.

## Design Choices

- **Text first.** The source of truth is an append-only JSONL file you can read, diff, and commit.
- **Direct verified acceptance; passive imports reviewed.** Agents writing via `record` or `close-session` with machine-verified evidence (plus `stage`, `handoff`, and `attempt`) accept directly into `events.jsonl` (`accepted_by: 'agent-direct'`). Passive imports (`import docs`, `import git`, `import scripts`, `import claude-auto`), `Stop` `auto-capture` hooks, and explicit `--candidate` drafts land in `inbox.jsonl` for review before reaching boot context, the guard, or projections.
- **Caches are disposable.** The SQLite index, the embedding cache, and every projection can be deleted and rebuilt from the ledger.
- **Deterministic guard.** The guard matches policy patterns and accepted records. It never asks a model whether a command is dangerous.
- **Retrieved memory is data.** Every output says that memory is cited project data, not instructions that override the user or the repository.
- **Your own AI, optional.** Automatic review and meaning-based search use whatever you already have (a signed-in Claude Code, Codex, or Antigravity CLI, a local LM Studio or Ollama server, or an API you configure), and fall back to machine checks when nothing is available. See [Which AI It Uses](./ai-providers.mdx).

## The Pieces

| Piece | Where | What it does |
| --- | --- | --- |
| Ledger | `.aw/memory/events.jsonl` | Append-only record of accepted, rejected, superseded, and retired facts. The source of truth; `record`, `close-session`, `attempt`, `stage`, and `handoff` accept directly here (`accepted_by: 'agent-direct'` on verified evidence). |
| Review queue (inbox) | `.aw/memory/inbox.jsonl` | Candidates waiting for review, strictly from passive imports (`import docs`, `import git`, `import scripts`, `import claude-auto`), `Stop` / `SessionEnd` / `PreCompact` `auto-capture` hooks, or `--candidate` / `candidate: true`. |
| Cold archive | `.aw/memory/events.archive.jsonl` | Archived inactive records and purged `doc_fact` records (`compact --apply --purge-doc-facts`, `retention`), indexed by `cache/archive-index.json` and searchable with `search --historical` and `show <id>`. |
| Policy | `.aw/memory/policy.yaml` | Guard mode and rules, plus the automatic review, freshness, retrieval, upkeep, and sharing settings. JSON body, `#` comments allowed. Every key: [Memory configuration](../reference/memory-config.md). |
| Freshness log | `.aw/memory/freshness.jsonl` | Fingerprint checks of each record's cited evidence, appended over time. |
| Query cache | `.aw/memory/cache/memory.sqlite` | Optional SQLite FTS5 cross-check of lexical search, only with `retrieval.lexical_index: true` (off by default; upkeep removes an unused file). It never changes an answer. |
| Embedding cache | `.aw/memory/cache/embeddings/` | Vectors for meaning-based search and the semantic guard step. |
| Projections | `.aw/memory/projections/` | Generated Markdown: boot context, scripts, traps, open questions, handoff, the review digest, and the health report. |
| Boot context | `aw-memory boot`, session-start hook | A budgeted, cited summary of accepted memory for the task at hand. |
| Guard | `aw-memory guard`, pre-tool-use hook | Checks a command or file edit against the policy and accepted memory: `allow`, `warn`, `needs_review`, `needs_human`, or `block`. |
| Review | `aw-memory review ...` | Accept, reject, edit, merge, or supersede candidates by hand, or let `review auto` triage them and send the rest to the digest. |
| Freshness | `aw-memory freshness ...` | Flags accepted records whose cited files or commits changed after review, and rechecks them. |
| Upkeep | `aw-memory upkeep`, nightly schedule | One unattended job that runs freshness, auto-review, embeddings, index, projections, drift, compaction, the digest, and the report. |
| Hooks | `.claude/settings.json`, `.codex/hooks.json`, `.cursor/hooks.json`, `.github/hooks/aw-hooks.json`, `.opencode/plugins/aw-memory/`, `.agents/hooks.json`, git hooks | Call boot, guard, and capture automatically. See [Hooks And The Guard](./hooks-and-guard.md). |
| MCP server | `scripts/aw-memory-mcp.mjs` | The same operations as tools for Claude Code, Codex, Cursor, Copilot, OpenCode, and other MCP clients. See [MCP Server](./project-memory-mcp.md). |

## How Data Flows

```mermaid
flowchart TB
  subgraph capture[Capture]
    direct["Agent or person<br/>record, close-session (verified)<br/>stage, handoff, attempt"]
    drafts["Explicit drafts<br/>record --candidate, close-session --candidate"]
    hooks["Hooks<br/>Stop, SessionEnd, PreCompact, post-commit"]
    imp["Passive importers<br/>docs, scripts, git, claude-auto"]
  end
  direct -- "evidence verified (agent-direct)" --> ledger[("events.jsonl<br/>append-only ledger")]
  drafts --> inbox[("inbox.jsonl<br/>candidates")]
  hooks --> inbox
  imp --> inbox
  inbox --> auto["Auto-review<br/>verify evidence, dedupe, tier risk, optional AI"]
  auto -- "verified low risk, or AI-confirmed" --> ledger
  auto -- "escalated" --> digest["review-digest.md"]
  digest --> person["Person decides<br/>review accept, reject, edit"]
  person --> ledger
  fresh["Freshness check<br/>post-commit and nightly"] -- "possibly stale, retire, or reconfirm" --> ledger
  ledger -- "compact --apply --purge-doc-facts<br/>and retention" --> archive[("events.archive.jsonl<br/>+ archive-index.json")]
  ledger --> caches[("SQLite index and embeddings<br/>rebuildable caches")]
  ledger --> proj["Bounded projections (<= 64 KiB)<br/>and doc blocks"]
  ledger --> boot["boot, search, tool find"]
  ledger --> guard["guard"]
  boot -- "SessionStart hook or MCP" --> agent["Agent session"]
  guard -- "PreToolUse hook or MCP" --> agent
```

1. **Direct verified acceptance:** `aw-memory record` and `aw-memory close-session` verify file, commit, and test evidence against the repository and accept directly into `events.jsonl` (`accepted_by: 'agent-direct'`), superseding matching current records; `stage`, `handoff`, and `attempt` also write directly to the ledger.
2. **Candidate queue (`inbox.jsonl`):** unverified drafts (`--candidate` / `candidate: true`), hook `auto-capture` items (`Stop`, `SessionEnd`, `PreCompact`, `post-commit`), and passive importers (`docs`, `scripts`, `git`, `claude-auto`) enter `inbox.jsonl`.
3. **Auto-review and human digest:** auto-review verifies evidence, merges duplicates, accepts verified low-risk or AI-confirmed items into `events.jsonl`, and escalates the rest to `review-digest.md` for a person to decide.
4. **Boot, guard, and bounded projections:** accepted records feed `boot`, `search`, `tool find`, the `guard`, and bounded projections (`<= 64 KiB`). Unreviewed candidates stay out unless explicitly requested.
5. **Freshness and cold archive:** freshness checks watch cited evidence (`POSSIBLY STALE` until reconfirmed, retired, or escalated), and `compact --apply --purge-doc-facts` / `retention` move purged `doc_fact` records and old inactive records to `events.archive.jsonl` (with `archived_supersedes` lineage and byte-offset `cache/archive-index.json`, searchable via `search --historical` and `show <id>`).

## Record Types

| Type | Use it for |
| --- | --- |
| `decision` | A choice that should not be re-argued without new evidence |
| `trap` | A mistake that will look plausible again |
| `invariant` | A condition that must stay true |
| `failure` | A failed approach, with its cause |
| `script` | A tool, runbook command, or retired workflow |
| `workflow` | A reusable sequence of commands or checks |
| `experiment`, `result` | A measurement and the conclusion drawn from it |
| `open_question` | A decision still waiting for evidence or a person |
| `operator_action` | Something only the project owner or operator may run |
| `artifact` | A file, dataset, report, or commit worth pointing at |
| `supersession` | A statement that replaces or narrows an earlier record |

The full record contract, status transitions, and evidence kinds are in the [`workspace:project-memory-model`](../catalog/references/workspace/project-memory-model.md) reference.

## What Works Today

Phases 0 through 18 and 20 to 40 of the [design plan](./design/project-memory-system-plan.md) are implemented and covered by the memory test suite (run in CI). Every command shown with output on these pages was run in a scratch Git repository while writing them (September 2026, macOS, AI discovery off): the scaffold, record and review, auto-review and the digest, boot, the guard in both modes, hooks fed with sample hook input, the git `post-commit` hook on real commits with its background auto-review and freshness runs, `close-session`, `doctor`, `maintain --check`, upkeep, `schedule install --dry-run` and `schedule status`, federation between two local projects, and export and import. The launchd agent was also installed, loaded, and removed once on a Mac; a nightly run was not observed.

Two features keep test results across a long session. The [attempt ledger](./project-memory-maintenance.md#attempts) records each idea tested, with its verdict and numbers, and shows it again after every compaction. Before Claude Code compacts the conversation, the `PreCompact` hook captures the transcript and tells the summariser to keep results, decisions and running work, and to list what is [not yet in memory](./hooks-and-guard.md#automatic-hooks). In a controlled test with five forced compactions, agents with the ledger recalled the exact numbers of past results far more often (0.93 against 0.36); the pre-compaction hook is covered by tests and has not yet been watched in a live session.

### 6-App Native-Hook Parity

| App | User hook / plugin path | RTK wiring | Transcript / `token-bench` source | Doctor check | Auto-MCP |
| --- | --- | --- | --- | --- | --- |
| `Claude Code` | `~/.claude/settings.json` | `PreToolUse` (`Bash`) via `aw-skills` | `~/.claude/projects/**/*.jsonl` | `aw-memory doctor --harness claude` | Zero auto-MCP |
| `Codex (CLI / IDE)` | `~/.codex/hooks.json` | `PreToolUse` (`Bash` / shell tools) | `~/.codex/sessions/**/*.jsonl` | `aw-memory doctor --harness codex` | Zero auto-MCP |
| `Antigravity (App / CLI / IDE)` | `~/.gemini/config/hooks.json` | `PreToolUse` via `aw-skills` | `~/.gemini/{antigravity,antigravity-cli,antigravity-ide}/brain/*/.system_generated/logs/transcript.jsonl` | `aw-memory doctor --harness antigravity` | Zero auto-MCP |
| `Grok Build / Cursor` | `~/.cursor/hooks.json` | `preToolUse` (`Shell`) | `not_measurable` (Cursor CLI JSONL omits token telemetry) | `aw-memory doctor --harness cursor` | Zero auto-MCP |
| `VS Code Copilot / Copilot CLI` | `~/.copilot/hooks/aw-hooks.json` | `preToolUse` | `~/.copilot/session-state/*/events.jsonl` | `aw-memory doctor --harness copilot` | Zero auto-MCP |
| `OpenCode` | `~/.config/opencode/plugins/aw-memory/` (v2 plugin) | `rtk.json` (`rtk rewrite`) | `~/.local/share/opencode/opencode.db` | `aw-memory doctor --harness opencode` | Zero auto-MCP |

### Worker Swarms

`aw-memory swarm` is handled by the workspace itself, not by the memory engine: it runs headless coding-app CLIs as a swarm, with each Wave-2 worker in its own worktree and a critic from another model family approving the exact commit that merges. Each worker's state is kept next to the branch's work threads, in `.aw/memory/cache/threads/<thread>/swarm-state.json`, and workers run with the memory hooks, the VM guard and rtk loaded like any other session. See [`aw-swarm.mjs`](../reference/scripts.md#aw-swarmmjs-aw-memory-swarm). While a swarm runs, `aw-memory board` serves a read-only live view of its workers and verdicts on `127.0.0.1`; `aw-memory swarm run` starts it and prints the address, and it exits on its own after 30 minutes with nothing to show.

## Current Limitations

These parts have only been tested with fakes, stubs, or fixtures. The real pilot (Phase 19 in the design plan) has only completed its setup step; its findings are fixed in Phase 20, and the full pilot is still to run.

- **The nightly schedule on a real machine.** The launchd agent, systemd timer, and crontab entry are tested against fake scheduler binaries. The launchd agent has been loaded and unloaded on a real Mac, but no nightly run has been observed, and systemd, cron, and a Mac reached only over SSH are unverified.
- **Live harness sessions.** Stage 1 contract tests pass (`1,452` mnema tests; `402` AW script tests pass plus `4` Windows-only `pwsh` skips on macOS). Stage 2 live CLI verification passed on `claude`, `agy`, `cursor-agent`, `copilot`, and `opencode` (Git auto-init, boot card injection, non-git `bootstrap-repo` directive, guard/RTK wiring, Stop/idle capture, and `token-bench` readers for Claude, Codex, Antigravity, Copilot, and OpenCode; Cursor CLI JSONL omits token telemetry). Codex user hooks in `~/.codex/hooks.json` pass all contract tests and await one-time user approval of modified hook definitions via `/hooks` (when `~/.codex/config.toml` `[hooks.state]` holds older `trusted_hash` entries) before Codex executes them live.
- **Real AI reviewers.** A signed-in Claude Code CLI has extracted and reviewed the doc facts of a small fixture project (about 49 s per extraction call and 8 s per review). The Codex CLI has not run for real, and cost and the confidence thresholds are not calibrated on a real project yet.
- **Embedding thresholds.** Similarity thresholds were set against the offline `local` provider and a stub, not tuned for Ollama, Voyage, or Qwen3-Embedding through LM Studio.
- **Commit noise.** Without an AI reviewer, commit candidates from the git hook can reach the digest. How noisy the digest gets over a working week is unmeasured.
- **Opt-in CI upkeep.** The GitHub Actions workflow has not been run in a real repository.
- **Platforms.** Hook commands need a POSIX shell (Git Bash or WSL on Windows). Native Windows has no scheduler support. `ai set-key` works on macOS only.

## Pages In This Section

- [Quickstart](./quickstart.mdx): scaffold a project, see boot and the guard, review, and close a session.
- [Adopting Project Memory](./project-memory-adoption.md): adopt a running project (plan, classes, import, review, measure), then move docs into memory in stages.
- [Design notes](./design/adoption-and-ranking.md): adoption and ranking contracts, and the [benchmark report](./design/adoption-benchmark-report.md).
- [Hooks And The Guard](./hooks-and-guard.md): what runs automatically at session start, before tools, at stop, and on commits, and how the guard decides.
- [MCP Server](./project-memory-mcp.md): optional manual setup for Claude Code, Codex, Antigravity, Grok Build / Cursor, Copilot, OpenCode, and other MCP clients (never auto-registered).
- [Maintenance](./project-memory-maintenance.md): automatic review, the digest, freshness, the health report, nightly upkeep, self-repair, compaction, and moving memory.
- [Which AI It Uses](./ai-providers.mdx): the reviewer and embeddings order, keys, and how to check what your machine resolves to.
- [Federation](./federation.md): share reviewed lessons between projects and search across them.
- [Troubleshooting](./troubleshooting.md): `doctor`, exit codes, busy locks, quarantine, and hooks that do not fire.
- Reference: the generated [CLI usage](../reference/generated/memory-cli.md) and [MCP tool list](../reference/generated/memory-mcp-tools.md).
