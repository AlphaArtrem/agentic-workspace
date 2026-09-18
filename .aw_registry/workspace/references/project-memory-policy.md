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
lexical adapter only and results match earlier releases. Filters for status,
type, currency, and validity always run before any adapter, so an adapter can
reorder eligible records but cannot add superseded, rejected, candidate, or
unknown records. See Retrieval in [project-memory-model](project-memory-model.md).

```json
{
  "version": 1,
  "retrieval": {
    "rrf_k": 60,
    "adapters": {
      "embeddings": { "enabled": true, "provider": "local", "weight": 0.5, "min_score": 0.2 },
      "code-graph": { "enabled": true, "files": "git", "weight": 0.5 }
    }
  }
}
```

| Field | Default | Contract |
| --- | --- | --- |
| `rrf_k` | `60` | Reciprocal rank fusion constant, integer 1 to 1000. |
| `adapters.embeddings.enabled` | `false` | Turns on semantic ranking. |
| `adapters.embeddings.provider` | `local` | `local` is a built-in hashed-token model with no network or dependency. `command` runs `command`. |
| `adapters.embeddings.command` | none | Required for `provider: command`. An argv array run without a shell in the project root. It reads `{"model", "texts"}` as JSON on stdin and writes `{"vectors": [[...], ...]}`. |
| `adapters.embeddings.model` | none | Passed to the command as `model`. |
| `adapters.embeddings.min_score` | `0.2` | Cosine similarity below this is not a hit. |
| `adapters.code-graph.enabled` | `false` | Turns on code-reference ranking from paths and symbols in statements and evidence. |
| `adapters.code-graph.files` | `records` | `git` also resolves query words against `git ls-files`. |
| `adapters.code-graph.command` | none | Optional argv. It reads `{"query"}` and writes `{"files": [...], "symbols": [...]}`, for example a wrapper around a code-structure tool. |
| `adapters.*.weight` | `0.5` | Fusion weight, above 0 and at most 1. The lexical adapter always has weight 1. |
| `adapters.*.timeout_ms` | `10000` | Command timeout, 100 to 120000. |

An adapter whose command or git call fails is reported and skipped for that
call, and the other adapters still answer. An invalid `retrieval` section is a
policy error, so `boot`, `search`, and `tool find` exit 1 like `guard` does.
The `command` argv goes through the same secret checks as the rest of the
policy. Whether a command reaches the network is the project's decision.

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

## Adoption Guidance

- Start in `warn-only`. Move to `block-capable` only after the warnings have
  been accurate for a while, and only for rules the project owner chose.
- Put owner or operator commands in `human_only_commands` or in an accepted
  `operator_action` record. `needs_human` is not a permission grant; a human
  still runs or approves the action.
- Keep the policy project-neutral in shared templates. Project-specific paths
  and commands belong in the consuming project's own `policy.yaml`.
