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

`aw-memory init` writes this file when none exists and never overwrites an
existing one.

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

## Fields

| Field | Required | Contract |
| --- | --- | --- |
| `version` | yes | Must be `1`. |
| `mode` | no | `warn-only` (default) reports every `block` as `warn`. `block-capable` lets blocks stand. |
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
  split on `&&`, `||`, `;`, `|`, and newlines, whitespace is collapsed, and
  leading `VAR=value` assignments are dropped. A pattern matches a prefix that
  ends on a word boundary, and `*` matches any text. `git push --force` matches
  `git push --force origin main` but not `git push --force-with-lease`.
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
    "adapters": {
      "embeddings": { "enabled": true, "provider": "auto", "weight": 0.5, "min_score": 0.2 },
      "code-graph": { "enabled": true, "files": "git", "weight": 0.5 }
    }
  }
}
```

| Field | Default | Contract |
| --- | --- | --- |
| `rrf_k` | `60` | Reciprocal rank fusion constant, integer 1 to 1000. |
| `adapters.embeddings.enabled` | `false` | Turns on semantic ranking. |
| `adapters.embeddings.provider` | `local` | `local` is a built-in hashed-token model with no network or dependency. `command` runs `command`. `ollama` calls a local Ollama server (`OLLAMA_HOST`, default `http://127.0.0.1:11434`). `voyage` calls the Voyage AI API with the key from `VOYAGE_API_KEY`. `auto` picks ollama, then voyage, then local at run time (see Retrieval in the model reference). |
| `adapters.embeddings.command` | none | Required for `provider: command`. An argv array run without a shell in the project root. It reads `{"model", "texts"}` as JSON on stdin and writes `{"vectors": [[...], ...]}`. |
| `adapters.embeddings.model` | provider default | Passed to the command as `model`; the model for `ollama` (default `nomic-embed-text`) or `voyage` (default `voyage-4`). Not allowed with `local` or `auto`. Changing it invalidates the vector cache. |
| `adapters.embeddings.batch_size` | `64` | Texts per HTTP request, 1 to 1000. |
| `adapters.embeddings.max_retries` | `2` | Retries for retryable statuses and network errors, 0 to 5. |
| `adapters.embeddings.min_score` | `0.2` | Cosine similarity below this is not a hit. |
| `adapters.code-graph.enabled` | `false` | Turns on code-reference ranking from paths and symbols in statements and evidence. |
| `adapters.code-graph.files` | `records` | `git` also resolves query words against `git ls-files`. |
| `adapters.code-graph.command` | none | Optional argv. It reads `{"query"}` and writes `{"files": [...], "symbols": [...]}`, for example a wrapper around a code-structure tool. |
| `adapters.*.weight` | `0.5` | Fusion weight, above 0 and at most 1. The lexical adapter always has weight 1. |
| `adapters.*.timeout_ms` | `10000` | Command or HTTP request timeout, 100 to 120000. |

An adapter whose command or git call fails is reported and skipped for that
call, and the other adapters still answer. An invalid `retrieval` section is a
policy error, so `boot`, `search`, and `tool find` exit 1 like `guard` does.
The `command` argv goes through the same secret checks as the rest of the
policy. Whether a command reaches the network is the project's decision. There
is no field for an API key or host: keys come from the environment at call
time and are never stored, logged, or cached.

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
`aw_memory_report`), `aw-memory maintain`, and `aw-memory compact`. Without it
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
`{"trigger": ["session-end", "post-commit"], "ai": {"provider": "auto"}}`.

