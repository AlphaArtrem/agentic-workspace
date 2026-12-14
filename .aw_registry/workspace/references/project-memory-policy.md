# Project Memory Guard Policy

The guard policy is the project-local file that tells `aw-memory guard` how to
treat a proposed action. It lives at `.aw/memory/policy.yaml`, belongs to the
consuming project, and is checked by `aw-memory validate`. The guard itself is
described in [project-memory-model](project-memory-model.md) under Guard.

## Format

The file holds one JSON object. Full-line `#` comments are allowed; nothing else
beyond JSON is.

Why JSON in a `.yaml` file:

- JSON is a subset of YAML 1.2, so the file keeps the name the memory layout
  fixes and any YAML tool still reads it.
- The AW tooling has no dependencies. `JSON.parse` is exact, while a
  hand-written YAML subset would have to reproduce YAML's implicit typing
  (`no`, `on`, and `yes` becoming booleans) or reject it inconsistently.
- Parse errors report a line and column.

YAML block syntax (`mode: warn-only`) is rejected with `policy.parse`. A file
that holds only comments and blank lines, such as the placeholder written
before the guard existed, means "use the default policy". A missing file also
means the default policy. An invalid file is always an error: the guard exits 1
and never falls back to defaults.

## Default Policy

`aw-memory init` writes the default policy when none exists (and never
overwrites an existing one), starting with:

```json
{
  "version": 1,
  "mode": "warn-only",
  "record_outcomes": {
    "retired_script": "warn",
    "trap": "warn",
    "failure": "warn",
    "invariant": "warn",
    "open_question": "needs_review",
    "operator_action": "needs_human"
  },
  "human_only_commands": [],
  "blocked_commands": [],
  "domains": []
}
```

It also populates the default `freshness`, `upkeep` (`catch_up_hours: 36`), and
`context` (`docs_access: "block"`, `human_docs: ["docs/**"]`,
`product_docs: []`, `boot: "lite"`) sections.

## Fields

| Field | Required | Contract |
| --- | --- | --- |
| `version` | yes | Must be `1`. |
| `mode` | no | `warn-only` (default) reports every `block` as `warn`. `block-capable` lets blocks stand. |
| `doc_sync_mode` | no | Records explicit-only posture (`explicit-only` or `auto`). Omitted by `defaultPolicy()` / `scaffold`; `ensureSsotMigration` writes `explicit-only`. `planDocUpdate` (`Stop` doc-update prompt) is retired unconditionally, while `upkeep` refreshes marker blocks only in files that already embed `aw-memory:`/`mnema:` markers. |
| `record_outcomes` | no | Outcome when a trusted memory record matches the action, per rule. Omitted rules keep the defaults above. Values: `allow`, `warn`, `needs_review`, `needs_human`, `block`. |
| `human_only_commands` | no | Command patterns that return `needs_human`. |
| `blocked_commands` | no | Command patterns that return `block` (`warn` in warn-only mode). |
| `domains` | no | Named high-risk areas, below. |
| `retrieval` | no | Optional search adapters for `boot`, `search`, and `tool find`. See Retrieval. |
| `maintenance` | no | Doc set and age thresholds for `report` and `maintain`. See Maintenance. |
| `sharing` | no | Shared memory store, shareable record types, private terms, and federated projects. Off by default. See Sharing. |
| `auto_review` | no | Automatic reviewer: hook triggers, risk tiers, the auto-accept guard cap, and the optional AI reviewer. Off from hooks by default. See Auto Review. |
| `freshness` | no | Evidence freshness checks, the post-commit trigger, and automatic recheck. See Freshness. |
| `semantic` | no | Thresholds and AI confirmation for meaning-based judgement. See Semantic. |
| `upkeep` | no | The nightly upkeep job: enabled, time, time budget, steps, and session-start catch-up. See Upkeep. |
| `doc_import` | no | Doc fact extraction: upkeep toggle, mode, AI extraction, heading hints, per-run caps, doc classes. See Doc Import. |
| `context` | no | Symmetric read/write handling of internal `human_docs` (`docs_access` defaults to `block`), exempted `product_docs`, `boot` mode, and `watchdog`. See Context. |

Each domain has:

| Field | Required | Contract |
| --- | --- | --- |
| `name` | yes | Lowercase name with hyphens, unique in the policy. |
| `outcome` | yes | `warn`, `needs_review`, `needs_human`, or `block`. |
| `reason` | yes | Why the area is risky, shown in guard output. |
| `commands` | one of | Command patterns. |
| `paths` | one of | Path globs. |
| `tags` | one of | Tags the caller passes with `--tag` or `tags`. |

Unknown fields are errors, so a typo such as `blocked_command` cannot quietly
turn a rule off. Patterns must be single-line strings of at most 300
characters, and the whole policy gets the same secret checks as memory records.

## Matching

- **Command patterns** match each simple command in the action. The command is
  split on unquoted `&&`, `||`, `;`, `|`, `&`, and newlines (quotes are
  respected and removed), whitespace is collapsed, and leading `VAR=value`
  assignments are dropped. A pattern matches a prefix that ends on a word
  boundary, and `*` matches any text. `git push --force` matches
  `git push --force origin main` but not `git push --force-with-lease`.
- **Wrapped commands are checked too.** Each simple command is also matched
  with its wrappers removed (`env`, `time`, `nohup`, `command`, `exec`,
  `builtin`, `nice`, `timeout`, `stdbuf`, `xargs`, `sudo`, `doas`, with their
  options), and the script of `bash|sh|zsh -c '...'`, the remote command of
  `ssh [options] host '...'`, and `$(...)` or backquoted substitutions are
  split and matched as commands of their own. So `ssh` stops `env A=1 ssh host`
  and `node *--send` stops `ssh host 'node x.mjs --send'`, while
  `git commit -m "... --send"` stays allowed. Avoid patterns that start with
  `*`: they match inside quoted text.
