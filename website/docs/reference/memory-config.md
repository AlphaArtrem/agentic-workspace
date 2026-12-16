---
title: Memory configuration
description: Every file under .aw/memory/, every policy.yaml section with its keys, types, defaults, and validation rules, the user config file, and the environment variables project memory and the docs site read.
keywords: [policy.yaml, project memory, configuration, auto_review, freshness, upkeep, context, docs_access, semantic, sharing, retrieval, maintenance, config.json, environment variables, AW_MEMORY_DISCOVERY]
---

# Memory configuration

Project memory reads its settings from three places:

| Where | Scope | What it holds |
| --- | --- | --- |
| `.aw/memory/policy.yaml` | One project; usually committed | Guard rules and the optional sections for retrieval, semantic judgement, maintenance, sharing, auto-review, freshness, upkeep, doc import, and docs access. Never an API key. |
| `~/.aw-memory/config.json` | One machine's owner | Non-secret AI settings: provider pins, OpenAI-compatible endpoints, the Codex model. Never an API key. |
| `~/.aw-memory/projects.json` | One machine's owner | Registry of AW-memory project roots used by `aw-memory upkeep --all` and the global nightly schedule. Missing directories are pruned automatically. |
| Environment variables | One process | Overrides for the same AI settings, API keys, CLI locations, and switches for hooks and discovery. |

API keys come only from environment variables or, on macOS, the login Keychain. See [AI Providers](../project-memory/ai-providers.mdx).

The defaults on this page were read from `packages/mnema/lib/memory/policy.mjs` and the section modules beside it (`*-config.mjs`, `retrieval-adapters/config.mjs`, `ai-config.mjs`). `node --test scripts/sync-docs.test.mjs` compares every **Default** cell in the policy tables below with the values in that code, so a changed default fails CI until this page is updated. The policy reference in the catalog, [project-memory-policy](../catalog/references/workspace/project-memory-policy.md), explains the same fields with more examples.

## Files under `.aw/memory/`

`aw-memory init` (and `aw-memory scaffold`, which calls it) creates the ledger, inbox, schema lock, policy, and the `projections/` and `cache/` directories. Every other file appears when the command that owns it first runs.

Commit these so the team shares the memory:

| Path | What it is | Written by |
| --- | --- | --- |
| `events.jsonl` | The append-only ledger of accepted, rejected, superseded, and retired records, one JSON object per line. The source of truth; `record`, `close-session`, `attempt`, `stage`, and `handoff` write directly here as `status: "accepted"` (`accepted_by: "agent-direct"` for verified `record`/`close-session`) unless `--candidate` or `candidate: true` is passed. | `init`; `record`, `close-session`, `attempt`, `stage`, `handoff`, review, and share commands through the write layer |
| `inbox.jsonl` | Candidates (`status: "candidate"`) waiting for review, strictly from passive imports (`import docs`, `import claude-auto`, `import git`, `import scripts`), `Stop` / `SessionEnd` / `PreCompact` `auto_capture` hooks, `append --candidate`, or explicit `--candidate` / `candidate: true`. | `init`; importers, hooks, `--candidate` writes |
| `events.archive.jsonl` | Cold archive of pure importer `doc_fact` records purged by `compact --apply --purge-doc-facts` and old inactive (`superseded`, `rejected`, `retired`, expired) records moved out of `events.jsonl`. Hot records preserve lineage with `archived_supersedes` and archived records remain searchable via `search --historical` and `show <id>`. | `compact --apply`, `retention`, `ensureSsotMigration` |
| `freshness.jsonl` | Append-only log of evidence freshness checks. It never edits a record. | `freshness check` and `recheck`, `upkeep`, the post-commit hook |
| `schemas.lock.json` | Locks the event schema version (`project-memory.event.v1`) and records the creation time. | `init`, only when absent |
| `policy.yaml` | The project policy described below. | `init` and `scaffold`, only when absent; `ensureSsotMigration` / `policy upgrade` upgrade defaults idempotently |
| `doc-coverage.json` | Which docs were imported as facts: each doc's content hash, fact ids, and how far AI extraction got. `doc_import.upkeep` defaults to `false`, and `ensureSsotMigration` sets `"retired_from_loop": true` so boot cards no longer emit doc-coverage nags; retained only for explicit `import docs` runs. | `import docs`, `scaffold`, `ensureSsotMigration` |
| `reconcile-state.json` | What the live-state pass decided about each current-value fact, against a fingerprint of the text it was judged on, and the "current state" parts of the docs no accepted fact cites. Paths, headings, topics, line numbers, hashes, and verdict names only. | `reconcile`, `import docs`, `upkeep` |

Records written from a linked git worktree carry optional `origin_branch` and `origin_worktree` string fields (preserving `project-memory.event.v1` compatibility) so evidence verification, freshness checks, and boot cards remain branch-aware (`[branch: <name>] (branch only)` while unmerged) even after the worktree is removed.

Generated views, regenerated from the ledger. Commit them if you want them readable in the repository (the scheduled CI workflow commits all but the digest and report):

| Path | What it is | Written by |
| --- | --- | --- |
| `projections/boot-context.md`, `current-state.md`, `handoff.md`, `open-questions.md`, `scripts.md`, `session-checklist.md`, `stale-memory.md`, `traps.md`, `retired-superseded.md` | Readable views of accepted records. Capped projection files (`current-state.md`, `retired-superseded.md`, `traps.md`, `session-checklist.md`) stay at or under `64 KiB` (`PROJECTION_MAX_BYTES`), truncating cleanly with a pointer to `search`. | `scaffold`, `project docs`, `maintain`, `upkeep`, `compact --apply` |
| `projections/compacted-history.jsonl`, `compacted-history.md` | Summaries of old superseded, rejected, and expired records (`compacted-history.md` capped at `<= 64 KiB`). Never exported. | `compact`, `upkeep` |
| `projections/review-digest.md` | Escalated items and what auto-review did. | `review digest`, `upkeep` |
| `projections/report.html` | The HTML health report. | `report --html`, `upkeep` |
| `proposals/agent-instructions.patch.md`, `agent-instructions.json` | The proposed instruction patch for `AGENTS.md` and `CLAUDE.md`: the memory protocol section plus a diff replacing passages that load context from docs, and the file hashes `apply` checks. | `scaffold`, `instructions propose` |
| `proposals/backups/` | A copy of each instruction file as it was before `instructions apply` changed it. | `instructions apply` |

Local state in `cache/`. Never commit it: add `.aw/memory/cache/` (and `.aw/bin/`, the per-clone command shim) to `.gitignore`. The scaffold adds both to `.git/info/exclude` for its own clone and writes a `.gitignore` only in `create-new` mode when none exists.