```json
{
  "version": 1,
  "auto_review": {
    "trigger": ["session-end", "post-commit"],
    "low_risk_types": ["script", "workflow", "result", "experiment", "failure"],
    "low_risk_commit_artifacts": true,
    "min_confidence": 0.8,
    "allow_auto_block": false,
    "limit": 25,
    "timeout_ms": 120000,
    "ai": {
      "provider": "auto",
      "model": "claude-haiku-4-5-20251001",
      "escalation_model": "claude-opus-5",
      "timeout_ms": 30000,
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
| `min_confidence` | `0.8` | AI confidence (0.5 to 1) a high-risk item needs to be accepted. |
| `allow_auto_block` | `false` | When false, the guard caps every record accepted by reviewer `auto` at `warn`. Set true only when the project owner accepts that an automatically reviewed record can stop an action. |
| `limit` | `25` | Candidates per run (1 to 500); the rest wait for the next run. |
| `timeout_ms` | `120000` | Time box of a background run (1000 to 600000). No new candidate starts after it, and AI calls are cut to the time left. |
| `ai.provider` | `none` | `none`, `auto` (anthropic when `ANTHROPIC_API_KEY` is set at run time, else none), `anthropic`, or `command`. |
| `ai.model` | `claude-haiku-4-5-20251001` | Model for low-risk items. |
| `ai.escalation_model` | `claude-opus-5` | Model for high-risk items. |
| `ai.command` | none | argv run without a shell, required for `command`: it gets `{"version": 1, "kind": "aw-memory.auto-review", "model", "high_risk", "instructions", "input", "request"}` on stdin and must print exactly `{"verdict", "confidence", "reason"}`. |
| `ai.timeout_ms` | `30000` | Per-call timeout (1000 to 300000). |
| `ai.max_retries` | `2` | Retries (0 to 5) for 408, 409, 429, 5xx, 529, and network errors (anthropic only). |
| `ai.max_response_bytes` | `65536` | Response size cap (1024 to 1048576); a larger answer escalates. |
| `ai.max_evidence_chars` | `8000` | Total evidence excerpt characters sent (500 to 50000), after redaction. |

There is no field for an API key, and unknown fields are errors: the anthropic
provider reads `ANTHROPIC_API_KEY` from the environment of the process that
runs the review and never stores, logs, or prints it. Choosing `anthropic` or
`auto` sends redacted, size-capped evidence excerpts and related accepted
records to the Anthropic API; `command` sends them wherever the command does.
Leave `provider` at `none` when project content must not leave the machine.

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
    "steps": ["freshness", "auto-review", "embeddings", "index", "projections", "doc-blocks", "docs-drift", "compaction", "digest", "report"]
  }
}
```

| Field | Default | Contract |
| --- | --- | --- |
| `enabled` | `true` | When false, `aw-memory upkeep` (scheduled, catch-up, or by hand) does nothing and exits 0, `schedule install` installs nothing, and no catch-up starts. |
| `time` | `null` | Local time of the nightly run as 24-hour `HH:MM`, written into the schedule by `schedule install`. `null` derives a fixed time between 02:00 and 04:59 from the project path. The CI workflow uses the same time in UTC. Re-run `schedule install` after changing it. |
| `time_budget_s` | `600` | Seconds for the slow steps (30 to 3600): freshness, auto-review, and embeddings are skipped once it is spent, and AI and embedding calls are cut to the time left. `--time-budget` overrides it for one run (1 to 3600). |
| `catch_up_hours` | `0` | When above 0 (at most 720), the session-start hook starts a background upkeep run if the last one finished longer ago than this or never ran. `0` turns catch-up off. |
| `steps` | all | Which steps run, from `freshness`, `auto-review`, `embeddings`, `index`, `projections`, `doc-blocks`, `docs-drift`, `compaction`, `digest`, `report`; they always run in that order. Validation always runs and is not listed. Leaving a step out shows it as `disabled`. |

Unknown fields, a malformed `time`, an out-of-range number, an unknown or
duplicated step, and `validate` in `steps` are errors. The steps themselves
follow their own sections: `freshness`, `auto_review`, `semantic` and
`retrieval` (embeddings), and `maintenance` (the doc set and compaction age).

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
- Keep the policy project-neutral in shared templates. Project-specific paths
  and commands belong in the consuming project's own `policy.yaml`.