- **Path globs** match the paths passed with `--path` and the path-like
  arguments of the command. `**` matches across directories, `*` and `?` stay
  within one directory, and a pattern also covers everything under it, so
  `data/live` matches `data/live/export.csv`.
- **Record rules** match the paths named in a record's `statement` against the
  action's paths, command arguments, and script names (basename, with or
  without the extension). Evidence refs are not match targets. Write the risky
  path into the statement of a trap, failure, or operator-action record.

## Examples

A project with an owner-only release and a live-data area, still in warn-only
mode while the team trusts the guard:

```json
{
  "version": 1,
  "mode": "warn-only",
  "human_only_commands": ["npm publish", "git push --force"],
  "blocked_commands": ["rm -rf *"],
  "domains": [
    {
      "name": "live-data",
      "outcome": "block",
      "reason": "Live exports are owner-only and must not be read by analysis scripts.",
      "paths": ["data/live/**"],
      "tags": ["live-data"]
    },
    {
      "name": "schema-migrations",
      "outcome": "needs_review",
      "reason": "Schema changes need a reviewed migration and rollback plan.",
      "paths": ["db/migrations/*.sql"]
    }
  ]
}
```

To enforce blocks later, change `mode` to `block-capable`. To make retired
scripts block instead of warn, set `"record_outcomes": {"retired_script": "block"}`.

## Retrieval

`retrieval` turns on optional ranking adapters. Without it, search uses the
lexical adapter only and results match earlier releases. `aw-memory scaffold`
writes `{"adapters": {"embeddings": {"enabled": true, "provider": "auto"}}}`, so
a project gets the best provider available at run time with no configuration. Filters for status,
type, currency, and validity always run before any adapter, so an adapter can
reorder eligible records but cannot add superseded, rejected, candidate, or
unknown records. See Retrieval in [project-memory-model](project-memory-model.md).

```json
{
  "version": 1,
  "retrieval": {
    "rrf_k": 60,
    "currency": { "trusted": 1.3, "era": 0.6, "dated_row_only": 0.7, "archive": 0.5, "inventory": 0.6 },
    "adapters": {
      "embeddings": { "enabled": true, "provider": "auto", "weight": 0.5, "min_score": 0.2, "archive": true },
      "code-graph": { "enabled": true, "files": "git", "weight": 0.5 }
    },
    "rerank": { "enabled": true, "provider": "auto-local", "top_n": 20 }
  }
}
```