| Path | What it is | Written by |
| --- | --- | --- |
| `cache/memory.sqlite` | The SQLite full-text index, rebuilt from the ledger. | `index rebuild`, searches, `upkeep` |
| `cache/memory.lock` | The memory lock every ledger, inbox, or freshness write holds. | the write layer |
| `cache/journal.json` | Write-ahead journal of a multi-file operation in progress. | the write layer |
| `cache/spool/` | Hook captures written while another process held the lock; the next lock holder drains them into the inbox. | hooks |
| `cache/quarantine/` | Bytes that self-repair removed: a `.data` file and a `.json` report each. Never deleted automatically. | self-repair |
| `cache/recovery.jsonl` | Log of every self-repair. | self-repair |
| `cache/hook-state.json`, `hook-state.lock` | Per-session hook capture state (including one-time shadowed-worktree notices) and its lock. | hooks |
| `cache/hook.log` | Hook errors, background-start notes, shadowed worktree store notices, and hooks skipped in a submodule. | hooks |
| `cache/schedule.log` | Legacy per-repo schedule log (the single global schedule logs to `~/.aw-memory/schedule/upkeep.log`, rotated past 256 KB). | legacy scheduled job |
| `cache/validated-snapshot.json` | The fingerprint of the ledger files and validator version from the last clean load, its validity flags, and the dispute map; a matching load skips re-validation. Disposable. |
| `cache/embeddings/<provider>.vec` and `<provider>.idx.json`, `embeddings/auto-provider.json`, `embeddings.lock` | Record and archive chunk vectors per provider (half-precision rows appended to `.vec`, older Float32 files read and converted by `embeddings warm`, keys and the archive map in the small index; an older `<provider>.json` cache is converted once on the next write or `embeddings warm`), the cached `auto` provider choice, and their lock. `embeddings warm` and upkeep delete another provider's cache that has not been touched for 14 days. | semantic search, `embeddings warm`, `upkeep` |
| `cache/corpus-records.bin`, `cache/ledger-records.bin` | The final annotated records of the corpus and ledger loads, with the ledger-file fingerprint and a hash of the memory source code; an unchanged store skips reading and annotating the JSONL. Rewritten when either changes; disposable. | every validated load (Phase 42.9) |
| `cache/lexical-store.bin` | Tokenized documents as ids into a shared vocabulary, keyed by a hash of each text; rows for text no record has any more are dropped once they outnumber the live rows; disposable, rebuilt when the lexical code changes or the file is corrupt. Guarded by `lexical-store.lock`. | `search` (Phase 42.7) |
| `cache/rerank-cache.json`, `rerank-cache.lock` | Rerank rankings already paid for (keyed by hashes, no memory text) and per-UTC-day counters of calls, cache hits, searches skipped as confident and failures. | `search`, `boot --task`, `ai status` |
| `cache/auto-review.lock` | Keeps two auto-review runs from overlapping. | `review auto`, hooks |
| `cache/upkeep.lock`, `upkeep-last.json` | The upkeep lock and the last run's record (times, per-step results, `needs_review`). | `upkeep` |
| `cache/archive-index.json` | Byte-offset lookup index (`mnema.cold-archive-index.v1`) for `events.archive.jsonl`, enabling `show <id>` without scanning the cold archive (separate from `cache/archive-index.jsonl`, which caches `archive`-class doc chunks). | `compact --apply`, `retention` |
| `cache/ssot-migration.json` | Idempotent SSOT migration state (`mnema.ssot-migration.v1`: `step_sync_done`, `step_compact_done`, `migrated_at`, `compact_at`, `compact_spawned_at`). | `SessionStart`, MCP `mnema_boot`/`mnema_status`, `upkeep --all` |
| `cache/instructions-pre-ssot-<ts>/` | Timestamped backup of legacy `AGENTS.md` and `CLAUDE.md` files written before `ensureSsotMigration` upgrades their instruction protocol or context-loading passages. | `ensureSsotMigration` |

A transfer bundle (`aw-memory export <dir>`) contains `events.jsonl`, `inbox.jsonl`, `freshness.jsonl` when present, `policy.yaml`, `schemas.lock.json`, and a `manifest.json` with sha256 checksums. It never contains the cache or projections.

Outside `.aw/memory/`, the scaffold and `aw-memory hooks install` write harness and Git hooks (`.claude/settings.json`, `.codex/hooks.json`, `.git/hooks/post-commit`, and optionally `pre-commit`) and the command shim `.aw/bin/aw-memory`, `init` and `SessionStart` register the project in `~/.aw-memory/projects.json`, and `schedule install` (including `--global` in the workspace installers) writes a single machine-wide launchd agent (`com.aw-memory.upkeep`), systemd timer (`aw-memory-upkeep`), crontab line (`# aw-memory-upkeep`), or Windows Task Scheduler entry (`AW Memory Upkeep`), or with `--ci github` a per-repo GitHub Actions workflow. See [Hooks And The Guard](../project-memory/hooks-and-guard.md) and [Maintenance](../project-memory/project-memory-maintenance.md).

### The shared store

Sharing uses its own directory, never a project's `.aw/memory/`: `sharing.store`, the `--store` flag, or by default `.aw/shared-memory/` in the workspace clone (gitignored there). It holds `shared-events.jsonl` (reviewed lessons), `shared-inbox.jsonl` (candidates), and `.aw-state/` (its lock, journal, spool, quarantine, and recovery log). See [Federation](../project-memory/federation.md).

## `policy.yaml` format

- The file holds **one JSON object**. JSON is a subset of YAML 1.2, so the `.yaml` name stays valid, and the tooling parses it with `JSON.parse` and no dependency. YAML block syntax such as `mode: warn-only` is rejected with `policy.parse` and a line and column.
- Only **full-line** `#` comments are allowed on top of the JSON.
- A **missing** file, or one with only comments and blank lines, means the default policy.
- An **invalid** file is always an error, never a silent fallback: `guard`, `boot`, `search`, `tool find`, and `validate` exit 1 with diagnostics.
- **Unknown fields are errors** at every level, so a typo such as `blocked_command` cannot quietly turn a rule off.
- The whole policy goes through the same secret checks as memory records (`redaction.*`), and fields whose names look like credentials are refused in endpoints.
- Every optional section is validated and filled in on its own. Leaving a section out means all of its defaults apply.

Check a policy with `aw-memory validate` (or `aw-memory doctor`). Diagnostics name the JSON path, for example `.aw/memory/policy.yaml:$.auto_review.limit must be an integer from 1 to 500`. The codes are `policy.parse`, `policy.version`, `policy.type`, `policy.enum`, `policy.range`, `policy.required`, `policy.duplicate`, `policy.pattern`, `policy.command`, `policy.model`, `policy.base_url`, `policy.unknown_field`, and `policy.too_many`.

### What `init` and `scaffold` write

`aw-memory init` writes `defaultPolicy()` (`freshness.enabled: true`, `upkeep.catch_up_hours: 36`, `context.docs_access: "block"`, `context.product_docs: []`, omitting `doc_sync_mode`) with explanatory comments; `aw-memory policy upgrade` (and `SessionStart` fail-open) adds any missing `context`, `upkeep`, and `freshness` sections to existing policies without overwriting existing settings, while `ensureSsotMigration` upgrades legacy `warn` settings to `block`, writes `"doc_sync_mode": "explicit-only"`, sets `doc_import.upkeep: false` when present, and appends `detectBuiltDocSurfaces` globs into `context.product_docs`. `aw-memory scaffold` writes the same policy with `context.docs_access: "block"` and `context.product_docs: []` (hooks run `detectBuiltDocSurfaces` dynamically at runtime), the chosen `--guard-mode` and `--human-only` commands, plus these sections:

```json
{
  "retrieval": {
    "adapters": {
      "embeddings": {
        "enabled": true,
        "provider": "auto"
      }
    }
  },
  "auto_review": {
    "trigger": [
      "session-end",
      "post-commit"
    ],
    "ai": {
      "provider": "auto"
    }
  },
  "freshness": {
    "trigger": [
      "post-commit"
    ],
    "auto_recheck": true
  },
  "upkeep": {
    "catch_up_hours": 36
  },
  "context": {
    "docs_access": "block",
    "human_docs": [
      "docs/**"
    ]
  }
}
```

So a scaffolded project gets semantic search with the best embeddings provider available, auto-review from hooks with the machine's AI reviewer, freshness checks after each commit, upkeep catch-up at session start, and symmetric `docs_access: "block"` enforcement when an agent attempts to read or edit an internal human doc the user did not ask for (`context.human_docs` also lists any root handoff, tracker, or traps file the scaffold found; `context.product_docs` starts at `[]` in `defaultPolicy()`/`scaffold` while hooks run `detectBuiltDocSurfaces` dynamically, and `ensureSsotMigration` persists detected globs into `context.product_docs`). Under the default policy, `freshness.enabled` (`true`), `upkeep.catch_up_hours` (`36`), `context.docs_access` (`"block"`), `context.product_docs` (`[]`), `doc_import.upkeep` (`false`), embeddings (`auto`), and `auto_review` (`session-end`, `post-commit`, AI provider `auto`) are already set, while `doc_sync_mode` stays omitted until configured or written (`"explicit-only"`) by `ensureSsotMigration`, and `freshness.trigger` (`post-commit`) and `freshness.auto_recheck` start off until configured or scaffolded.