| Field | Default | Contract |
| --- | --- | --- |
| `rrf_k` | `60` | Reciprocal rank fusion constant, integer 1 to 1000. |
| `currency.trusted` / `.era` / `.dated_row_only` / `.archive` / `.inventory` | `1.3` / `0.6` / `0.7` / `0.5` / `0.6` | Score multipliers (0.1 to 3) that order search and task-boot answers by what is true now, on a pool of limit x 5 before the limit. Full strength for a present question, half for a neutral one, none for a past one; they stack. `inventory` steps back imported script and commit records, in full for present and neutral questions, unless the question names a file or path, asks to run a script, or (commits) says "commit". |
| `adapters.embeddings.enabled` | `false` | Turns on semantic ranking. |
| `adapters.embeddings.provider` | `local` | `local` is a built-in hashed-token model with no network or dependency. `command` runs `command`. `openai` calls an OpenAI-compatible `POST <base_url>/embeddings` (`base_url` and `model` here, or the owner's user config or environment). `lmstudio` calls a local LM Studio server (`base_url` default `http://127.0.0.1:1234/v1`; without `model` it picks a loaded Qwen3-Embedding, then nomic-embed-text, then any model id containing `embed`). `ollama` calls a local Ollama server (`OLLAMA_HOST`, default `http://127.0.0.1:11434`). `voyage` calls the Voyage AI API with the key from `VOYAGE_API_KEY` (environment or macOS Keychain). `auto` picks, at run time: the owner's OpenAI-compatible endpoint, then LM Studio, then ollama, then voyage, then local (see Retrieval in the model reference and Which AI It Uses below). |
| `adapters.embeddings.command` | none | Required for `provider: command`. An argv array run without a shell in the project root. It reads `{"model", "texts"}` as JSON on stdin and writes `{"vectors": [[...], ...]}`. |
| `adapters.embeddings.model` | provider default | Passed to the command as `model`; the model for `openai` (required with `base_url`), `lmstudio` (default: picked from the server), `ollama` (default `nomic-embed-text`), or `voyage` (default `voyage-4`). Not allowed with `local` or `auto`. Changing it invalidates the vector cache. |
| `adapters.embeddings.base_url` | none | Only for `openai` and `lmstudio`: an http(s) base URL without credentials, query, or fragment, such as `https://api.openai.com/v1`. A key is sent to it only under the trust rule in Which AI It Uses. |
| `adapters.embeddings.batch_size` | `64` | Most texts per HTTP request, 1 to 1000. |
| `adapters.embeddings.batch_max_chars` | `16000` | Most characters per HTTP request, 1000 to 200000; a request stops at `batch_size` texts or this many characters, whichever comes first, and a single larger text is sent alone. |
| `adapters.embeddings.max_retries` | `2` | Retries for retryable statuses and network errors, 0 to 5. |
| `adapters.embeddings.min_score` | `0.2` | Cosine similarity below this is not a hit. |
| `adapters.embeddings.archive` | `true` | Embed archive chunks too (`embeddings warm` fills their vectors; search reads them from the cache only). |
| `adapters.code-graph.enabled` | `false` | Turns on code-reference ranking from paths and symbols in statements and evidence. |
| `adapters.code-graph.files` | `records` | `git` also resolves query words against `git ls-files`. |
| `adapters.code-graph.command` | none | Optional argv. It reads `{"query"}` and writes `{"files": [...], "symbols": [...]}`, for example a wrapper around a code-structure tool. |
| `rerank.enabled` | `false` | Turns on the optional model rerank of the top candidates of `search` and `boot --task` (never hooks, the guard, or cache-only paths). One chat completion; a failure leaves the order unchanged with a note, and two failures in a row skip it for 60 s. `--no-rerank` / MCP `no_rerank` turn it off for one call. |
| `rerank.provider` | `auto-local` | `auto-local` finds a loopback LM Studio (1234) or Ollama (11434) and uses its first non-embedding chat model; never a remote host. `openai-compatible` calls `POST <base_url>/chat/completions`. `command` runs `rerank.command`. `ai` asks the project's AI reviewer (`auto_review.ai`) and shares its quota protection; `top_n` then defaults to 15 and the model names at most the best 5. |
| `rerank.base_url` | none | Only for `openai-compatible` (requires `rerank.model`); unset means the owner's AI endpoint. A key is sent under the trust rule in Which AI It Uses and never logged. |
| `rerank.model` | none | The model for `openai-compatible`, the model `auto-local` uses instead of the first chat model listed, or (for `ai`) the model for this call in place of the reviewer's, for example `opus`. Not used with `command`. |
| `rerank.top_n` | `20` | Candidates sent to the model, 5 to 50. |
| `rerank.timeout_ms` | none | Time limit for the call, 1000 to 300000. Unset: 120000 for `ai` (a CLI session is slow and a timed-out call still spends credit), 20000 otherwise. |
| `rerank.weight` | `2` | Added to a candidate's fused score as `weight / (rrf_k + position)`, before the currency multipliers; 0.1 to 10. |
| `rerank.when` | `ambiguous` | `ambiguous` skips the call when results are already clear (under 4 candidates, a named id or file path, a fused #1 at 1.5x the #2, or every adapter agreeing on #1); `always` never skips. |
| `rerank.cache_days` | `30` | Days a ranking is reused for the same question over the same candidates; 0 to 365, `0` turns the cache off. |
| `rerank.max_calls_per_day` | `40` | Real provider calls per UTC day, 0 to 1000; `0` is cache only. |
| `rerank.command` | none | Required for `provider: command`. An argv run without a shell; reads `{"version":1,"query","items":[{"n","id","text"}]}` and writes `{"ranking":[n,...]}`. |
| `adapters.*.weight` | `0.5` | Fusion weight, above 0 and at most 1. The lexical adapter always has weight 1. |
| `adapters.*.timeout_ms` | `10000` | Command or HTTP request timeout, 100 to 120000. For `adapters.embeddings` the default is unset: 60000 for a local server (`lmstudio`, `ollama`, `openai` on loopback) and 10000 otherwise. |

An adapter whose command or git call fails is reported and skipped for that
call, and the other adapters still answer. An invalid `retrieval` section is a
policy error, so `boot`, `search`, and `tool find` exit 1 like `guard` does.
The `command` argv goes through the same secret checks as the rest of the
policy. Whether a command reaches the network is the project's decision. There
is no field for an API key or host: keys come from the environment at call
time and are never stored, logged, or cached.

Models with task prefixes get them automatically: Qwen3-Embedding models get
`Instruct: <task>\nQuery: ` on queries only (stored records are sent as-is),
and nomic-embed-text models get `search_query: ` and `search_document: `.

## Semantic

`semantic` tunes meaning-based judgement (see Semantic Judgement in
[project-memory-model](project-memory-model.md)). It runs only when
`retrieval.adapters.embeddings` is enabled and uses that provider; without the
section the defaults below apply.

| Field | Default | Contract |
| --- | --- | --- |
| `enabled` | `true` | `false` turns every semantic step off while keeping semantic search. |
| `duplicate_threshold` | `null` | Cosine for a near-duplicate (0.1 to 1). `null`: 0.92 for model providers, 0.9 for `local`. |
| `conflict_threshold` | `null` | Subject cosine for a possible conflict. `null`: 0.85, or 0.75 for `local`. |
| `suggest_threshold` | `null` | Cosine for answered-question and paraphrased-drift suggestions and for picking questions to close. `null`: 0.6, or 0.45 for `local`. |
| `guard_threshold` | `null` | Cosine for a path-less guard warning. `null`: 0.62, or 0.5 for `local`. |
| `lexical_agreement` | `0.5` | Stemmed-word Jaccard (0 to 1) a near-duplicate needs to merge without an AI reviewer. |
| `guard_top_k` | `3` | Most semantic guard warnings per action (1 to 10). |
| `guard_budget_ms` | `150` | Time budget of the semantic step in the pre-tool-use hook (10 to 2000); over budget, it is skipped. |
| `guard_ai_confirm` | `false` | Ask the AI reviewer to confirm guard matches (CLI and MCP only, never in the hook). |
| `suggest_ai_confirm` | `false` | Ask the AI reviewer to confirm suggestions; rejected ones are dropped. |
| `close_questions` | `true` | Let auto-review close an open question the AI reviewer confirms answered. |
| `close_min_confidence` | `0.9` | Confidence the AI reviewer needs to close a question (0.5 to 1). |
| `max_ai_checks` | `10` | AI judge calls per run (0 to 50); past it, steps behave as with no AI reviewer. |

Thresholds depend on the provider; tune them against your own records before
raising `guard_top_k` or lowering a threshold. Unknown fields are errors.

## Maintenance

`maintenance` tunes the health report (`aw-memory report`, MCP
`mnema_report`), `aw-memory maintain`, and `aw-memory compact`. Without it
the defaults below apply.

```json
{
  "version": 1,
  "maintenance": {
    "docs": ["README.md", "docs"],
    "candidate_age_days": 14,
    "open_question_age_days": 30,
    "compact_after_days": 180
  }
}
```

| Field | Default | Contract |
| --- | --- | --- |
| `docs` | `README.md`, `AGENTS.md`, `CLAUDE.md`, `docs/` when present | Doc files or directories, relative to the project root, checked for drift and retired references. Listed paths must exist, and the same confinement as `docs drift` applies. |
| `candidate_age_days` | `14` | Candidates at least this old are reported as aging. |
| `open_question_age_days` | `30` | Accepted open questions open at least this long are reported as aging. |
| `compact_after_days` | `180` | Superseded, rejected, and expired records inactive at least this long are compaction candidates. |

Day values are integers from 1 to 3650. Unknown fields are errors.

## Sharing

`sharing` controls `aw-memory share` and `search --federated`. Without it,
sharing is off, no record type is shareable, and federated search reads only the
default shared store. The fields, checks, and workflow are in
[project-memory-sharing](project-memory-sharing.md).

## Auto Review

`auto_review` controls `aw-memory review auto` and the hooks that start it
(see [project-memory-model](project-memory-model.md), Automatic Review).
Without the section, hooks never start it (`trigger` is empty), no AI reviewer
is called (`provider` is `none`), and a manual `review auto` runs the machine
stages only. `aw-memory scaffold` writes
`{"trigger": ["session-end", "post-commit"], "ai": {"provider": "auto"}}`,
so the reviewer is whatever the owner's machine offers (see Which AI It Uses).

```json
{
  "version": 1,
  "auto_review": {
    "trigger": ["session-end", "post-commit"],
    "low_risk_types": ["script", "workflow", "result", "experiment", "failure"],
    "low_risk_commit_artifacts": true,
    "min_confidence": 0.8,
    "high_risk_min_confidence": 0.7,
    "verified_evidence_min_confidence": 0.6,
    "allow_auto_block": false,
    "limit": 25,
    "timeout_ms": 120000,
    "in_session_review": true,
    "in_session_limit": 5,
    "inventory_without_ai": true,
    "verbatim_without_ai": true,
    "priority": {
      "types": [["operator_action", "trap", "invariant", "decision", "failure"],
                ["open_question", "result", "experiment"],
                ["script", "workflow", "artifact", "supersession"]],
      "sources": ["recorded", "docs", "sessions", "commits", "tests", "scripts", "other"]
    },
    "ai": {
      "provider": "auto",
      "model": "claude-haiku-4-5-20251001",
      "escalation_model": "claude-opus-5",
      "endpoint": null,
      "timeout_ms": 30000,
      "cli_timeout_ms": 120000,
      "max_reviews_per_run": 10,
      "batch_size": 25,
      "batch_max_chars": 24000,
      "concurrency": 3,
      "max_retries": 2,
      "max_response_bytes": 65536,
      "max_evidence_chars": 8000
    }
  }
}
```

| Field | Default | Contract |
| --- | --- | --- |
| `trigger` | `[]` | Hook events that start a background run: `session-end` (the Stop and SessionEnd hooks) and `post-commit`. |
| `low_risk_types` | `script`, `workflow`, `result`, `experiment`, `failure` | Types that may be accepted on machine verification alone. `decision`, `invariant`, `operator_action`, and `supersession` are always high risk and cannot be listed. A listed type is still high risk when, once accepted, the guard would answer `block` or `needs_human` for it, or when it supersedes accepted memory. |
| `low_risk_commit_artifacts` | `true` | Treat commit artifacts created by the git importer (type `artifact`, `created_by: importer`, tag `git`, a `mem_import_git_` id, and only commit evidence) as low risk when every commit entry is machine-verified. They only state that a commit exists, an `artifact` never drives a guard rule, and an automatically accepted record cannot block anyway; without this every commit lands on the human digest. Artifacts recorded by an agent or a person do not qualify. Set `false` to escalate them like other high-risk items. |
| `min_confidence` | `0.8` | Confidence (0.5 to 1) the semantic near-duplicate check needs to merge a candidate, and the fallback floor for anything else. |
| `high_risk_min_confidence` | `0.7` | Confidence (0.5 to 1) a supporting verdict needs before a high-risk item is accepted when some of its evidence could not be machine-verified. |
| `verified_evidence_min_confidence` | `0.6` | The same floor when every evidence entry was machine-verified: the quote was found in the cited file, so a supporting verdict is corroboration rather than the only signal. `contradicts` and `insufficient` still escalate at any confidence. |
| `allow_auto_block` | `false` | When false, the guard caps every record accepted by reviewer `auto` at `warn`. Set true only when the project owner accepts that an automatically reviewed record can stop an action. |
| `limit` | `25` | Candidates per run (1 to 500), taken in `priority` order; the rest wait for the next run. |
| `timeout_ms` | `120000` | Time box of a background run (1000 to 600000). No new candidate starts after it, and no reviewer call starts with less than 15 s (CLI) or 3 s (HTTP, command) left. A call the time box cuts short defers its candidate to the next run instead of escalating it. |
| `inventory_without_ai` | `true` | Accept low-risk imported inventory without a reviewer call when every evidence entry is machine-verified: script inventory from the scripts importer (not marked retired: the importer sets `retired: true` only when the script's own header comment declares it, and a person or agent can mark one with the `retired-tool` tag) and commit artifacts from the git importer. Doc facts and anything recorded by an agent or person still go to the reviewer. |
| `verbatim_without_ai` | `true` | Accept a low-risk fact the doc importer's rule pass read (tag `rule-extract`, never `ai-extract`, created by the importer) without a reviewer call when every evidence entry is machine-verified and its statement equals or is contained in the cited lines (Markdown markers, backticks, bullets, table pipes, whitespace and case ignored). Reason `verbatim_rule_fact`. Never a high-risk type, a fact that would gate the guard or supersede accepted memory, or an AI-extracted fact. `false` sends them to the reviewer. |
| `priority.types` | three tiers (below) | Review order by type, most valuable first: `operator_action`, `trap`, `invariant`, `decision`, `failure`; then `open_question`, `result`, `experiment`; then `script`, `workflow`, `artifact`, `supersession`. A type in no tier comes last; each type at most once. A candidate that retires or contradicts an accepted record comes before every tier, because until it is reviewed the record it corrects is still served as current. |
| `priority.sources` | `recorded`, `docs`, `sessions`, `commits`, `tests`, `scripts`, `other` | Order within a tier by source: recorded by an agent or person, doc facts, session captures, commits, test output, script inventory. Then oldest first. |
| `in_session_review` | `true` | At Stop, ask the working agent (once per session) to review low-risk candidates that escalated only because the AI reviewer failed or was unavailable. High-risk items are never offered, and an agent cannot accept a candidate auto-review tiered high. |
| `in_session_limit` | `5` | Most candidates offered in one in-session review (1 to 20). |
| `ai.provider` | `none` | `none`, `auto` (the order in Which AI It Uses), `openai` (an OpenAI-compatible endpoint), `claude-cli`, `codex-cli`, `anthropic` (the Messages API with `ANTHROPIC_API_KEY`; only when named here or pinned by the owner), or `command`. |
| `ai.model` | `claude-haiku-4-5-20251001` | Model for low-risk items with `claude-cli` and `anthropic`. `openai` uses the endpoint's `model`; `codex-cli` uses Codex's default unless the owner sets `codex_model`. |
| `ai.escalation_model` | `claude-opus-5` | Model for high-risk items and confirmations with `claude-cli` and `anthropic`. |
| `ai.endpoint` | none | `{"base_url", "model", "escalation_model"}` of an OpenAI-compatible chat endpoint (`escalation_model` defaults to `model`). A project-named endpoint gets only its provider's well-known key (for example `DEEPSEEK_API_KEY` for `https://api.deepseek.com`), never the owner's `AW_MEMORY_AI_API_KEY`; put the endpoint in the user config to use that. Credential fields are refused. |
| `ai.cli_timeout_ms` | `120000` | Per-call timeout (10000 to 600000) for a headless `claude-cli` or `codex-cli` review, which starts a whole agent session. |
| `ai.batch_size` | `25` | Candidates of one doc that one reviewer call judges together, packed in line order (1 to 50); `1` reviews one candidate per call. A batch counts as one call against `ai.max_reviews_per_run`. |
| `ai.batch_max_chars` | `24000` | Most characters of document text one batched call carries: the cited ranges plus three lines of context, merged (2000 to 100000). A batch that would outgrow it is split. |
| `ai.concurrency` | `3` | Reviewer calls (batches and the one-by-one fallbacks) in flight at once (1 to 8). Only the provider calls overlap: results are applied one at a time in queue order, and `ai.max_reviews_per_run` and the time box hold with calls in flight. `1` is one after another. Each call uses the provider's short-term quota, so lower it on a small plan. |
| `ai.max_reviews_per_run` | `10` | Reviewer calls one run may make (1 to 500). Candidates and possibly stale records beyond it are deferred, not escalated, and wait for the next run. `aw-memory upkeep` shares one budget across the recheck and auto-review, which keeps subscription and API use small. |
| `ai.command` | none | argv run without a shell, required for `command`: it gets `{"version": 1, "kind": "aw-memory.auto-review", "model", "high_risk", "instructions", "input", "request"}` on stdin and must print exactly `{"verdict", "confidence", "reason"}`. |
| `ai.timeout_ms` | `30000` | Per-call timeout (1000 to 300000). |
| `ai.max_retries` | `2` | Retries (0 to 5) for 408, 409, 429, 5xx, 529, and network errors (`anthropic` and `openai`). |
| `ai.max_response_bytes` | `65536` | Response size cap (1024 to 1048576); a larger answer escalates. |
| `ai.max_evidence_chars` | `8000` | Total evidence excerpt characters sent (500 to 50000), after redaction. |
| `ai.cooldown_minutes` | `60` | How long (1 to 1440) a provider that is out of quota or logged out is left alone when its error names no reset time. A reset time in the error ("try again in 2 hours") is used instead. A CLI that only keeps exiting non-zero is left alone for 15 minutes after two failing calls in a row. Runs defer, never escalate, while a provider is unavailable. |

There is no field for an API key, and unknown fields are errors: keys come
from the environment or the macOS Keychain of the process that runs the review
(see Which AI It Uses) and are never stored, logged, placed on a command line,
or printed. Choosing a model provider sends redacted, size-capped evidence
excerpts and related accepted records to that model: an API, a signed-in
Claude Code or Codex CLI (which sends them to Anthropic or OpenAI under the
owner's account), or a local server; `command` sends them wherever the
command does. Leave `provider` at `none` when project content must not
leave the machine: `none` in the project policy is final, whatever the owner
pins.

## Which AI It Uses

The same resolution serves auto-review, the freshness recheck, semantic
confirmation, hooks, and scheduled upkeep, so a launchd job at night picks the
same AI as a session. `aw-memory ai status [--json]` shows what each role
resolved to on this machine and why, without key values.

AI reviewer, with `auto_review.ai.provider: auto` (first available wins):

1. An OpenAI-compatible chat endpoint the owner configured: base URL, model,
   and optional escalation model, from `AW_MEMORY_AI_BASE_URL` /
   `AW_MEMORY_AI_MODEL` / `AW_MEMORY_AI_ESCALATION_MODEL`, else the user
   config, else `auto_review.ai.endpoint`. Used when a key is available or the
   host is loopback (a local LM Studio chat model needs none). This covers
   OpenAI, DeepSeek, OpenRouter, local servers, and Anthropic: to point tier 1
   at Anthropic, set the base URL to `https://api.anthropic.com/v1` and a
   Claude model id; `ANTHROPIC_API_KEY` is that origin's well-known key.
2. The Claude Code CLI (`claude -p`), headless, on the owner's existing login:
   no key. Skipped when `claude auth status` reports it signed out.
3. The Codex CLI (`codex exec`), headless, on the owner's login. Skipped when
   `codex login status` reports it signed out.
4. None: machine checks only; high-risk items escalate.

`ANTHROPIC_API_KEY` alone never selects a provider. The owner may pin one with
`AW_MEMORY_AI_PROVIDER` or the user config's `ai.provider` when the policy
says `auto`; an explicit policy provider wins over a pin, and policy `none`
is final.

Embeddings, with `retrieval.adapters.embeddings.provider: auto`:

1. The owner's OpenAI-compatible embeddings endpoint
   (`AW_MEMORY_EMBEDDINGS_BASE_URL` / `AW_MEMORY_EMBEDDINGS_MODEL`, else the
   user config), with a key or on loopback.
2. LM Studio at `http://127.0.0.1:1234/v1` when `GET /v1/models` answers
   within 300 ms with an embedding model (Qwen3-Embedding first, then
   nomic-embed-text, then any id containing `embed`).
3. Ollama with `nomic-embed-text` pulled.
4. Voyage AI when `VOYAGE_API_KEY` is set (environment or Keychain).
5. The built-in offline `local` provider.

`AW_MEMORY_EMBEDDINGS_PROVIDER` or the user config's `embeddings.provider`
pins one of these.

CLI discovery: `AW_MEMORY_CLAUDE_BIN` / `AW_MEMORY_CODEX_BIN` (an absolute
path, or `none` to disable), then `PATH`, then `~/.local/bin`,
`~/.claude/local`, `/opt/homebrew/bin`, and `/usr/local/bin` (a launchd job
has a minimal PATH), then on macOS the newest Claude Code build bundled with
the desktop app (`~/Library/Application Support/Claude/claude-code/<version>/claude.app/Contents/MacOS/claude`).
`AW_MEMORY_DISCOVERY=off` turns off CLI discovery, the LM Studio probe, the
user config, and Keychain reads (for CI and tests).

User config: `~/.aw-memory/config.json`, non-secret settings only, strictly
validated (unknown fields, credential-looking field names, and secret-looking
values are refused, and an invalid file is ignored as a whole):

```json
{
  "version": 1,
  "ai": {
    "provider": "auto",
    "endpoint": { "base_url": "https://api.deepseek.com/v1", "model": "deepseek-chat", "escalation_model": "deepseek-reasoner" },
    "codex_model": "gpt-5-codex"
  },
  "embeddings": {
    "provider": "auto",
    "endpoint": { "base_url": "http://127.0.0.1:1234/v1", "model": "text-embedding-qwen3-embedding-0.6b" }
  }
}
```

Keys: `AW_MEMORY_AI_API_KEY` and `AW_MEMORY_EMBEDDINGS_API_KEY` (the embeddings
role also accepts the AI key when both endpoints share an origin), plus a
provider's well-known key (`OPENAI_API_KEY`, `DEEPSEEK_API_KEY`,
`ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `MISTRAL_API_KEY`, `GROQ_API_KEY`,
`TOGETHER_API_KEY`, `VOYAGE_API_KEY`) only for that provider's official
origin. Each is read from the environment, else on macOS from the login
Keychain item with service `aw-memory` and the variable name as account, so
scheduled jobs that do not inherit the shell environment still find it. Store
one with `aw-memory ai set-key <ENV_NAME>`, which reads the key from stdin
(hidden when typed at a terminal) and never from an argument. Trust rule: the
`AW_MEMORY_*` keys go only to an endpoint set in the environment or user
config, never to one only the project policy names, and no key goes over
plain http except to a loopback host.

## Freshness

`freshness` controls evidence freshness checks (see
[project-memory-model](project-memory-model.md), Evidence Freshness). Without
the section, `aw-memory freshness check` and `maintain` still check when run
and possibly stale records are still labeled, but no hook starts a check and
nothing is rechecked automatically. `aw-memory scaffold` writes
`{"trigger": ["post-commit"], "auto_recheck": true}`.

```json
{
  "version": 1,
  "freshness": {
    "enabled": true,
    "trigger": ["post-commit"],
    "auto_recheck": true,
    "max_age_days": 90,
    "limit": 50,
    "timeout_ms": 60000
  }
}
```

| Field | Default | Contract |
| --- | --- | --- |
| `enabled` | `true` | When false, `freshness check` and `recheck` do nothing, `maintain` skips the step, the hook does not start a check, and session start shows no stale note. Records already flagged stay labeled until a recheck or a later check clears them. |
| `trigger` | `[]` | `post-commit`: the git post-commit hook starts a background incremental check of the records whose evidence cites a path the commit changed. |
| `auto_recheck` | `false` | After a background check flags records, recheck them in the same run (the auto-review pipeline and tier rules, with `auto_review.ai`) and refresh the review digest. |
| `max_age_days` | `90` | A full check verifies a record again from scratch when its last verification is older than this (1 to 3650), even if its fingerprints still match. |
| `limit` | `50` | Records per recheck run (1 to 500); the rest wait for the next run. |
| `timeout_ms` | `60000` | Time box of a background run (1000 to 600000). No new record starts after it, and AI calls are cut to the time left. |

Unknown fields are errors. The AI reviewer settings, confidence threshold, and
risk tiers used by a recheck come from `auto_review`.

## Upkeep

`upkeep` controls the nightly `aw-memory upkeep` job and its session-start
catch-up (see [project-memory-model](project-memory-model.md), Scheduled
Upkeep). Without the section, `aw-memory upkeep` runs every step when called
and nothing starts it from a hook. `aw-memory scaffold` writes
`{"catch_up_hours": 36}` and installs the local schedule.

```json
{
  "version": 1,
  "upkeep": {
    "enabled": true,
    "time": "03:17",
    "time_budget_s": 600,
    "catch_up_hours": 36,
    "steps": ["freshness", "doc-import", "auto-review", "embeddings", "index", "projections", "doc-blocks", "docs-drift", "compaction", "retention", "digest", "report"]
  }
}
```

| Field | Default | Contract |
| --- | --- | --- |
| `enabled` | `true` | When false, `aw-memory upkeep` (scheduled, catch-up, or by hand) does nothing and exits 0, `schedule install` installs nothing, and no catch-up starts. |
| `time` | `null` | Local time of the nightly run as 24-hour `HH:MM`, written into the schedule by `schedule install`. `null` derives a fixed time between 02:00 and 04:59 from the project path. The CI workflow uses the same time in UTC. Re-run `schedule install` after changing it. |
| `time_budget_s` | `600` | Seconds for the slow steps (30 to 3600). Freshness, doc-import, and auto-review stop at the budget minus a reserve (10%, 5 to 60 s) and are skipped once it is spent; the reserve is embeddings' own, so records accepted in the run are embedded in the run. `--time-budget` overrides it for one run (1 to 3600). |
| `catch_up_hours` | `36` | When above 0 (at most 720), the session-start hook starts a background upkeep run if the last one finished longer ago than this or never ran. `0` turns catch-up off. |
| `steps` | all | Which steps run, from `freshness`, `doc-import`, `auto-review`, `embeddings`, `index`, `projections`, `doc-blocks`, `docs-drift`, `compaction`, `retention`, `digest`, `report`; they always run in that order. Validation always runs and is not listed. Leaving a step out shows it as `disabled`. `doc-import` only runs in upkeep when `doc_import.upkeep` is `true` (retired by default). `aw-memory upkeep --all` also runs `ensureSsotMigration` across registered projects. |

Unknown fields, a malformed `time`, an out-of-range number, an unknown or
duplicated step, and `validate` in `steps` are errors. The steps themselves
follow their own sections: `freshness`, `auto_review`, `semantic` and
`retrieval` (embeddings), and `maintenance` (the doc set and compaction age).

## Doc Import

`doc_import` controls how `aw-memory import docs`, the scaffold, and the
upkeep `doc-import` step turn docs into memory (see
[project-memory-model](project-memory-model.md), Importers).

```json
{
  "version": 1,
  "doc_import": {
    "upkeep": false,
    "mode": "facts",
    "ai": "auto",
    "heading_hints": [{ "pattern": "runbook", "type": "operator_action" }],
    "max_facts_per_doc": 80,
    "max_docs_per_run": 100,
    "max_ai_calls_per_run": 20,
    "max_chunk_chars": 6000,
    "max_chunks_per_doc": 40,
    "max_new_docs": 50,
    "ai_timeout_ms": 300000,
    "classes": { "archive": ["reports/**"], "transient": ["**/handoff*.md"] },
    "trusted_sections": [{ "doc": "docs/state.md", "heading": "^Service limits" }]
  }
}
```

| Field | Default | Contract |
| --- | --- | --- |
| `upkeep` | `false` | When `false` (default), `doc-import` and `doc-coverage` boot nags are retired from the automated upkeep/session loop (`ensureSsotMigration` sets this and marks `doc-coverage.json` `retired_from_loop: true`). Set `true` to re-enable periodic `doc-import` upkeep. |
| `mode` | `facts` | `facts`: typed candidates (`decision`, `trap`, `invariant`, `operator_action`, `script`, `workflow`, `open_question`, `result`, `failure`), each citing `file:start-end` with a verbatim quote of at most 25 words. `placeholder`: the old import, one `artifact` per file that only points at it. |
| `ai` | `auto` | `auto` adds AI extraction through the `auto_review.ai` provider when one resolves (a project with `provider: none` never sends docs to a model); `off` uses the rules only. `--ai off` overrides it for one run. |
| `heading_hints` | `[]` | Up to 50 `{"pattern", "type"}`: list items, table rows, and paragraphs under a heading that contains `pattern` (1 to 60 characters, any case) get `type`. Checked before the built-in hints (Traps, Invariants or Rules, Decisions, Open Questions, Results, Failures, Operator). |
| `max_facts_per_doc` | `80` | Rule facts per doc (1 to 500). |
| `max_docs_per_run` | `100` | Docs extracted per run (1 to 1000); the rest are pending. |
| `max_ai_calls_per_run` | `20` | AI extraction calls per run (1 to 500), separate from `auto_review.ai.max_reviews_per_run`. |
| `max_chunk_chars` | `6000` | Characters of doc text per AI call (1000 to 30000); sections are packed up to it, and a larger section is split at blank lines. |
| `max_chunks_per_doc` | `40` | AI calls per doc per run (1 to 500). |
| `max_new_docs` | `50` | Docs memory has never seen that one run may take on (1 to 2000). Over it the run stops with `docs.too_many_new`, naming the count and the first few paths, instead of filling the review queue from a tree the project did not mean to import. |
| `ai_timeout_ms` | `300000` | Timeout of one extraction call (10000 to 900000), in place of the reviewer's per-call timeout: an answer lists many facts. A failed call leaves its sections for the next run. |
| `classes` | none | Only `archive` and `transient`, each up to 100 path globs of 1 to 200 characters. `transient` docs (handoff notes) are skipped and reported `skipped: transient`; `archive` docs (reports, history) are selected, even outside `context.human_docs` or under `archive`/`outputs`, but yield no candidates. Transient wins when both match. Absent means every doc is default. |
| `trusted_sections` | none | Up to 50 `{"doc", "heading"?, "stamp"?}`. `doc` is a path glob (1 to 200 characters; a leading `**/` also matches the project root). `heading` is a regular expression (1 to 200 characters, case-insensitive) a section's heading must match; absent, any heading of the doc that carries a stamp counts. `stamp` is a regular expression (1 to 400 characters, case-insensitive) with the named groups `(?<at>...)` (an ISO date, optionally with a time) and `(?<id>...)`; the default matches `verified <date or time> against [<word>] <id>`. A regex that does not compile, or a stamp without both groups, is a policy error. While a section is current its `Key: value` lines and table rows are imported as live values that auto-review accepts without an AI call; when its stamp changes, the accepted facts of the old stamp are retired as a group. Absent means no section is trusted. |

An AI-extracted fact is kept only when its quote is found at its cited lines
by evidence verification; every other one is dropped and counted. Progress is
tracked per section content hash in `.aw/memory/doc-coverage.json`, so a
capped run continues next time without resending finished sections.

`import docs` with no path argument reads the project's tracked doc set: every
`context.human_docs` glob, every doc already in `doc-coverage.json`, and the
root project docs (`README.md`, `AGENTS.md`, `CLAUDE.md`). No walk enters a
nested checkout (a directory with its own `.git`), a worktree, tool,
dependency, build, archive, or output directory, and paths the version control
system ignores are dropped. `--include` and `--exclude` take repeatable path
globs; a path named on the command line starts the walk there, with the same
rules below it, and a named file is always read.

## Context

Agents take project context from memory (SSOT); internal project docs are for
humans (see [project-memory-model](project-memory-model.md), Memory First).
`context` sets how the hooks treat internal `human_docs` vs built `product_docs`,
plus boot card mode and context-window watchdog thresholds.

```json
{
  "version": 1,
  "context": {
    "docs_access": "block",
    "human_docs": ["docs/**", "HANDOFF.md"],
    "product_docs": ["website/docs/**"],
    "boot": "lite",
    "watchdog": { "enabled": true, "warn": 150000, "handoff": 200000 }
  }
}
```

| Field | Default | Contract |
| --- | --- | --- |
| `docs_access` | `block` | Symmetric control for BOTH reads and edits of internal `human_docs`: `off` does nothing; `warn` adds a short note once per doc per session; `block` (default; upgraded from `warn` by `ensureSsotMigration`) denies both reads and edits (exit 2) unless the user explicitly asked for docs in the current session (`session.asked_at`). Built `product_docs` take precedence over `human_docs` and are always allowed. `aw-memory docs intent` is retired and does not unlock internal docs. |
| `human_docs` | `["docs/**"]` | Up to 100 project-relative path globs (`**` any depth, `*` one segment; no leading `/` or `..`) for the internal docs that count, on top of every doc memory has imported. Instruction files, READMEs outside `docs/`, and tool directories never count. |
| `product_docs` | `[]` | Up to 100 project-relative path globs for built product/API documentation frameworks exempted from `docs_access`. `defaultPolicy()` / `scaffold` writes `[]`, `detectBuiltDocSurfaces` evaluates built frameworks dynamically at runtime in hooks, and `ensureSsotMigration` adds detected globs to `policy.yaml` when present (Docusaurus, Astro Starlight, Fumadocs/Nextra, VitePress, MkDocs, Sphinx/Breathe, mdBook, Antora, DocFX, Sandcastle, Mintlify/Fern, TypeDoc, Doxygen, OpenAPI/Swagger/Redoc/Scalar, Storybook, Widgetbook). |
| `boot` | `lite` | `lite` (default) injects the compact session card (`<= 2,000` chars); `full` injects the full retrieval-ranked boot text. |
| `watchdog` | `{"enabled": true, "warn": 150000, "handoff": 200000}` | Context-window token watchdog (`enabled`, `warn` < `handoff` positive integers). |

`context.docs_access` defaults to `block` for new policies and is upgraded
from `warn` automatically by `ensureSsotMigration`. To relax a project to
`warn` or `off`, set `"docs_access": "warn"` (or `"off"`) in
`.aw/memory/policy.yaml` and run `aw-memory validate`. Make sure the hooks
include the prompt and pre-tool-use hooks (`aw-memory hooks install`;
`aw-memory hooks status` shows them).

## Adoption Guidance

- Start in `warn-only`. Move to `block-capable` only after the warnings have
  been accurate for a while, and only for rules the project owner chose.
- Put owner or operator commands in `human_only_commands` or in an accepted
  `operator_action` record. `needs_human` is not a permission grant; a human
  still runs or approves the action.
- Keep `auto_review.allow_auto_block` false unless the owner has reviewed how
  auto-review behaved for a while; automatically accepted records then warn
  instead of block until a human reviews them.
- Keep semantic judgement on. It only merges with confirmation, warns at most,
  and suggests; if suggestions are noisy, raise `suggest_threshold` rather
  than turning it off.
- Keep `freshness` on. Turning it off hides changed evidence instead of fixing
  it. If rechecks escalate too often, cite short line ranges with a quote, so
  moved text is re-anchored instead of flagged.
- Keep scheduled upkeep on and leave `steps` at the default. If a nightly run
  is too slow, lower `time_budget_s` rather than dropping steps; skipped
  review work simply carries over to the next night.
- `context.docs_access` defaults to `block` (symmetric read and write block on
  internal `human_docs` unless the user asks in the session), while built
  `product_docs` detected by `detectBuiltDocSurfaces` remain editable normally.
  Lower `docs_access` to `warn` only if a repository has non-standard internal
  docs that are intentionally not yet backed by memory.
- Keep the policy project-neutral in shared templates. Project-specific paths
  and commands belong in the consuming project's own `policy.yaml`.