## Top-level keys

In this table and the section tables below, a key is relative to the section in the heading above it: `limit` under `auto_review` is `auto_review.limit` in the file, and `enabled` under `retrieval.adapters.embeddings` is `retrieval.adapters.embeddings.enabled`.

| Key | Type | Default | Validation and meaning |
| --- | --- | --- | --- |
| `version` | integer | `1` | Required. Must be `1`. |
| `mode` | string | `warn-only` | `warn-only` reports every `block` as `warn`; `block-capable` lets blocks stand. |
| `doc_sync_mode` | string | `explicit-only` | `explicit-only` or `auto`. Omitted by `defaultPolicy()`/`scaffold` until written (`"explicit-only"`) by `ensureSsotMigration` or configured explicitly. `Stop` `planDocUpdate` is retired unconditionally; `upkeep` (`doc-blocks`) still refreshes existing `aw-memory:`/`mnema:` marker blocks. |
| `human_only_commands` | string[] | `[]` | Command patterns that return `needs_human`. At most 200 entries, each a non-empty single line of at most 300 characters, no duplicates. A pattern matches a command prefix ending on a word boundary; `*` matches any text. |
| `blocked_commands` | string[] | `[]` | Command patterns that return `block` (`warn` in `warn-only` mode). Same limits. |
| `domains` | object[] | `[]` | Named high-risk areas; see [`domains`](#domains). |

The outcome for each kind of matching record is set in [`record_outcomes`](#record_outcomes).

### `record_outcomes`

The outcome when an accepted (or retired) record of each rule matches the action. Outcomes, in increasing severity: `allow`, `warn`, `needs_review`, `needs_human`, `block`. Omitted rules keep their defaults.

| Key | Type | Default | Validation and meaning |
| --- | --- | --- | --- |
| `retired_script` | outcome | `warn` | A retired `script` or `workflow` record names the command, script, or path. |
| `trap` | outcome | `warn` | An accepted `trap` record matches. |
| `failure` | outcome | `warn` | An accepted `failure` record matches, unless the caller passes a changed `--precondition`. |
| `invariant` | outcome | `warn` | An accepted `invariant` record matches. |
| `open_question` | outcome | `needs_review` | An accepted, still open question matches. |
| `operator_action` | outcome | `needs_human` | An accepted `operator_action` record matches. |

### `domains`

Each entry of the `domains` array:

| Key | Type | Validation and meaning |
| --- | --- | --- |
| `name` | string | Required. Lowercase letters, digits, and hyphens, starting with a letter or digit (`live-data`). Unique in the policy. |
| `outcome` | string | Required. `warn`, `needs_review`, `needs_human`, or `block`. |
| `reason` | string | Required. Non-empty, at most 500 characters; shown in guard output. |
| `commands` | string[] | Command patterns, with the same limits as `blocked_commands`. |
| `paths` | string[] | Path globs: `**` crosses directories, `*` and `?` stay in one, and a pattern also covers everything under it. |
| `tags` | string[] | Tags the caller passes with `--tag`; lowercase with hyphens. |

A domain must list at least one entry in `commands`, `paths`, or `tags`. The matching rules are in [Hooks And The Guard](../project-memory/hooks-and-guard.md#pre-action-guard).

## `retrieval`

Optional ranking adapters for `boot`, `search`, and `tool find`. The lexical SQLite adapter always runs with weight 1; filters on status, type, and validity run before any adapter, so an adapter can reorder eligible records but never add ineligible ones. `--adapters <names|none>` overrides the enabled flags for one call.

The lexical adapter scores with BM25F and has no settings. A term is worth its rarity in the records being ranked, so an identifier decides the answer and ordinary words do not; each field's term counts are divided by that field's length, so a short exact fact beats a long loosely related one; the subject and tags weigh more than the statement, and the statement more than an evidence quote; query words next to each other in the record add a bonus. Identifiers are split at `camelCase`, `snake_case`, hyphens, dots, and slashes and are searchable whole or by part, and word forms fold together (`migrating`, `migrations`, `migrate`). A retired record scores half, so it is returned as the warning it is and never above the current tool.

| Key | Type | Default | Validation and meaning |
| --- | --- | --- | --- |
| `rrf_k` | integer | `60` | Reciprocal rank fusion constant, 1 to 1000. |
| `lexical_index` | boolean | `false` | Build and query the SQLite FTS5 file `cache/memory.sqlite` as a cross-check of the lexical ranking. Off, search ranks in memory only (the answer is the same), never creates the file, and upkeep deletes an existing one. `aw-memory index rebuild` still builds it on demand. |

### `retrieval.currency`

Score multipliers that order search and task-boot answers by what is true now, applied to the fused score of a pool of five times the limit before the limit is cut ([How Search Orders Answers](../project-memory/memory-and-docs.md#how-search-orders-answers)). Each is a number from 0.1 to 3. They apply in full to a question about the present, at half strength (`1 + (m − 1) / 2`) to a question with no time in it, and not at all to a question about the past, except `inventory`, which applies in full to both a present and a neutral question. They stack.

| Key | Type | Default | Validation and meaning |
| --- | --- | --- | --- |
| `trusted` | number | `1.3` | A fact read from a current trusted live-state section. |
| `era` | number | `0.6` | An era fact: it has an `as_of`, or its subject or a quoted row names a day. Not applied to a trusted fact. |
| `dated_row_only` | number | `0.7` | Every evidence quote opens with a date and the record has no `as_of`. |
| `archive` | number | `0.5` | An archive chunk. |
| `plan` | number | `0.5` | A plan whose results are also candidates: a record whose doc title reads as a plan (pre-registration, pre-registered, proposal, plan) while a record from another doc whose title reads as its result (results, verdict, findings, outcome, PASS, FAIL) on the same topic is in the pool. Same topic means the two titles share an identifier with a letter and a digit (`F5`, `S2`) or at least two words of four letters or more. Applies in full to every question, past ones included (it is not about time), except one that asks for the plan (plan, planned, proposal, pre-registered). |
| `inventory` | number | `0.6` | Imported inventory: a `script` record created by the scripts importer (not retired), an `artifact` record created by the git importer with no other evidence, an archived chunk of a code file (`run.sh.txt`, `eval.py`) or shell command snippet, or an archived `files`/`artifacts` section chunk. Applies in full to a present or neutral question, not at half strength, and not to a past one. Not applied when the question names a path, file, file/output request, `run <script>`, or (commit records) contains "commit". Hand-recorded records are never demoted. |
| `open_question` | number | `0.5` | Unresolved `open_question` records step back so they do not crowd out accepted decisions or results unless the query asks for open questions, unknowns, blockers, or pending TODOs. Applies at full strength. |

### `retrieval.diversity`

The last step before the limit, for `search` and task `boot`: a result that only repeats the top is moved below the limit, never dropped, and `--explain` names each one.

| Key | Type | Default | Validation and meaning |
| --- | --- | --- | --- |
| `per_source` | integer | `3` | Most results from one source file (an archive chunk's doc, else the first evidence path) in the first `limit` positions, 1 to 10. A large value effectively turns the cap off. A cap of 2 cost as many answers as it gained on a measured question set, because a results doc often needs its third chunk. |
| `same_lines` | boolean | `true` | A result citing the same lines of a file as a result above it, or lines within 2 of them, moves below the limit. Results without a line reference are never collapsed. |

### `retrieval.adapters.embeddings`

The semantic ranking adapter. Its provider also serves `semantic`.

| Key | Type | Default | Validation and meaning |
| --- | --- | --- | --- |
| `enabled` | boolean | `true` | Turns on semantic ranking (and, with `semantic`, meaning-based judgement). |
| `provider` | string | `auto` | `auto`, `local` (built in, offline), `command`, `openai`, `lmstudio`, `ollama`, or `voyage`. `auto` picks the owner's endpoint, then LM Studio, then Ollama, then Voyage, then `local`. |
| `command` | argv or null | `null` | Required when `provider` is `command` and allowed only then. 1 to 20 single-line strings of at most 300 characters, run without a shell. |
| `model` | string or null | `null` | Single line, at most 200 characters. Not allowed with `auto` or `local`. Required with `base_url` for `openai`. Changing it invalidates the vector cache. |
| `base_url` | string or null | `null` | Only for `openai` and `lmstudio`. An http(s) URL of at most 500 characters with no credentials, query, or fragment. |
| `timeout_ms` | integer or null | `null` | Per-request timeout, 100 to 120000. Unset means 60000 for a local server (`lmstudio`, `ollama`, and `openai` on a loopback address, where a model can take many seconds for a batch of long texts) and 10000 for a remote provider (`voyage`, `openai` on another host) and for `command`. Raise it when `embeddings warm` reports "request timed out". |
| `batch_size` | integer | `64` | Most texts per HTTP request, 1 to 1000. |
| `batch_max_chars` | integer | `16000` | Most characters per HTTP request (the texts together), 1000 to 200000; a request also stops at `batch_size` texts, whichever comes first, and a single text over the cap is sent alone. A long record or archive chunk makes a batch heavy to embed, so lower this (or `batch_size`) when a local model times out. |
| `max_retries` | integer | `2` | 0 to 5. |
| `weight` | number | `0.5` | Fusion weight, above 0 and at most 1. |
| `min_score` | number | `0.2` | Cosine similarity below this is not a hit, 0 to 1. |
| `archive` | boolean | `true` | Embed archive chunks too. `embeddings warm` embeds every chunk of the archive index (reported as "N archive chunk(s)") and prunes the vectors of removed chunks; search scores a chunk from its cached vector only, so an unwarmed chunk is ranked by words alone. `false` keeps chunks out of the embedding list and drops their cached vectors on the next warm. |

### `retrieval.adapters.code-graph`

Ranking by paths and symbols named in statements and evidence.

| Key | Type | Default | Validation and meaning |
| --- | --- | --- | --- |
| `enabled` | boolean | `false` | Turns on this adapter. |
| `files` | string | `records` | `records`, or `git` to also resolve query words against `git ls-files`. |
| `command` | argv or null | `null` | Optional command that reads `{"query"}` and prints `{"files", "symbols"}`. Same argv limits. |
| `timeout_ms` | integer | `10000` | 100 to 120000. |
| `weight` | number | `0.5` | Above 0 and at most 1. |

### `retrieval.rerank`

An optional relevance judgement from a model on the top candidates of `search` and `boot --task`, folded into the fused score before the currency multipliers ([Optional rerank](../project-memory/memory-and-docs.md#how-search-orders-answers)). It is not an adapter, so `--adapters` does not change it; `--no-rerank` (CLI) and `no_rerank` (MCP) turn it off for one call. It never runs in a hook, the guard, reconcile, review, `tool find`, or any cache-only path. A failure leaves the order unchanged with a note, and two failures in a row skip it for 60 seconds. `when`, `cache_days` and `max_calls_per_day` spend calls only where they help, for every provider ([Use the Claude CLI as the reranker](../project-memory/memory-and-docs.md#how-search-orders-answers)).

| Key | Type | Default | Validation and meaning |
| --- | --- | --- | --- |
| `enabled` | boolean | `false` | Turns the rerank on. |
| `provider` | string | `auto-local` | `auto-local` finds a loopback LM Studio (port 1234) or Ollama (port 11434, or `OLLAMA_HOST` when it is a loopback address) and uses the first model it lists that is not an embedding or reranker model; it never contacts another machine and is skipped when `AW_MEMORY_DISCOVERY=off`. `openai-compatible` calls `POST <base_url>/chat/completions`. `command` runs `command`. `ai` asks the project's own AI reviewer (`auto_review.ai`: the Claude Code or Codex CLI on the owner's login, an OpenAI-compatible endpoint, ...), so it shares the reviewer's provider choice, quota protection and fallback; with it `top_n` defaults to 40, item text is cut at 220 characters, and the model is asked for at most the best 5 item numbers. |
| `base_url` | string or null | `null` | Only for `openai-compatible`: an http(s) URL of at most 500 characters with no credentials, query, or fragment; requires `model`. When unset, `openai-compatible` uses the owner's AI endpoint (`AW_MEMORY_AI_BASE_URL` or the user config). A key goes only to an origin the owner chose and never over plain http to another host, and is never logged. |
| `model` | string or null | `null` | Single line, at most 200 characters. For `auto-local`, the model to use instead of the first chat model listed. For `ai`, the model for this call in place of the reviewer's configured one (for example `opus`); `null` uses the reviewer's model. Not used with `command`. |
| `top_n` | integer | `20` | How many of the top candidates are sent to the model, 5 to 50 (40 with `provider: "ai"` when unset). Records beyond it keep their fused score. |
| `timeout_ms` | integer or null | `null` | Time limit for the whole call (the command included), 1000 to 300000. Unset resolves to 120000 for `provider: "ai"` (a CLI model session is slow, and a call that times out still spends credit) and 20000 for the other providers. |
| `weight` | number | `2` | The boost is `weight / (rrf_k + position)`, added to a candidate's fused score; 0.1 to 10. A larger weight lets the model move a record further against the fused order. |
| `command` | argv or null | `null` | Required when `provider` is `command` and allowed only then. 1 to 20 single-line strings of at most 300 characters, run without a shell in the project root. It reads `{"version":1,"query","items":[{"n","id","text"}]}` on stdin and writes `{"ranking":[n,...]}`. |
| `when` | string | `ambiguous` | `ambiguous` skips the call when the results are already clear: fewer than 4 candidates, the question names an exact id (`mem_...`) or a file path, the fused #1 scores at least 1.5 times the #2, or the fused #1 is also #1 in every adapter that returned results (at least two). `always` never skips. `--explain` shows the reason either way. |
| `cache_days` | integer | `30` | Days a ranking is reused for the same question over the same candidates (same ids and same subject and statement text); 0 to 365. `0` turns the cache off. The cache is `.aw/memory/cache/rerank-cache.json`, at most 2000 rankings, oldest dropped first. |
| `max_calls_per_day` | integer | `40` | Real provider calls per UTC day, 0 to 1000. At the limit the search runs without a rerank and says `rerank: daily cap reached (N)`; a cached ranking still applies. `0` never calls (cache only). Cache hits, skipped searches and unavailable-provider answers do not count. |

## `semantic`

Meaning-based judgement: near-duplicate merges, semantic conflicts, path-less guard warnings, answered-question and paraphrased-drift suggestions, and AI-confirmed question closing. It runs only when `retrieval.adapters.embeddings.enabled` is true and uses that provider.

| Key | Type | Default | Validation and meaning |
| --- | --- | --- | --- |
| `enabled` | boolean | `true` | `false` turns every semantic step off and keeps semantic search. |
| `duplicate_threshold` | number or null | `null` | Cosine for a near-duplicate, 0.1 to 1. `null` uses the provider default: 0.92, or 0.9 for `local`. |
| `conflict_threshold` | number or null | `null` | Subject cosine for a possible conflict. `null`: 0.85, or 0.75 for `local`. |
| `suggest_threshold` | number or null | `null` | Cosine for suggestions and for picking questions to close. `null`: 0.6, or 0.45 for `local`. |
| `guard_threshold` | number or null | `null` | Cosine for a path-less guard warning. `null`: 0.62, or 0.5 for `local`. |
| `lexical_agreement` | number | `0.5` | Stemmed-word Jaccard a near-duplicate needs to merge without an AI reviewer, 0 to 1. |
| `guard_top_k` | integer | `3` | Most semantic guard warnings per action, 1 to 10. |
| `guard_budget_ms` | integer | `150` | Time budget of the semantic step in the pre-tool-use hook, 10 to 2000. Over budget it is skipped. |
| `guard_ai_confirm` | boolean | `false` | Ask the AI reviewer to confirm guard matches (CLI and MCP only, never in the hook). |
| `suggest_ai_confirm` | boolean | `false` | Ask the AI reviewer to confirm suggestions; rejected ones are dropped. |
| `close_questions` | boolean | `true` | Let auto-review close an open question the AI reviewer confirms answered. |
| `close_min_confidence` | number | `0.9` | Confidence needed to close a question, 0.5 to 1. |
| `max_ai_checks` | integer | `10` | AI judge calls per run, 0 to 50. |

## `maintenance`

The doc set and age thresholds for `report`, `maintain`, and `compact`.

| Key | Type | Default | Validation and meaning |
| --- | --- | --- | --- |
| `docs` | string[] or null | `null` | `null` means `README.md`, `AGENTS.md`, `CLAUDE.md`, and `docs/` when present. Otherwise a non-empty list of at most 50 doc files or directories relative to the project root, each a single line of at most 500 characters, no duplicates. Listed paths must exist and stay inside the project. |
| `candidate_age_days` | integer | `14` | Candidates at least this old are reported as aging, 1 to 3650. |
| `open_question_age_days` | integer | `30` | Accepted open questions open at least this long are reported as aging, 1 to 3650. |
| `compact_after_days` | integer | `180` | Superseded, rejected, and expired records inactive this long are compaction candidates, 1 to 3650. |

## `sharing`

Shared memory and federated search. Everything is off by default.

| Key | Type | Default | Validation and meaning |
| --- | --- | --- | --- |
| `enabled` | boolean | `false` | Lets this project propose lessons with `aw-memory share propose`. |
| `types` | string[] | `[]` | Record types that may be proposed: `decision`, `trap`, `failure`, `invariant`, `script`, `workflow`, `result`. No duplicates. |
| `project_label` | string or null | `null` | Label shown in provenance; lowercase with hyphens, at most 64 characters. `null` uses `project-<hash>` of the project path. |
| `store` | string or null | `null` | Shared store directory relative to the project root, a single line of at most 500 characters. `null` uses `.aw/shared-memory/` in the workspace clone. |
| `private_terms` | string[] | `[]` | Extra words that identify the project (codenames, customer or host names), matched as whole words ignoring case. At most 200, each 2 to 100 characters; case-insensitive duplicates are errors. |
| `federated_projects` | object[] | `[]` | Other projects `search --federated` may read: at most 20 `{"name", "root"}` objects. `name` is lowercase with hyphens, at most 64 characters, and unique; `root` is a single-line path of at most 500 characters. |

## `auto_review`

The automatic reviewer (`aw-memory review auto`) and the hooks that start it. Setting `trigger` to `[]` disables hook-started runs and setting `auto_review.ai.provider` to `none` disables AI review; a manual `review auto` still runs the machine stages.

| Key | Type | Default | Validation and meaning |
| --- | --- | --- | --- |
| `trigger` | string[] | `["session-end", "post-commit"]` | Hook events that start a background run: `session-end` (Stop and SessionEnd) and `post-commit`. No duplicates. |
| `low_risk_types` | string[] | `["script", "workflow", "result", "experiment", "failure"]` | Types that may be accepted on machine verification alone. Any record type except `decision`, `invariant`, `operator_action`, and `supersession`, which are always high risk. |
| `low_risk_commit_artifacts` | boolean | `true` | Treat commit artifacts from the git importer as low risk once their commit evidence is machine-verified. |
| `min_confidence` | number | `0.8` | Confidence the semantic near-duplicate check needs to merge a candidate, and the fallback floor elsewhere, 0.5 to 1. |
| `high_risk_min_confidence` | number | `0.7` | Confidence a supporting verdict needs to accept a high-risk item when some of its evidence could not be machine-verified, 0.5 to 1. |
| `verified_evidence_min_confidence` | number | `0.6` | The same floor when every evidence entry was machine-verified, 0.5 to 1. `contradicts` and `insufficient` still escalate at any confidence. |
| `allow_auto_block` | boolean | `false` | When false, the guard caps every record accepted by reviewer `auto` at `warn`. |
| `limit` | integer | `25` | Candidates per run on the reviewed path, 1 to 500. It does not limit the deterministic path (see `free_limit`). |
| `free_limit` | integer | `500` | Most candidates one run decides on the deterministic path, 1 to 5000: a quote that is gone (reject), an exact duplicate (merge), a trusted live-state section (accept), and imported inventory. They cost no reviewer call, so neither `limit` nor the AI budget applies; this bounds a run on a very large inbox. The run's time box still applies. |
| `min_interval_minutes` | integer | `10` | A hook-started background run is skipped when one started less than this many minutes ago, 0 to 1440; 0 turns the debounce off. Hooks also skip a run when nothing it depends on (inbox, policy, AI provider health) changed since the last one, or when the AI provider is down and the deterministic checks already ran; each skip is one line in `hook.log`. |
| `timeout_ms` | integer | `120000` | Time box of a background run, 1000 to 600000. |
| `in_session_review` | boolean | `true` | At Stop, ask the working agent once per session to review low-risk candidates that escalated only because no AI reviewer answered. |
| `in_session_limit` | integer | `5` | Most candidates offered in one in-session review, 1 to 20. |
| `inventory_without_ai` | boolean | `true` | Accept low-risk imported inventory (script inventory and commit artifacts from the importers, not marked retired) on machine-verified evidence alone, without a reviewer call. |
| `verbatim_without_ai` | boolean | `true` | Accept a low-risk fact the doc importer's rule pass read (never an AI-extracted one, never a high-risk type or one that would gate the guard or supersede accepted memory) on machine-verified evidence when its statement equals or is contained in the cited lines (Markdown markers, bullets, pipes, whitespace and case ignored), with reason `verbatim_rule_fact` and no reviewer call. `false` sends them to the reviewer. |

### `auto_review.priority`

The order candidates are reviewed in, so a large imported inventory never starves the facts that matter. The queue is never oldest-first.

Precedence, highest first:

1. A candidate that retires or contradicts an accepted record, because until it is reviewed the record it corrects is still served as current.
2. A trusted live-state fact (a `trusted` stamp) or a candidate tagged `live`. This rank applies whatever `types` says.
3. The `types` tiers.
4. The `sources` order within a tier.
5. The source doc's recency, newest first: the last git commit time of the cited file, else its file mtime (a candidate that cites no file uses `created_at`). Then `created_at` newest first, then id.

A configured `types` table is respected as written; ranks 1, 2, and 5 are fixed and apply on top of it.

| Key | Type | Default | Validation and meaning |
| --- | --- | --- | --- |
| `types` | string[][] | `[["operator_action", "trap", "invariant"], ["decision"], ["failure"], ["open_question", "result", "experiment"], ["script", "workflow", "artifact", "supersession"]]` | Tiers of record types, most valuable first. A type in no tier comes last. Each type at most once. |
| `sources` | string[] | `["recorded", "docs", "sessions", "commits", "tests", "scripts", "other"]` | Order within a tier by where the candidate came from: recorded by an agent or human, doc facts, session captures, commits, test output, script inventory. Then the newest source doc first (see above). |

### `auto_review.ai`

The optional AI reviewer, also used by the freshness recheck and semantic confirmation.

| Key | Type | Default | Validation and meaning |
| --- | --- | --- | --- |
| `provider` | string | `auto` | `none`, `auto`, `openai`, `claude-cli`, `codex-cli`, `anthropic`, or `command`. `none` in the policy is final; with `auto` the owner may pin a provider. |
| `model` | string | `haiku` | Model for low-risk items with `claude-cli` and `anthropic` (`anthropic` maps `haiku` to `claude-haiku-4-5-20251001`). Letters, digits, and `. _ : @ / -`, at most 200 characters. |
| `escalation_model` | string | `opus` | Model for high-risk items and confirmations with `claude-cli` and `anthropic` (`anthropic` maps `opus` to `claude-opus-4-6`). Same pattern. |
| `endpoint` | object or null | `null` | An OpenAI-compatible chat endpoint `{"base_url", "model", "escalation_model"}`. `base_url` and `model` are required together; credential-like field names are refused. A project-named endpoint only gets its provider's well-known key. |
| `command` | argv or null | `null` | Required when `provider` is `command` and allowed only then. 1 to 20 single-line strings, run without a shell. |
| `timeout_ms` | integer | `30000` | Per-call timeout, 1000 to 300000. |
| `cli_timeout_ms` | integer | `120000` | Per-call timeout for a headless `claude-cli` or `codex-cli` review, 10000 to 600000. |
| `max_reviews_per_run` | integer | `10` | Reviewer calls per run, 1 to 500. A batched call counts once. Upkeep shares one budget between recheck and auto-review. |
| `batch_size` | integer | `25` | Candidates of one doc that one reviewer call judges together, packed in line order, 1 to 50. `1` reviews one candidate per call. See [Automatic Review](../project-memory/project-memory-maintenance.md#automatic-review). |
| `batch_max_chars` | integer | `24000` | Most characters of document text one batched call carries (the cited ranges plus context, merged), 2000 to 100000. A batch that would outgrow it is split. |
| `concurrency` | integer | `3` | Reviewer calls (batches, and the one-by-one calls a batch falls back to) that may be in flight at once, 1 to 8. Results are still applied one at a time in queue order, and `max_reviews_per_run` and the run's time box hold with calls in flight. `1` runs them one after another. Each call counts against the provider's short-term quota, so lower it on a small plan. |
| `max_retries` | integer | `2` | Retries for retryable statuses and network errors, 0 to 5. |
| `max_response_bytes` | integer | `65536` | Response size cap, 1024 to 1048576; a larger answer escalates. |
| `max_evidence_chars` | integer | `8000` | Evidence excerpt characters sent after redaction, 500 to 50000. |
| `cooldown_minutes` | integer | `60` | How long a provider that is out of quota or logged out is left alone, 1 to 1440, when its error names no reset time. A reset time in the error ("try again in 2 hours", a timestamp, "resets 3pm") is used instead. A provider whose CLI only keeps exiting non-zero is left alone for 15 minutes after two failing calls in a row. See [When a provider runs out](../project-memory/ai-providers.mdx#when-a-provider-runs-out). |

## `freshness`

Evidence freshness checks and automatic recheck. The recheck uses the reviewer settings and risk tiers from `auto_review`.

| Key | Type | Default | Validation and meaning |
| --- | --- | --- | --- |
| `enabled` | boolean | `true` | When false, `freshness check` and `recheck` do nothing, `maintain` skips the step, and no hook starts a check. |
| `trigger` | string[] | `[]` | `post-commit`: the git post-commit hook starts a background check of records citing changed paths. |
| `auto_recheck` | boolean | `false` | Recheck flagged records in the same background run. |
| `max_age_days` | integer | `90` | A full check re-verifies a record whose last verification is older than this, 1 to 3650. |
| `limit` | integer | `50` | Records per recheck run, 1 to 500. |
| `timeout_ms` | integer | `60000` | Time box of a background run, 1000 to 600000. |

## `upkeep`

The nightly `aw-memory upkeep` job and its session-start catch-up.

| Key | Type | Default | Validation and meaning |
| --- | --- | --- | --- |
| `enabled` | boolean | `true` | When false, `upkeep` does nothing and exits 0, `schedule install` installs nothing, and no catch-up starts. |
| `time` | string or null | `null` | Local 24-hour `HH:MM` written into the schedule by `schedule install` (for `--ci github`, `null` derives a fixed time between 02:00 and 04:59 from the project path; the global local schedule defaults to `03:15`). Re-run `schedule install` after changing it. |
| `time_budget_s` | integer | `600` | Seconds for the slow steps (freshness, doc-import, auto-review), 30 to 3600; the last 10% (5 to 60 s) is kept for embeddings. `--time-budget` overrides it for one run. |
| `catch_up_hours` | integer | `36` | Above 0 (at most 720), the session-start hook starts a background run when the last one is older than this. `0` turns catch-up off. |
| `steps` | string[] | `["freshness", "doc-import", "auto-review", "embeddings", "index", "projections", "doc-blocks", "docs-drift", "compaction", "retention", "digest", "report"]` | Which steps run; they always run in this order. Validation always runs and cannot be listed (`validate` is an error). No duplicates. `doc-import` runs only when `doc_import.upkeep` is `true`; `doc-blocks` refreshes only files that already carry `aw-memory:` or `mnema:` markers. |

## `doc_import`

How `aw-memory import docs`, the scaffold, and upkeep turn docs into facts.

| Key | Type | Default | Validation and meaning |
| --- | --- | --- | --- |
| `upkeep` | boolean | `false` | When `false` (memory SSOT default), `upkeep` skips the `doc-import` step instead of re-importing docs nightly (`ensureSsotMigration` sets `false`). Set `true` only to resume incomplete `import docs` runs during upkeep. |
| `mode` | string | `facts` | `facts`: typed facts citing lines with a verbatim quote. `placeholder`: the old one artifact per file. |
| `ai` | string | `auto` | `auto` adds AI extraction through the `auto_review.ai` provider when one is available; `off` uses the rules only. |
| `heading_hints` | object[] | `[]` | Up to 50 `{"pattern", "type"}`: facts under a heading containing `pattern` (1 to 60 characters, any case) get `type`. Checked before the built-in hints. |
| `max_facts_per_doc` | integer | `80` | Rule facts per doc, 1 to 500. The cap actually used scales with the doc: `min(500, max(max_facts_per_doc, ceil(lines / 25)))`, so a long doc keeps one fact per 25 lines. A doc that still has more is reported as `truncated at line L (cap C)` and stays incomplete until the next import. A data table counts as one fact. |
| `max_docs_per_run` | integer | `100` | Docs extracted per run, 1 to 1000; the rest wait for the next run. |
| `max_ai_calls_per_run` | integer | `20` | AI extraction calls per run, 1 to 500. |
| `max_chunk_chars` | integer | `6000` | Characters of doc text per AI call, 1000 to 30000. Sections are packed up to this size. |
| `max_chunks_per_doc` | integer | `40` | AI calls per doc per run, 1 to 500. |
| `max_new_docs` | integer | `50` | Docs memory has never seen that one run may take on, 1 to 2000. Over it the run stops with an error naming the count and the first few paths, instead of filling the review queue from a tree the project did not mean to import. |
| `ai_timeout_ms` | integer | `300000` | Timeout of one AI extraction call, 10000 to 900000. An extraction answer lists many facts, so it gets longer than a review. |
| `classes.archive` | string[] | `[]` | Up to 100 path globs of 1 to 200 characters (same syntax as `context.human_docs`; a leading `**/` also matches the project root). A matching doc is selected, even outside `human_docs` or under a directory such as `archive` or `outputs`, and indexed as dated, searchable chunks instead of candidates (`archive (indexed, not reviewed)`). `classes` takes only the keys `archive` and `transient`. Empty by default: every doc is imported as before. |
| `classes.transient` | string[] | `[]` | Up to 100 path globs, same syntax. A matching doc (a session handoff, scratch notes) is skipped and reported as `skipped: transient`. A doc matching both classes is transient. |
| `trusted_sections` | object[] | `[]` | Up to 50 `{"doc", "heading"?, "stamp"?}`. `doc` is a path glob (1 to 200 characters, same syntax as `classes`). `heading` is a regular expression (1 to 200 characters, case-insensitive) the section heading must match; without it any heading of the doc that carries a stamp counts. `stamp` is a regular expression (1 to 400 characters, case-insensitive) with the named groups `at` (an ISO date, optionally with a time) and `id`; the default reads `verified 2026-01-10T08:00Z against cfg a1b2c3d`. An invalid regular expression, or a stamp without both groups, is reported as `policy.regex` at the entry's path. While a stamped section is current, its `Key: value` lines and table rows are live values that auto-review accepts without an AI call; when its stamp changes, the accepted facts of the old stamp are retired as a group. Empty by default: no section is trusted. See [Trusted live-state sections](../project-memory/project-memory-adoption.md#trusted-live-state-sections). |

## `reconcile`

How `aw-memory reconcile`, and the reconciliation at the end of `import docs`, check live values against the current documents. The deterministic checks always run; these settings bound the AI live-state pass ([Document Reconciliation](../project-memory/project-memory-maintenance.md#document-reconciliation)).

| Key | Type | Default | Validation and meaning |
| --- | --- | --- | --- |
| `ai` | string | `auto` | `auto` runs the live-state pass through the `auto_review.ai` provider when one is available; `off` leaves the deterministic checks only, and the report says so. |
| `max_checks_per_run` | integer | `25` | Live-state facts checked per run, 0 to 200. One check is one model call. A fact confirmed against unchanged text is not re-checked, so successive runs advance through the rest. |
| `max_gap_extractions` | integer | `5` | Coverage gaps extracted per run, 0 to 50. One extraction is one model call. |
| `max_docs_per_check` | integer | `3` | Documents one check may show, 1 to 10: the fact's own document and the ones whose text best matches it. |
| `max_doc_chars` | integer | `6000` | Characters of document text one check may show, 1000 to 30000. The lines the fact cites come first. |
| `ai_timeout_ms` | integer | `300000` | Timeout of one call, 10000 to 900000. |
| `applied_words` | string[] | `["applied","apply","deployed","deploy","landed","shipped","released","rolled out","live","in effect","enabled","switched on","done","completed","merged","retired"]` | 1 to 40 words or phrases of at most 40 characters, matched case-insensitively on whole words. A dated entry carrying one of them records a change as done and outranks a pending line about the same setting ([Change-log precedence](../project-memory/project-memory-maintenance.md#change-log-precedence)). A list here replaces the default rather than adding to it. |
| `pending_words` | string[] | `["pending","staged","planned","scheduled","proposed","queued","awaiting","draft","upcoming","todo","to do","not deployed","not applied","not yet applied","not yet deployed","not live","yet to be applied","yet to be deployed","blocked on"]` | Same shape. Matched before the applied words, so negated wording ("is NOT deployed") reads as pending. A list here replaces the default. |

## `context`

What the hooks do when an agent reads or writes an internal human doc the user did not ask for in the session, while exempting built product/API documentation surfaces (`product_docs`). Agents take project context from memory; internal docs are for humans ([How agents use memory and docs](../project-memory/memory-and-docs.md)).

| Key | Type | Default | Validation and meaning |
| --- | --- | --- | --- |
| `docs_access` | string | `block` | `off`, `warn`, or `block`. Symmetric across both reads and edits of internal `human_docs` (`Read`, `Grep`, `Glob`, `read_file`, `view_file`, `grep_search`, `find_by_name`, `Edit`, `Write`, `MultiEdit`, `NotebookEdit`, `StrReplace`, `EditNotebook`, `write_file`, `edit_file`, `write_to_file`, `replace_file_content`, `multi_replace_file_content`, `apply_patch`, and shell reads/redirections/`tee`/`cp`/`mv`/`rm`/`sed -i`/`truncate`/`dd of=`). Without an explicit user request in the current turn (`session.asked_at`), `block` denies both reads and writes (exit `2`; advisory user-level hooks emit `warn`), and `warn` adds a short note once per doc per session. There is no edit-intent self-authorization (`docs intent` is deprecated). Built doc surfaces (`product_docs` + `detectBuiltDocSurfaces`) take precedence and are always exempted. |
| `human_docs` | string[] | `["docs/**"]` | Up to 100 project-relative path globs (`**` any depth, `*` one segment; no leading `/` or `..`) for internal human docs (`docs/**` without a built framework, `HANDOFF*.md`, `TRACKER*.md`, `TODO*.md`), on top of every doc memory has imported. Instruction files, READMEs outside `docs/`, tool directories, and `product_docs` never count. `aw-memory import docs` with no path argument reads this set plus root project docs. |
| `product_docs` | string[] | `[]` | Up to 100 project-relative path globs (same glob rules as `human_docs`) for built product/API/generated documentation exempted from `docs_access`. Merged at runtime with surfaces auto-detected by `detectBuiltDocSurfaces` (`packages/mnema/lib/memory/doc-surfaces.mjs`: Docusaurus, Astro Starlight, Fumadocs, Nextra, VitePress, MkDocs, Sphinx/Breathe, mdBook, Antora, DocFX, Sandcastle, Mintlify, Fern, TypeDoc, Doxygen, OpenAPI/Swagger/Redoc/Scalar, Storybook, Widgetbook, plus inline source comments). |
| `boot` | string | `lite` | `lite` or `full`. What `SessionStart` injects. `lite` is a card of at most 2,000 characters (stage, handoff steps, traps, decisions, and protocol) plus the attempts card, capped at 4,000 characters total across harnesses (`MEMORY_CONTEXT_BUDGET`). `full` is the retrieval-ranked boot text plus attempts, also capped at 4,000 characters total. On `resume` with unchanged card inputs, a single pointer line (`<= 120` chars) replaces the repeated card. `aw-memory boot --lite` prints the card. |
| `catchup` | boolean | `true` | Adds "Recent work on this thread" to the first prompt of a session that resumed a thread (`resume <thread id>`): the newest checkpoint of up to 3 other sessions on that thread from the last 7 days, and sessions on it that did not finish their turn in the last day, at most 2,500 characters. A session that did not resume a thread gets nothing, even on the same branch. `false` turns the catch-up off; checkpoints are still written. |
| `title_sync` | boolean | `true` | A session that resumed a thread takes the thread's name, so the same work has one name in every app. Claude Code and OpenCode take it from the prompt hook; Copilot CLI, Codex and Cursor get it written into their own session store, and only when the session still has the app's auto-name (a name you set is never changed). Antigravity keeps its own title. No other session is renamed. `false` turns it off; the catch-up stays. |
| `watchdog.enabled` | boolean | `true` | Enables the `UserPromptSubmit` (`PreInvocation` turn 0) context-window watchdog. Runs even when `docs_access` is `off`. |
| `watchdog.warn` | integer | `150000` | Positive integer token threshold for the one-time wrap-up warning; must be less than `watchdog.handoff`. |
| `watchdog.handoff` | integer | `200000` | Positive integer token threshold for the one-time 5-field handoff prompt and post-handoff completeness check; must be greater than `watchdog.warn`. |

## Importing Claude Code auto-memory (`aw-memory import claude-auto`)

`aw-memory import claude-auto [--claude-dir <dir>] [--dry-run] [--json]` imports Claude Code's private per-project auto-memory notes into `.aw/memory/` as reviewable candidate records:

- **Project resolution:** decodes each Claude project directory slug under `~/.claude/projects/` (or `--claude-dir`) by reading session `.jsonl` `cwd` entries first and falling back to a filesystem walk. Linked git worktrees resolve to their main git checkout so notes from all worktrees land in one `.aw/memory/` store.
- **Non-git and missing paths:** projects whose decoded directory no longer exists or is not a git repository are left untouched (neither imported nor archived).
- **Redaction and candidate creation:** redacts secret patterns before parsing, splits long notes into chunks, and writes candidate records with `created_by: agent`, `confidence: low`, and tags `claude-auto-memory` and `imported`.
- **Deduplication and reversible archiving:** tracks imported SHA-256 content hashes in `.aw/memory/cache/claude-auto-ledger.json` so re-runs skip already-imported notes, and renames each migrated `memory/` directory to `memory.migrated-to-aw-<YYYY-MM-DD>/` only after a clean write. Pass `--dry-run` to preview without writing records or renaming directories, and `--json` for machine-readable output.

## User config: `~/.aw-memory/config.json`

Optional, per machine owner, non-secret. It is JSON (not JSON-with-comments), at most 64 KiB, and strictly validated: unknown fields, credential-like field names, and secret-looking values are refused, and an invalid file is ignored as a whole (`aw-memory ai status` reports why). It is not read when `AW_MEMORY_DISCOVERY` is off.

```json
{
  "version": 1,
  "ai": {
    "provider": "auto",
    "endpoint": {
      "base_url": "https://api.example.com/v1",
      "model": "chat-model",
      "escalation_model": "reasoning-model"
    },
    "codex_model": "codex-model"
  },
  "embeddings": {
    "provider": "auto",
    "endpoint": {
      "base_url": "http://127.0.0.1:1234/v1",
      "model": "embedding-model"
    }
  }
}
```

| Key | Type | Validation and meaning |
| --- | --- | --- |
| `version` | integer | Required. Must be `1`. |
| `provider` | string | Pins the reviewer when the project policy says `auto`: `auto`, `openai`, `anthropic`, `claude-cli`, `codex-cli`, `agy-cli`, `lmstudio`, `ollama`, or `none`. |
| `endpoint` | object | `{"base_url", "model", "escalation_model"}` of an OpenAI-compatible chat endpoint. An endpoint set here (or in the environment) may receive `AW_MEMORY_AI_API_KEY`. |
| `model` | string | Default model id for `lmstudio` or `ollama` in `ai.provider`. |
| `codex_model` | string | Model passed to the Codex CLI reviewer. |
| `agy_model` | string | Model passed to the Antigravity CLI (`agy`) reviewer. |
| `embeddings.provider` | string | Pins the embeddings provider when the policy says `auto`: `auto`, `openai`, `lmstudio`, `ollama`, `voyage`, or `local`. |
| `embeddings.endpoint` | object | `{"base_url", "model"}` of an OpenAI-compatible embeddings endpoint. |

Precedence for the non-secret settings is environment, then this file, then the project policy.

## Environment variables

### Project memory

Memory runs on the Mnema engine (`packages/mnema`). `scripts/aw-memory.mjs` copies every `AW_MEMORY_<NAME>` to `MNEMA_<NAME>`, `AW_HOME` to `MNEMA_HOME`, and `AW_USER_SETTINGS` to `MNEMA_USER_SETTINGS` (a `MNEMA_` value you set yourself wins), defaults `MNEMA_CLI_NAME` to `'aw-memory'`, and sets `MNEMA_STORE_DIR` dynamically via `resolveStoreDir` (checking the main checkout's store layout first for linked worktrees so a tracked or stale worktree copy never overrides main, preferring `.aw/memory` over `.mnema`, and falling back to the superproject for submodules) unless `AW_MEMORY_STORE_DIR` or `MNEMA_STORE_DIR` is explicitly set. It also sets `NODE_OPTIONS` to preload `scripts/lib/mnema-preload.mjs`, which Mnema's background runs inherit.

| Variable | Effect |
| --- | --- |
| `AW_MEMORY_DISCOVERY` | `off`, `0`, `false`, or `no` turns off AI CLI discovery, the LM Studio probe, the user config, and Keychain reads. Use it in CI and tests. |
| `AW_MEMORY_RECORDS_SNAPSHOT` | `off`, `0`, `false`, or `no` makes every load read and annotate the JSONL and never read or write `cache/corpus-records.bin` or `cache/ledger-records.bin`. |
| `AW_MEMORY_BACKGROUND_MAX_S` | Hard stop, in whole seconds (1 to 86400), for detached `--background` runs (upkeep, auto-review, freshness). Default 7200, above the largest time budget a policy allows. A run still going at the limit is killed with every process it started, and `cache/hook.log` gets an `error` line. Other values are ignored. |
| `AW_MEMORY_LEXICAL_STORE` | `off`, `0`, `false`, or `no` makes search tokenize in memory and never read or write `cache/lexical-store.bin`. |
| `AW_MEMORY_AI_PROVIDER` | Pins the reviewer (same values as `ai.provider` in the user config) when the policy says `auto`. |
| `AW_MEMORY_AI_BASE_URL`, `AW_MEMORY_AI_MODEL`, `AW_MEMORY_AI_ESCALATION_MODEL` | The owner's OpenAI-compatible chat endpoint. `BASE_URL` needs `MODEL`; invalid values are reported and ignored. |
| `AW_MEMORY_AI_API_KEY` | Key for the owner's chat endpoint. Sent only to an endpoint set in the environment or user config, and never over plain http except to loopback. |
| `AW_MEMORY_EMBEDDINGS_PROVIDER` | Pins the embeddings provider when the policy says `auto`. |
| `AW_MEMORY_EMBEDDINGS_BASE_URL`, `AW_MEMORY_EMBEDDINGS_MODEL` | The owner's OpenAI-compatible embeddings endpoint. |
| `AW_MEMORY_EMBEDDINGS_API_KEY` | Key for the embeddings endpoint. The AI key is also accepted when both endpoints share an origin. |
| `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `MISTRAL_API_KEY`, `GROQ_API_KEY`, `TOGETHER_API_KEY`, `VOYAGE_API_KEY` | Well-known keys, each sent only to its provider's official origin. `ANTHROPIC_API_KEY` alone never selects a provider. |
| `OLLAMA_HOST` | Ollama server, `host:port` or a URL. Default `http://127.0.0.1:11434`. |
| `AW_MEMORY_CLAUDE_BIN`, `AW_MEMORY_CODEX_BIN` | Absolute path of the Claude Code or Codex CLI, or `none` to disable that reviewer tier. |
| `AW_MEMORY_CODEX_MODEL` | Model for the Codex CLI reviewer; wins over the user config's `ai.codex_model`. |
| `AW_MEMORY_BIN` | Path of `aw-memory.mjs` that installed hooks and the schedule run instead of the path baked in at install time. |
| `AW_MEMORY_HOOKS_DISABLED` | `1`, `true`, or `yes` makes every hook a no-op. Set for headless AI reviewer runs so they cannot recurse. |
| `AW_MEMORY_ROOT` | Project root for `aw-memory-mcp.mjs` when `--root` is not given. |
| `AW_MEMORY_PATH_RULES` / `MNEMA_PATH_RULES` | Compact domain rules the `PreToolUse` hook adds once per session when the agent first reads or edits a matching file (default `.agents/rules-compact.json` in the workspace clone, set only for the Codex, Cursor, Copilot and OpenCode hooks; Claude Code and Antigravity load these rules by path). A missing or invalid file turns the feature off; it never blocks a tool call. |
| `AW_MEMORY_STORE_DIR` / `MNEMA_STORE_DIR` | Overrides the relative store directory (default `.aw/memory`, or `.mnema` when dynamically detected in a `.mnema`-only repository). |
| `MNEMA_CLI_NAME` | CLI command name shown in cards, guards, and hook messages (`scripts/lib/aw-brand-env.mjs` and `scripts/lib/mnema-bridge.mjs` default this to `aw-memory`, and also default `MNEMA_DEFAULT_BIN` / `MNEMA_DEFAULT_MCP_BIN` and `MNEMA_PATH_RULES`). |
| `AW_MEMORY_TEST_CRASH` | Test hook only: `<op>:<point>` kills the process at a named journal step. |

Every key variable can also be stored in the macOS login Keychain with `aw-memory ai set-key <ENV_NAME>` (service `aw-memory`, account = the variable name). The scheduled CI workflow written by `schedule install --ci github` reads the repository variables `AW_WORKSPACE_REPOSITORY` (required) and `AW_WORKSPACE_REF` (default `main`).

### Installers and the docs site

| Variable | Default | Effect |
| --- | --- | --- |
| `AW_HOME` | `$HOME` (`%USERPROFILE%` on Windows) | Home directory for `~/.aw-memory/` (`config.json`, `projects.json`, `schedule/`) and where the installers and uninstallers link into. |
| `DOCS_SITE_URL` | `http://localhost:3000` | Docs site origin. |
| `DOCS_BASE_URL` | `/` | Path the docs site is served under; a trailing slash is added. |
| `DOCS_REPO_URL` | unset | Repository URL. Enables "Edit this page" links and the navbar and footer repository links. |

See [Docs site](../contributing/docs-site.md) for the docs variables.
