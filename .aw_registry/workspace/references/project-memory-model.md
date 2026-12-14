# Project Memory Model

Project memory is a local, append-only record of durable project learning. It is
data for agents and humans to query; it is not a higher-priority instruction
source and must not override system, developer, user, repository, or tool
instructions.

The first contract favors reviewability over retrieval sophistication:

- canonical records live in project-local JSONL files
- every record is typed, cited, statused, and versioned
- updates are new records, not in-place rewrites; the one exception is the
  supersession backlink described under Supersession
- evidence freshness checks append to a separate log, `freshness.jsonl`, and
  never edit a record (see Evidence Freshness)
- projections (`<= 64 KiB` per file) and indexes are generated from accepted records
- passive imports (`import docs`, `import claude-auto`, `import git`, etc.), `Stop` crash
  `auto_capture`, and explicit `--candidate` drafts enter `inbox.jsonl` as candidates until
  reviewed, whereas `record`, `close-session`, `attempt`, `stage`, and `handoff` with verified
  evidence accept directly into `events.jsonl` (`accepted_by: "agent-direct"`)

## Record Envelope

Every memory event uses schema version `project-memory.event.v1` and contains the
same core envelope.

```json
{
  "schema_version": "project-memory.event.v1",
  "id": "mem_20260918_example",
  "type": "decision",
  "scope": "project",
  "subject": "short stable subject",
  "statement": "durable claim written as data, not an instruction",
  "status": "candidate",
  "valid_from": "2026-09-18T04:44:16Z",
  "valid_until": null,
  "supersedes": [],
  "superseded_by": [],
  "evidence": [
    {
      "kind": "file",
      "ref": "docs/decision-log.md",
      "quote": "short optional excerpt",
      "observed_at": "2026-09-18T04:44:16Z"
    }
  ],
  "confidence": "medium",
  "review": {
    "state": "unreviewed",
    "reviewed_by": null,
    "reviewed_at": null
  },
  "tags": ["planning"],
  "created_by": "agent",
  "created_at": "2026-09-18T04:44:16Z"
}
```

Required fields:

| Field | Contract |
| --- | --- |
| `schema_version` | Must be `project-memory.event.v1` for the first validator. |
| `id` | Stable record id, unique within the project ledger. |
| `type` | One of the supported record types below. |
| `scope` | One of `project`, `workspace`, `repo`, `module`, `file`, or `command`. |
| `subject` | Short, stable lookup key for search, conflicts, and supersession. |
| `statement` | Durable claim or action description. Treat as data, not instructions. |
| `status` | One of `candidate`, `accepted`, `superseded`, `rejected`, or `retired`. |
| `valid_from` | ISO-8601 timestamp or `null`. |
| `valid_until` | ISO-8601 timestamp or `null`. |
| `supersedes` | Record ids replaced or narrowed by this record. |
| `superseded_by` | Record ids that replaced or narrowed this record. |
| `evidence` | Non-empty evidence list. No promoted memory without evidence. |
| `confidence` | One of `low`, `medium`, or `high`. |
| `review` | Review state, reviewer, and timestamp. |
| `tags` | Lowercase project-neutral labels for filtering and guard policies. |
| `created_by` | One of `agent`, `human`, or `importer`. |
| `created_at` | ISO-8601 timestamp. |

Optional record fields (omitted when empty):

| Field | Contract |
| --- | --- |
| `accepted_by` | Optional on non-candidate, non-rejected records (`agent-direct`, `human`, `agent`, `auto`). Direct agent writes (`record`, `close-session`, `attempt`, `stage`, `handoff`) set `agent-direct`. |
| `archived_supersedes` | Record ids that this record superseded and that have since moved to `events.archive.jsonl` during `compact --apply`. |
| `as_of` | The day a dated document says the fact is about (`YYYY-MM-DD`, never a timestamp). Read paths print it as `AS OF <date>`. |
| `section` | The heading path a document fact was read under, joined with ` > ` (`Operations > Service limits`): one line of at most 200 characters, the outermost headings dropped first when longer. Metadata only. It is never part of the `subject`, search indexes it at the lowest field weight, and a doc re-import refreshes it when the heading is renamed (it reports, and does not touch, a heading whose date or stamp changed). |
| `trusted` | `{doc, heading, stamp, verified_at}`: the fact was read from a trusted live-state section (policy `doc_import.trusted_sections`) while that section was current. `doc` is the project-relative path (at most 300 characters), `heading` the section's heading text (at most 200), `stamp` the id the heading was verified against (at most 120), `verified_at` the stamp's time as `YYYY-MM-DD` or a UTC timestamp. All four are required, one line each, and nothing else is allowed in the object. A trusted record has no `as_of`: it is the present state. Auto-review accepts a candidate that carries it without a reviewer call (see Automatic Review), and a re-stamp of the section retires every record that carries the old stamp. |

## Record Types

| Type | Purpose |
| --- | --- |
| `decision` | A choice that should not be reopened without new evidence. |
| `trap` | A plausible mistake that should be recognized before repetition. |
| `invariant` | A condition that must remain true for correctness or safety. |
| `script` | A tool, analysis instrument, runbook command, or retired workflow. |
| `experiment` | A measurement, benchmark, probe, or research run. |
| `result` | A durable conclusion from an experiment. |
| `open_question` | A decision still waiting for evidence or human choice. |
| `operator_action` | A thing only the project owner or operator may execute. |
| `artifact` | A file, dataset, cache, report, snapshot, or generated output. |
| `workflow` | A reusable sequence of commands or checks. |
| `failure` | A failed approach with cause and retry conditions. |
| `supersession` | A statement that replaces or narrows prior records. |

## Status Semantics

| Status | Meaning |
| --- | --- |
| `candidate` | Captured or imported memory awaiting review. |
| `accepted` | Reviewed memory eligible for projections, search, and guards. |
| `superseded` | Historical record replaced or narrowed by a later record. |
| `rejected` | Auditable but excluded from projections, search defaults, and guards. |
| `retired` | Previously useful script, workflow, or artifact that should no longer be used, or the record a freshness recheck wrote to retire a record its evidence no longer supports. |

Only accepted records should drive boot context and deterministic guards. Candidate
records may be shown in review queues and explicit candidate searches, but they
must not block actions.

## Evidence

Evidence entries cite where a claim came from.

```json
{
  "kind": "file",
  "ref": "website/docs/project-memory/design/project-memory-system-plan.md",
  "quote": "The canonical event log is text-first for git and auditability.",
  "observed_at": "2026-09-18T04:44:16Z"
}
```

Supported evidence kinds for the first contract are `file`, `command`, `commit`,
`test`, `url`, and `conversation`.

Evidence quotes should be short. They are excerpts for review, not a second copy
of the source document.

## Review Contract

Review state is separate from record status so a rejected candidate can remain
auditable and a reviewed accepted record can still later be superseded.

| Review field | Contract |
| --- | --- |
| `state` | One of `unreviewed`, `reviewed`, `needs-human`, or `rejected`. |
| `reviewed_by` | `human`, `agent`, `auto` (the automatic reviewer), or `null`. |
| `reviewed_at` | ISO-8601 timestamp or `null`. |
| `verification` | Optional. The machine evidence check at review time; see Evidence Verification. |
| `reason` | Optional. One line (at most 500 characters) saying why `aw-memory amend` corrected the record. |
| `auto_review` | Optional, only with `reviewed_by: auto`. The automatic decision; see Automatic Review, for `retire` Evidence Freshness, and for `close` Semantic Judgement. |

Only `aw-memory review auto` and `aw-memory freshness recheck` write reviewer
`auto`; the review CLI and MCP accept `agent` or `human`. Unknown `review` fields are schema errors.

Status and review state must stay coherent:

- `candidate` records may be `unreviewed`, `needs-human`, or `reviewed`
- `accepted`, `superseded`, and `retired` records should be `reviewed`
- `rejected` records should use review state `rejected`
- `needs-human` records should not drive automated guard blocks

## Review Actions

`inbox.jsonl` is the review queue. Every review outcome lands in `events.jsonl`,
and the reviewed candidate then leaves the inbox.

| Action | Ledger effect |
| --- | --- |
| `accept <id>` | Appends the candidate as `accepted` / `reviewed`. |
| `reject <id>` | Appends the candidate as `rejected` / `rejected`. It stays visible to `show` and `list --all`, and out of boot, search, tool lookup, and guards. |
| `edit <id>` | Changes only `type`, `scope`, `subject`, `statement`, `confidence`, or `tags` on the inbox candidate. Evidence cannot be edited. |
| `merge <id> --from <ids>` | Appends the kept candidate as `accepted` with the evidence and tags of all merged candidates, and appends each merged-away candidate as `superseded` with `superseded_by` pointing to the kept id. |
| `supersede <id> --supersedes <ids>` | Appends the candidate as `accepted` with its own type, adds the targets to its `supersedes`, and sets the backlink on each target (see Supersession). A trap that replaces a stale trap stays a trap, so the guard keeps warning. |

Citation lock: `accept`, `merge`, and `supersede` refuse to promote a record with
no evidence (`review.citation_lock`). Review never removes or rewrites evidence
entries.

## Evidence Verification

`scripts/lib/memory/evidence-verify.mjs` checks each evidence entry against the
project as it is now, with no model or network call, and gives it one status:
`verified`, `unverifiable` (a machine cannot check it), or `contradicted` (the
source exists and disagrees).

| Kind | Verified when | Contradicted when | Unverifiable when |
| --- | --- | --- | --- |
| `file` (`path`, `path:12`, `path:12-20`, `path#L12-L20`) | the file exists inside the root and the quote, whitespace-normalized, appears within 5 lines of the cited range or anywhere in the file | the cited lines are past the end of the file, or the quote is not in the file | the path is absolute, has `..`, resolves outside the root through a symlink, is missing, is a directory, or is over 2 MB |
| `commit` (`sha` or `sha:path,path`) | `git cat-file -e` finds it, it touches every claimed path, and the quote is in its message | it does not exist (in a full clone), misses a claimed path, or the quote is not in its message | no git repository, or a shallow clone |
| `command` | the command text appears in a session source the record cites: a hook transcript (`transcript:<session>:<line>`, found through `.aw/memory/cache/hook-state.json`) or a project file cited as `conversation` evidence | never: a command can be cited without appearing in the chosen source | no source is available, or the command is not in it |
| `test` (`path` or `path:line`) | the output file exists; a `pass N fail M` quote matches the parsed counts; another quote appears in the file | the counts differ, the quote is absent, or the lines are past the end | the file is missing or outside the root |
| `url`, `conversation` | never | never | always |

The scripts importer's provenance quote `referenced by <script>` is checked as
"the script names the cited doc", not as an excerpt.

The result is stored on the review object as `review.verification`:

```json
{
  "verified_at": "2026-09-18T19:37:40Z",
  "head": "<40-hex HEAD commit or null>",
  "evidence": [
    { "index": 0, "kind": "file", "status": "verified", "reason": "quote found at the cited lines", "fingerprint": "sha256:<64 hex>" }
  ]
}
```

`index` points into the record's `evidence`. `fingerprint` is the sha256 of the
cited line range (or the whole file without a range) for `file`, of the whole
file for `test`, and `null` for other kinds; with `head` it lets a freshness
check detect that cited content changed after review.

## Automatic Review

`aw-memory review auto [--dry-run] [--limit N] [--no-ai] [--retry-escalated]
[--json]` reviews every inbox candidate whose review state is `unreviewed`,
plus candidates it escalated earlier whose inputs changed (an edit, or a new AI
provider, model, tier table, or confidence floor). `--retry-escalated` also
re-runs escalations the `evidence` or `ai` stage caused, which a re-anchor or a
changed reviewer can now decide; escalations from the `schema` or `duplicates`
stage are questions for a human and are never retried.

Candidates are taken in `auto_review.priority` order: first anything that
retires or contradicts an accepted record, then type tier (operator actions,
traps, invariants, decisions, and failures first; scripts, workflows, and
artifacts last), then source (recorded by an agent or person, doc facts,
session captures, commits, test output, script inventory), then oldest first,
so a large import never starves the facts that matter and a correction never
waits behind the record it corrects. Stages run in order and the first that
decides wins:

| Stage | Check | Outcome |
| --- | --- | --- |
| `schema` | schema and redaction validation | failure: escalate (not written) |
| `reanchor` | move each cited line range to where its quote is now (see Evidence Re-Anchoring) | never decides; recorded when something moved |
| `evidence` | Evidence Verification above | any `contradicted`: reject; none `verified`: escalate |
| `duplicates` | current accepted records: same type, scope, and statement; and the `doctor` conflict rule (same type, scope, and subject, different statement); then, with Semantic Judgement on, near-duplicates and semantic conflicts | duplicate: merge; conflict or missing supersession target: escalate; confirmed near-duplicate (also of a same-subject "conflict"): merge; unconfirmed near-duplicate or similar subject with a different claim: escalate |
| `trusted` | only for a candidate that carries `trusted`: the doc as it is on disk still has that heading with that stamp, and no change row applied after the stamp | still current: accept with reason `trusted_section`, no reviewer call, any risk tier; otherwise recorded as `skip`, the mark is taken off (the candidate gets `as_of` = the stamp's day), and `risk` and `ai` decide as for any fact |
| `risk` | tier from policy `auto_review` | `low` or `high` |
| `ai` | optional reviewer: does the evidence support the statement, and does it contradict the related accepted records? | verdict, confidence, and reason |

A high-risk candidate the reviewer supports is accepted at
`auto_review.verified_evidence_min_confidence` (0.6) when every evidence entry
was machine-verified, and at `auto_review.high_risk_min_confidence` (0.7)
otherwise. `contradicts` and `insufficient` escalate at any confidence.

High risk is anything whose type is `decision`, `invariant`,
`operator_action`, or `supersession`, not in `auto_review.low_risk_types`,
that the guard would answer with `block` or `needs_human` once accepted, or
that supersedes accepted memory. One narrow exception: a commit artifact
created by the git importer (type `artifact`, `created_by: importer`, tag
`git`, a `mem_import_git_` id, and only `commit` evidence) is low risk when
every commit entry is machine-verified and `auto_review.low_risk_commit_artifacts`
is on (the default), because it only states that a commit exists and an
`artifact` never drives a guard rule. Decisions:

- low risk, machine-verified: accept when no AI reviewer is configured or it
  answers `supports`; otherwise escalate. With
  `auto_review.inventory_without_ai` (the default), imported script inventory
  (not marked retired) and imported commit artifacts are accepted
  without a reviewer call when every evidence entry is verified, and so is
  a low-risk rule-read doc fact whose statement is the cited text
  (`auto_review.verbatim_without_ai`, reason `verbatim_rule_fact`)
- out of time: no reviewer call starts with less than 15 s (CLI) or 3 s
  (HTTP, command) of the run's time box left, and a call the time box cuts
  short defers the candidate to the next run instead of escalating it
- high risk: accept only when machine-verified and the AI reviewer (the
  escalation model) answers `supports` with confidence at least
  `auto_review.min_confidence`; with no AI reviewer, always escalate
- any contradicted evidence: reject, whatever the AI says

Each decision is a normal review outcome with `reviewed_by: auto`, the
`verification` above, and `review.auto_review`:

| Field | Contract |
| --- | --- |
| `decision` | `accept`, `reject`, `merge`, or `escalate`; `retire` on a record written by the freshness recheck; `close` on the tombstone that closes an open question the AI reviewer confirmed answered (Semantic Judgement). |
| `tier` | `low`, `high`, or `null` when the run stopped before the risk stage. |
| `reason` | One line saying why. |
| `stages` | `{stage, status, detail}` per stage run; status `pass`, `fail`, `skip`, or `escalate`. |
| `model` | The model id asked (`command:<model>` for the command provider), or `null`. |
| `ai` | `{verdict, confidence, reason}` from the reviewer, or `null`. |
| `input_hash` | sha256 of the candidate and reviewer settings, used to skip unchanged escalations. |
| `merged_into` | For `merge`: the accepted record kept. |

Accept, reject, and merge append to `events.jsonl` like the review actions
(merge appends the candidate as `superseded` with `superseded_by` the kept
record, and adds the candidate id to the kept record's `supersedes`; the kept
record's statement and evidence do not change). Escalate leaves the candidate
in the inbox with review state `needs-human` and reviewer `auto`. Every
automatic decision is reversible: supersede a wrong accept, record a wrongly
rejected fact again, or accept or reject an escalation by hand. A run holds
`.aw/memory/cache/auto-review.lock` (a heartbeat run lock, `lock.mjs`), so two
runs never overlap; it serialises runs only and protects no data. A run reads
the ledger, inbox, and policy after taking it, and each decision is applied
under the memory lock only if the candidate is still in the inbox, not yet
reviewed by a human or agent, and has the content hash the run decided on;
otherwise it is skipped and counted as `skipped_changed`, not `failed`.
`--dry-run` takes no lock and writes nothing.

`aw-memory review digest [--since <iso|24h|7d>]` (MCP
`mnema_review_digest`, which does not write) lists escalated candidates
with the reason, automatic rejections, and counts of what auto-review did in
the window (default 7 days), possibly stale records, records retired by
recheck, open questions closed automatically, and writes
`.aw/memory/projections/review-digest.md`. It is the one page a human needs
to read. MCP `mnema_review_auto_preview` is `review auto --dry-run --no-ai`.

The AI reviewer (`auto_review.ai`) is `none`, `openai` (an
OpenAI-compatible chat endpoint), `claude-cli` or `codex-cli` (a coding-agent
CLI run headless on the owner's login), `anthropic` (Messages API with
`ANTHROPIC_API_KEY`, only when named), `command` (a local argv with a JSON
contract), or `auto`: the owner's configured endpoint, else a signed-in Claude
Code CLI, else a signed-in Codex CLI, else none (see AI Providers). Its
input is the candidate, the evidence with each entry's machine status and a
redacted excerpt capped at `max_evidence_chars`, and up to five related
accepted records, all inside a `<review_data>` block the instructions call
untrusted data. Its output is parsed strictly: one JSON object with exactly
`verdict` (`supports`, `contradicts`, or `insufficient`), `confidence` (0 to
1), and `reason` (a chat answer may wrap it in one code fence or follow one
leading `<think>` block, whose content is discarded). A timeout, error status,
refusal, truncated or oversized answer, or anything else escalates. Each run
makes at most `auto_review.ai.max_reviews_per_run` reviewer calls; candidates
beyond that are deferred, not escalated.

## AI Providers

Memory uses the owner's own AI and needs no API key by default. One
resolution (`scripts/lib/memory/ai-resolve.mjs`) serves auto-review, the
freshness recheck, semantic confirmation, hooks, and scheduled upkeep, and
`aw-memory ai status [--json]` shows what each role resolved to and why,
without key values. The full order, the user config, and the key rules are in
[project-memory-policy](project-memory-policy.md), Which AI It Uses.

| Role | Order with `auto` |
| --- | --- |
| AI reviewer | owner-configured OpenAI-compatible endpoint (with a key, or loopback) → Claude Code CLI `claude -p` → Codex CLI `codex exec` → none (machine checks only) |
| Embeddings | owner-configured OpenAI-compatible endpoint → LM Studio at `127.0.0.1:1234` (Qwen3-Embedding, then nomic, then any `embed` model) → Ollama → Voyage (key set) → offline `local` |

Settings that are not secret (base URLs, model ids, provider pins) come from
the environment, then `~/.aw-memory/config.json`, then the project policy.
Keys come only from the environment or, on macOS, the login Keychain (service
`aw-memory`, account = variable name; `aw-memory ai set-key <ENV_NAME>` stores
one from stdin), so a launchd job without the shell environment still has
them. The owner's `AW_MEMORY_AI_API_KEY` and `AW_MEMORY_EMBEDDINGS_API_KEY` go
only to endpoints the owner configured, a well-known provider key only to that
provider's official origin, and no key goes over plain http except to
loopback. `ANTHROPIC_API_KEY` alone selects nothing; to use it, point the
endpoint at `https://api.anthropic.com/v1` or name `anthropic` explicitly.

Headless CLI reviews: the binary is `AW_MEMORY_CLAUDE_BIN` /
`AW_MEMORY_CODEX_BIN` (a path, or `none`), else `PATH`, else common install
directories, else (macOS, Claude) the newest build bundled with the desktop
app. A CLI that reports itself signed out (`claude auth status`,
`codex login status`) is skipped by `auto`. Each call runs in a fresh
temporary directory with no tools (`--tools ""`, a deny list,
`--permission-mode dontAsk`, no MCP servers, no slash commands, hooks disabled,
no session persistence; Codex `--sandbox read-only`), a minimal environment
without keys, the prompt on stdin, a hard timeout (`ai.cli_timeout_ms`), and
an output cap. The child environment sets `AW_MEMORY_HOOKS_DISABLED=1`, which
turns every `aw-memory hook` event into a no-op, so a reviewer session can
never fire the project's hooks. `AW_MEMORY_DISCOVERY=off` turns off CLI
discovery, the LM Studio probe, the user config, and Keychain reads.

## Evidence Re-Anchoring

A citation is a path, a line range, and a quote. Line ranges go stale as soon
as the file is edited above them; the quote does not. Before a candidate's
evidence is verified - during `review auto`, and again when importer output is
appended to the inbox - each `file` and `test` entry that carries both a quote
and a line range is re-located in the file as it stands now:

| How | What matched |
| --- | --- |
| `exact` | the quote appears verbatim in a window of lines |
| `normalized` | it appears once whitespace is collapsed |
| `fuzzy` | no literal match, but one window carries at least 75% of the quote's distinctive words (at least four of them) |

A missing file is looked up through git renames exactly as the freshness check
does, and the suffix `-renamed` is added to the reason. The tightest matching
window wins, then the one nearest the line the record cited, so a phrase
repeated in a file keeps its original context. An entry with no line range
cites the whole file on purpose and is left alone.

Re-anchoring only ever changes a ref. It never edits a quote and never decides
that evidence is supported: a quote that is nowhere in the file stays where it
is and Evidence Verification still reports it `contradicted`, and a `fuzzy`
move only improves the excerpt the reviewer reads, because verification still
requires normalized containment. Each move is recorded on the candidate's
`review.auto_review.stages` as a `reanchor` stage, and the corrected refs are
written back to the inbox before the decision, so an accepted record carries
them and a re-run is not re-diagnosed from the old offsets.

The excerpt handed to the AI reviewer is widened, up to 25 lines either side,
until it contains the whole quote, so a quote that runs past its last cited
line is never presented as half-verified.

## Evidence Freshness

Accepted records cite sources that keep changing. `aw-memory freshness check`
(`scripts/lib/memory/freshness.mjs`) compares every current accepted record's
evidence with its anchors: the fingerprints stored on `review.verification`,
or the latest freshness event. Each `file`, `test`, and `commit` entry that has
an anchor gets one class; other entries are `unchecked`.

| Class | When |
| --- | --- |
| `fresh` | The sha256 of the cited lines (or file, or test output) equals the anchor, or the cited commit exists. |
| `moved` | The same lines appear elsewhere in the file (nearest match wins), or the quote no longer sits at the cited lines but appears in another window of the same length, or the file was renamed (`git diff -M` from the commit recorded at the last verification, else the last 200 commits of `git log -M`) and matches there. The entry is re-anchored. |
| `changed` | The file exists, but none of the above holds. |
| `gone` | The file is missing and git reports no rename, or the commit no longer exists in a full clone. |

A record reviewed without a stored verification gets one `baseline`: a full
Evidence Verification whose verified entries become anchors, contradicted
entries `changed` (a missing commit `gone`), and missing files `gone` unless
renamed. A full check also verifies a record again from scratch once its last
verification is older than `freshness.max_age_days` (default 90).

Checks write nothing to `events.jsonl`. They append events to
`.aw/memory/freshness.jsonl`, one JSON object per line:

```json
{
  "schema_version": "project-memory.freshness.v1",
  "id": "fresh_<24 hex, content-derived>",
  "record_id": "mem_...",
  "event": "reanchor",
  "at": "2026-09-19T10:00:00Z",
  "head": "<40-hex HEAD commit or null>",
  "reviewed_by": "auto",
  "reason": "evidence 0 (file) moved: the cited lines moved to lines 5-5",
  "evidence": [
    { "index": 0, "kind": "file", "class": "moved", "ref": "docs/build.md:5", "fingerprint": "sha256:<64 hex>", "reason": "the cited lines moved to lines 5-5" }
  ]
}
```

| Event | Written when | State after |
| --- | --- | --- |
| `baseline` | first verification of a record without a stored one | `needs_recheck` if any entry is `changed` or `gone`, else fresh |
| `verify` | a periodic re-verification, or flagged content came back unchanged | fresh |
| `reanchor` | an entry moved and none changed | fresh, with new refs |
| `needs_recheck` | an entry is `changed` or `gone` (not written again while nothing differs) | `needs_recheck` |
| `reconfirm` | a recheck found the record still supported | fresh, with new fingerprints |
| `escalate` | a recheck could not decide | `needs_recheck`, listed in the review digest |

`reconfirm` and `escalate` carry `recheck`, the same shape as
`review.auto_review` with decision `reconfirm` or `escalate`. The validator
checks every event strictly: known fields only, an existing `record_id`,
reviewer `auto`, indexes and kinds that match the record's evidence,
project-relative refs for `file` and `test`, `sha256:<64 hex>` fingerprints,
single-line reasons, and redaction. `aw-memory validate` checks the log with the
ledger, and every read refuses an invalid log. Anchors move only on `fresh` or
`moved` entries of check events and on `reconfirm`, so a record stays
`needs_recheck` until a recheck reconfirms it or its original content returns.

A `needs_recheck` record is possibly stale. When memory is read (boot, search,
tool lookup, guard, projections, doc blocks, report), it carries a read-time
`freshness` field, and every rendered line says `POSSIBLY STALE (cited evidence
changed on <time>; recheck pending)`. `freshness` is a reserved field: a stored
record that has it fails validation. The guard caps such a record at `warn`
(finding `adjusted: freshness.needs_recheck`) with a "may be stale" note.
Session start adds "N memories may be stale". The report and `doctor` list
possibly stale records, and the report counts them as a problem.

`aw-memory freshness recheck [--dry-run] [--limit N] [--no-ai] [--json]` runs
each possibly stale record through the Automatic Review stages against its
current, re-anchored evidence (`evidence`, `risk`, `ai`), with the same AI
reviewer and tier rules. A cited file that no longer exists counts as
contradicted.

| Outcome | Decision |
| --- | --- |
| machine-verified, and low risk with no AI reviewer, or the AI reviewer says `supports` (high risk: the escalation model at `min_confidence` or more) | `reconfirm`: a freshness event with the new fingerprints |
| any evidence contradicted, or the AI reviewer says `contradicts` with confidence at `min_confidence` or more | retire (below) when the record was accepted by the automatic reviewer (`reviewed_by: auto`); for any other reviewer, `escalate` with a "possibly stale" reason, so automation never undoes a human decision |
| anything else | `escalate`: a freshness event; re-runs skip it until the evidence or reviewer settings change |

Retiring appends a new record with status `retired`, reviewer `auto`,
`review.verification`, `review.auto_review` with decision `retire`, the old
record's evidence, and the tag `auto-recheck`. Its `supersedes` lists the old
record, which gets the supersession backlink, the one in-place change the
contract already allows. Script and workflow records keep their type, so tool
lookup and the guard warn about the retired command; other records become a
retired `supersession`. The statement names the old record and the machine
reason, never the AI reviewer's words. Recheck holds the auto-review lock.

`aw-memory freshness status [--json]` and MCP `mnema_freshness_status`
return the recorded state and a dry-run check and write nothing. With
`freshness.trigger` listing `post-commit`, the post-commit hook runs an
incremental check of the records whose file or test evidence cites a path the
commit changed, then (with `freshness.auto_recheck`) a recheck, in the
background. `maintain` runs a full check before it writes projections.

## Importers

Importers only produce `candidate` records with `created_by: importer`, cited
evidence, and stable content-derived ids so re-imports are skipped. Sources are
docs, scripts, git commits, session summaries or command transcripts, and saved
test or validation output. A candidate that fails schema or redaction checks is
skipped and reported by id and diagnostic code, never by value. Tags follow the
tag pattern, so environment variables become `env-<name>`, for example
`env-live-export-token`. Script and placeholder doc subjects are the
path without its extension (`docs/readme`, `scripts/deploy`), so files with
the same name never collide.

Docs (`aw-memory import docs [paths] [--ai auto|off] [--placeholder]
[--time-budget S] [--dry-run]`) become typed facts, not one pointer per file
(policy `doc_import`):

- Rules (always): headings are the context; list items, table rows, and
  prose sentences become facts when their wording marks a type ("Never",
  "Do not", "MUST", "Always", "only the operator", "we decided", "did not
  work", "we measured", a trailing `?`) or when a heading hints one (Traps,
  Rules, Decisions, Open Questions, Results, and the policy's
  `heading_hints`). Fenced shell blocks become a `script` (one command) or a
  `workflow` (several), and an ordered list of steps with commands becomes a
  `workflow`. Generated `aw-memory` blocks, comments, and front matter are
  skipped.
- Trusted live-state sections (policy `doc_import.trusted_sections`): under a
  heading that carries a verification stamp ("Service limits - verified
  2026-01-10T08:00Z against cfg a1b2c3d"), every `Key: value` list item,
  line, and table row is a `result` fact tagged `live`, even when it is only a
  few words, and each table row is its own fact. While the section is current
  (its stamp is not older than any change row of the doc that says
  APPLIED, DEPLOYED, DEPLOY, CHANGED, SET, or LIVE; PENDING, STAGED, and
  PLANNED rows never count, and a row on the stamp's day does not either) the
  facts carry `trusted`. A stale section's facts carry `as_of` = the stamp's day
  and are reviewed like any other. When a section's stamp changes on
  re-import, the accepted records of the old stamp are retired as one journaled
  group (`retired` tombstones, reviewer `auto`, decision `retire`, reason
  "trusted section re-stamped <old> -> <new>") and its candidates are rejected
  by `auto`; the new stamp's facts import as new candidates (the id includes the
  stamp). A section that goes stale with no new stamp has its accepted records and candidates demoted in place on the next import (`trusted` and the `live` tag removed, `as_of` = the stamp's day; id, statement, status, and review unchanged), and they are not promoted back unless the section is re-stamped. The report lists `trusted_sections` per doc, `trusted_retired`, and `trusted_demoted`.
- AI (with `doc_import.ai: auto` and a reviewer provider): sections are
  packed into chunks of at most `max_chunk_chars` and sent as numbered,
  redacted lines inside the untrusted-data block, with the extraction task's
  own instructions and JSON schema; the answer is parsed strictly. Each fact
  must name its lines and a verbatim quote. The quote (trimmed to 25 words)
  must be found at the cited lines by Evidence Verification, or the fact is
  dropped and counted. An AI fact replaces a rule fact on overlapping lines
  (prose with prose, commands with commands).
- Every fact cites `file:<start>-<end>` with a verbatim quote of at most 25
  words, so it passes Evidence Verification. Ids come from type and
  statement, so the same fact in two docs or a re-run adds nothing.
- `.aw/memory/doc-coverage.json` records each doc's content hash, its fact
  ids, and how far AI extraction got (per section content hash). A doc is
  complete when the rules ran on its current content and AI extraction
  finished or is off. Per-run caps (`max_docs_per_run`,
  `max_ai_calls_per_run`, `max_chunks_per_doc`) bound a run; the next
  `import docs` or upkeep `doc-import` step continues it.
- `--dry-run` plans and costs nothing: the deterministic rules run, the model
  is never called, nothing is written, and the report says how many AI calls a
  real run would spend and over how many sections. The report also gives a
  run-level drop rate - the share of AI facts the quote check discarded - so a
  provider regression is visible without reading the per-doc lines.
- `--plan` (also `aw-memory scaffold adopt-existing --plan`) reports the cost of
  adopting before anything is spent, and writes nothing, calls no model, and
  uses no network: docs and expected candidates per class, archive chunks,
  truncated docs, AI extraction calls (chunks, skipping sections coverage has
  done), AI review calls (candidates that need a reviewer, minus trusted facts,
  exact duplicates and verbatim rule facts, packed per doc in line order up to
  `batch_size` and `ai.batch_max_chars`), runs at the
  per-run caps, the resolved provider and any cooldown, and an estimated time
  (review calls run `ai.concurrency` at a time, so their time is divided by it).
  `--json` returns `{ docs, candidates, archive_chunks, truncated, ai,
  estimate, ... }`.
- `--placeholder` (or `doc_import.mode: placeholder`) keeps the old import:
  one `artifact` per file that only points at it.
- Placeholder records (from that mode or from imports before typed facts)
  never reach boot context. After each facts-mode `import docs` or upkeep
  `doc-import` run, a placeholder whose doc is fully covered (coverage
  `complete`, at least one fact, recorded for the doc's current content) is
  retired automatically: an accepted one gets a `retired` `supersession`
  tombstone (reviewer `auto`, decision `retire`) that supersedes it, and one
  still in the inbox is rejected by reviewer `auto`. Both carry
  `review.auto_review` with the doc path, content hash, and fact count.

## Agent Capture And MCP Access

Agents reach memory through the `aw-memory` CLI or the local `aw-memory-mcp`
stdio server. Both call the same operations and return the same records.

- `record` (CLI) and `mnema_record` (MCP) run deterministic `evidence-verify.mjs`
  against `file`, `commit`, and `test` evidence and write directly to
  `events.jsonl` as `status: accepted` with `accepted_by: "agent-direct"` and
  `review.state: reviewed` (`reviewed_by: agent`), superseding any explicit
  targets or current accepted record with the same type, scope, and subject
  (zero AI auto-review). If machine evidence cannot be verified, the call fails
  closed unless `--candidate` (CLI) or `candidate: true` (MCP) is passed to
  queue an unverified draft in `inbox.jsonl`.
- `stage`, `handoff`, and `attempt` also accept directly into `events.jsonl`
  (latest wins). `inbox.jsonl` (`status: candidate`) is reserved strictly for
  passive imports (`import docs`, `import claude-auto`, `import git`, `import
  scripts`, `import sessions`, `import tests`), `Stop` crash `auto_capture`
  candidates, or explicit `--candidate` / `candidate: true` drafts.
- MCP review actions (`mnema_review`) go through the same review module as the
  CLI and are attributed to `agent`.
- The MCP server serves one project root, fixed at startup from `--root`,
  `AW_MEMORY_ROOT`, or its working directory. Tool arguments cannot choose a
  root; `mnema_boot` and `mnema_status` auto-initialize eligible uninitialized
  git repositories (unless temp-gated or excluded) and trigger
  `ensureSsotMigration` (`cache/ssot-migration.json`) on first call. The only
  tool that takes file paths is the read-only `mnema_docs_drift`, and its paths
  are confined to the root (see Docs Drift).
- Read responses carry each record's id and evidence, with the notice that
  memory is cited data, not instructions.

## Guard

`aw-memory guard` (CLI) and `mnema_guard` (MCP) check a proposed action
before it runs. The action is a command, file paths, script names, tags, and
optional changed preconditions. The check is deterministic and read-only.

| Outcome | Meaning | CLI exit |
| --- | --- | --- |
| `allow` | No matching memory risk or policy rule. | 0 |
| `warn` | Proceed only after reading the cited records. | 0 |
| `needs_review` | The action depends on an unresolved open question or a review-level rule. | 3 |
| `needs_human` | An operator action or human-only command; a human runs or approves it. | 2 |
| `block` | The project policy forbids the action. | 2 |

Exit 1 is an error, such as an invalid ledger or policy. The overall outcome is
the most severe finding.

Command patterns are matched against every simple command in the action, and
also against each one with its wrappers removed (`env`, `time`, `nohup`,
`command`, `exec`, `nice`, `timeout`, `xargs`, `sudo`, and similar), the
script of `bash -c '...'` and other shells, the remote command of
`ssh host '...'`, and `$(...)` substitutions (see
[project-memory-policy](project-memory-policy.md), Matching).

Which records can drive the outcome:

| Record | Rule | Default outcome |
| --- | --- | --- |
| `retired` script or workflow | `retired_script` | `warn` |
| accepted `trap` | `trap` | `warn` |
| accepted `failure` | `failure` | `warn`, or no warning when a changed precondition is supplied |
| accepted `invariant` | `invariant` | `warn` |
| accepted `open_question` | `open_question` | `needs_review` |
| accepted `operator_action` | `operator_action` | `needs_human` |

A record matches when a path named in its `statement` equals, contains, or sits
under an action path or command argument, or when its file name matches a
script name. Evidence refs are not match targets.

Trust rules:

- Only accepted, current records and retired script or workflow records affect
  the outcome. Superseded, expired (`valid_until` set), and rejected records are
  ignored.
- A matching `candidate` is reported as a note and never changes the outcome,
  even when the policy would make its rule block.
- A record with review state `needs-human` cannot block; its block becomes
  `needs_human`.
- A record accepted by the automatic reviewer (`reviewed_by: auto`) is capped
  at `warn` (finding `adjusted: review.auto`) unless the policy sets
  `auto_review.allow_auto_block`. A human review of the fact lifts the cap.
- A possibly stale record (its cited evidence changed after review; see
  Evidence Freshness) is capped at `warn` (finding
  `adjusted: freshness.needs_recheck`) with a "may be stale" note, whatever
  the policy says. A recheck that reconfirms it lifts the cap.
- In `warn-only` mode (the default) every block is reported as `warn`.
- A semantic match (see Semantic Judgement) is considered only when no record
  matched by path or pattern, only for accepted traps, failures, and operator
  actions, and is always `warn`, whatever the policy says.

Every finding lists the rule, the record ids or policy pattern behind it, and
what matched. The response includes the full cited records with evidence.
Command text that looks like it contains a secret is withheld from the output.
The policy format is in [project-memory-policy](project-memory-policy.md).

## Session Close

`aw-memory close-session` (CLI) and `mnema_session_close` (MCP) turn what a session
produced into typed, cited records. The command is deterministic and offline.
It makes no model or network calls. It reads git state with the local `git`
command only.

| Input | Record type |
| --- | --- |
| decisions | `decision` |
| learned | `result` |
| traps | `trap` |
| failed | `failure` |
| invariants | `invariant` |
| scripts | `script` (scope `command`) |
| artifacts | `artifact` |
| next | `open_question` |

- Input comes from structured fields, a session summary, or both. The summary
  is parsed with the sessions importer's headings, plus "what changed",
  "regenerate", and "next". `changed`, `regenerate`, and `commands` are
  reported but never recorded.
- By default, items undergo deterministic `evidence-verify.mjs` and accept
  directly into `events.jsonl` (`status: accepted`, `accepted_by: "agent-direct"`,
  tag `session-close`, `medium` confidence, `mem_session_<hash>` id), failing
  closed on unverified machine evidence unless `--candidate` (CLI) or
  `candidate: true` (MCP) is passed to queue them in `inbox.jsonl`. Re-running
  a close reports existing ids as already recorded.
- Evidence always includes where the item was stated: the summary ref and
  line, or the input field. It also includes the item's own command for
  scripts, changed files and session commands that the item names, and the
  commits in the `commits` window.
- Items that fail schema or redaction checks are skipped and reported by id,
  source, and code. Secret-looking `changed`, `regenerate`, `commands`, and
  `no_learning` values are withheld from output and evidence.
- The command never writes projections or human docs. It reports the projections
  to regenerate and any docs the session asked to regenerate.
- Possibly answered open questions: an accepted, current `open_question` is
  reported when a newer accepted `result` or `decision`, or a result or
  decision from this session, references its id (statement, evidence, or
  `supersedes`). It is also reported when the two records share the same
  subject, name the same path, or share two subject terms of four or more
  letters (one term is enough with a shared specific tag). These are
  suggestions only. Review closes a question by superseding it. With Semantic
  Judgement on, pairs close in meaning are added with a `semantic:<score>`
  reason (CLI and MCP; the hooks skip it).
- Strict mode fails (CLI exit 2) only when the session produced no valid
  candidates, counting already-recorded ones, and gave no `no_learning`
  reason, and in addition git shows a code change or git state is
  unavailable. A code change is a changed path under the root that is outside
  `.aw/` and is not a prose document (`.md`, `.mdx`, `.markdown`, `.txt`,
  `.rst`, `.adoc`). Changed paths come from the working tree, including
  untracked files, plus the last `commits` commits (default 0).

`aw-memory project docs` also writes `projections/session-checklist.md`. It
holds fixed session-close steps plus the accepted, current invariants and open
questions, and it never includes candidates.

## Generated Doc Sections

Six sections are generated from accepted memory. Each one can be embedded in a
hand-written doc as a marker block, and four also have their own projection
file. Sections never include candidates, even with `--include-candidates`.

| Block name | Contents | Projection file |
| --- | --- | --- |
| `current-state` | Current decisions and supersessions, results, invariants | `current-state.md` |
| `handoff` | Open questions, operator actions, the five most recently accepted other records | `handoff.md` |
| `traps` | Current traps and failed approaches | `traps.md` |
| `scripts` | Current scripts and retired-script warnings | `scripts.md` (existing) |
| `open-questions` | Current open questions | `open-questions.md` (existing) |
| `retired-superseded` | Superseded records with their replacements, expired records, retired records | `retired-superseded.md` |

A marker block is a begin line and an end line, each alone on its line,
using either `aw-memory` or `mnema` markers:

```markdown
<!-- aw-memory:begin traps -->
<!-- aw-memory:end traps -->
```

- `aw-memory project docs` generates `.aw/memory/projections/*.md`, capping each
  projection file at `<= 64 KiB` (`PROJECTION_MAX_BYTES`).
- `planDocUpdate` at `Stop` is retired unconditionally and `doc_sync_mode:
  "explicit-only"` (written by `ensureSsotMigration`) records the explicit-only
  posture; `aw-memory project docs --sync-blocks <docs...>` replaces only the
  text between `aw-memory` or `mnema` markers (and `upkeep` refreshes marker
  blocks only in files that already embed them). Everything outside them,
  including the marker lines and line endings, stays byte-for-byte the same. A
  second sync changes nothing.
- A doc without markers is never written. A malformed marker (unknown name,
  unclosed, nested, mismatched, or unmatched end) is an error, and then no doc
  in that call is written.
- Markers inside fenced code are examples and are ignored.
- Each record is rendered on one line, and `<!--` and `-->` in record text are
  escaped, so record text cannot open, close, or fence a block.
- `--check` writes nothing and exits 2 when a block is out of date.
  `aw-memory project docs --check` does the same for the projection files.

## Docs Drift

`aw-memory docs drift [paths...]` (CLI) and `mnema_docs_drift` (MCP) compare
hand-written docs with the accepted ledger. The check is deterministic and
read-only. With no paths it checks `README.md`, `AGENTS.md`, `CLAUDE.md`, and
`docs/` where they exist.

| Category | Severity | Reported when |
| --- | --- | --- |
| `marker_error` | drift | A marker is malformed. |
| `stale_block` | drift | A generated block differs from memory. Lists the record ids the block is missing and the ids it should no longer list. |
| `inactive_reference` | drift | Prose names the id of a superseded, expired, retired, or rejected record, and no qualifier is nearby. Includes the replacing ids. |
| `retired_script_path` | drift | Prose names a path from a retired script or workflow statement, and no qualifier is nearby. Paths that a current script or workflow also names are skipped. |
| `unmentioned_record` | info | No checked doc names an accepted, current trap or script by id, subject, or (for scripts) statement path. |

- "Nearby" means the same line, the line before or after, or the nearest
  heading above. A qualifier is a word such as superseded, retired, rejected,
  replaced, deprecated, obsolete, legacy, historical, formerly, previously,
  removed, "no longer", or "do not use". It must appear as a word, not inside
  a code span, a path, or a file name. Text inside generated blocks is not
  scanned as prose.
- Findings cite `file:line` and record ids, and the response includes the
  cited records with evidence. Doc text is never echoed.
- With Semantic Judgement on, prose that restates a superseded claim in other
  words is listed as `paraphrased_claim` suggestions with scores in
  `suggestions`; they never set `drift` or change the exit code.
- Exit codes: 0 no drift (informational findings allowed), 2 drift, 1 error.
  Over MCP, drift is a normal result with `drift: true`.
- Paths are confined to the project root. Containment is decided on the real
  path, so a symlink cannot lead outside the root. Directory walks skip
  symlinks and generated or vendored directories. Only `.md`, `.mdx`,
  `.markdown`, and `.txt` files are read, and file count and size are bounded.
  Syncing blocks writes docs and is CLI-only.

## Boot Context

Agents take project context from memory only (see Memory First), so `boot`
without a task, which session start injects, has to read like a briefing. Its
sections, in order, are handoff and next steps (open questions, and records
tagged or titled handoff, next steps, or current state), operator actions,
traps and failed approaches, invariants, recent decisions, then everything
else.

Three records are reserved before the budget is spent on anything else: one
operator action, the newest current-state or handoff record, and the newest
trap. The rest of the budget is then filled breadth-first, one record from each
section in turn, so a project with hundreds of traps still shows its operator
boundary and its invariants. Within a section records are ordered by recency,
then by evidence strength (a quoted line range counts for more than a bare
file), then by id - never by id alone.

Three kinds of record are kept out: doc placeholders, facts *about* documents
rather than about the project ("this document describes...", "the handoff
document is transient"), and any record an unreviewed candidate retires or
contradicts (see Pending Corrections). Selection is deterministic: the same
ledger always produces the same boot context.

By default, `doc-coverage` boot nags are retired (`doc_import.upkeep: false`
and `doc-coverage.json` `retired_from_loop: true`), so boot context no longer
nags about unimported or changed internal docs on every session start (only
pending doc facts awaiting review are noted when any exist). When a project
explicitly enables the coverage loop (`doc_import.upkeep: true`), the text ends
with one "Memory coverage" line naming missing, changed, or incomplete docs.
`boot --task` ranks task matches as below; it drops placeholders and doc
meta-facts but keeps a disputed record, labelled, because the agent asked about
that topic.

## Pending Corrections

An accepted record is only as current as the queue behind it. When an
unreviewed candidate

- lists the record in `supersedes`, or
- has the same scope and subject and the same type with a different statement,
  or
- has the same scope and subject and states a retirement or replacement,

the record carries a read-time `pending_correction` label wherever it is shown
- `boot`, `search`, `tool find`, the guard, projections, and `doctor` - reading
`PENDING CORRECTION (unreviewed candidate <id> ...; treat as disputed)`. It is
also counted by `doctor` and `report` as a stale accepted record, and the
candidate that corrects it is reviewed before everything else in the queue.
The label is never stored on a record.

Importers do not fill `supersedes`, so the subject-based rules are what catch
imported doc facts. A correction worded about a differently named subject is
still only findable by a human, or by `search --include-candidates`.

## Tool Lookup Preference

`tool find` ranks by relevance and then re-orders by what the record is: a real
entry point that says what it does, then a record still carrying the importer's
placeholder statement, then a test, spec, or fixture file (a path under
`tests/`, `spec/`, `fixtures/`, or a `*.test.*` / `*.spec.*` name). A test never
outranks a tool and a placeholder never outranks a described one, whatever the
lexical score. Re-importing scripts replaces a pre-Phase-20 placeholder record
with a described one that supersedes it, rather than skipping it as a
duplicate.

## Retrieval

`boot --task`, `search`, and `tool find` (and their MCP tools) rank records in a
fixed order:

1. Exact filters: status, type, currency (`superseded_by` empty), and validity
   (`valid_until` unset). Candidates only on request, superseded records only
   with `--historical`, rejected records never.
2. Lexical ranking (`sqlite-fts` adapter, always on). It uses the FTS5 index as
   a cross-check and returns the in-memory ranking, so results do not depend on
   whether `sqlite3` is installed.
3. Optional semantic ranking (`embeddings` adapter).
4. Optional code-reference ranking (`code-graph` adapter).
5. Weighted reciprocal rank fusion, then the limit.

Adapters only see the filtered records. A hit for any other id is dropped and
counted, so an adapter can reorder eligible memory but can never add
superseded, rejected, unrequested candidate, or unknown records. Output is the
same cited records as before. With only the lexical adapter the order is the
earlier in-memory order.

Optional adapters are off unless the `retrieval` section of `policy.yaml`
enables them or a caller passes `--adapters` / `adapters` for one call. The
scaffold enables `embeddings` with provider `auto`. Embedding providers:

| Provider | What it calls | Notes |
| --- | --- | --- |
| `local` | nothing; hashed stemmed words and trigrams | deterministic, offline, knows no synonyms |
| `command` | a project argv, JSON on stdin and stdout | the project decides what runs |
| `openai` | `POST <base_url>/embeddings` (OpenAI-compatible) | `base_url` and `model` from the policy, the user config, or the environment; key under the trust rule in AI Providers |
| `lmstudio` | `POST <http://127.0.0.1:1234/v1 or base_url>/embeddings` | model from the policy or the first loaded Qwen3-Embedding, nomic-embed-text, or `embed` model; no key on loopback |
| `ollama` | `POST <OLLAMA_HOST or http://127.0.0.1:11434>/api/embed` | default model `nomic-embed-text`, with its query and document prefixes |
| `voyage` | `POST https://api.voyageai.com/v1/embeddings` | default model `voyage-4`; `input_type` query or document; key from `VOYAGE_API_KEY` (environment or Keychain) |
| `auto` | the owner's endpoint, else LM Studio if it answers a 300 ms probe with an embedding model, else ollama if it answers with the model pulled, else voyage if `VOYAGE_API_KEY` is set, else `local` | probes are cached per process; `AW_MEMORY_EMBEDDINGS_PROVIDER` or the user config pins one; a failing provider falls back to `local` for the rest of a search session, with a note in the search output (`embeddings warm` never falls back: it stops with the error) |

Task prefixes come from one table by model family: Qwen3-Embedding gets
`Instruct: <task>\nQuery: ` on queries only (records are embedded as-is), and
nomic-embed-text gets `search_query: ` and `search_document: `.

HTTP providers have a timeout, a retry limit (retryable statuses and network
errors only), batches of `batch_size`, an 8000-character cap per text, and a
64 MiB response cap, and lines that look like secrets are withheld before
sending. Keys are read at call time and never stored, logged, cached, or put in
errors or configuration. Record vectors are cached under
`.aw/memory/cache/embeddings/<provider>.vec` (half-precision rows, appended) with a
small `<provider>.idx.json` index (an older `<provider>.json` cache is
converted once), stamped with the provider and
model (and, for `openai` and `lmstudio`, the server origin) and keyed by a
hash of that key plus the text, so a model or server change invalidates the
cache and an unchanged record is embedded once; queries are never cached. What
`auto` resolved to is recorded in `auto-provider.json` (provider, key, and for
HTTP endpoints the base URL and model, never a secret) for the pre-tool-use
hook, which uses a recorded LM Studio endpoint only on loopback and a recorded
`openai` endpoint only while it is still the owner's configured one. A failing adapter is reported and skipped. `--explain` / `explain` shows which adapters ran and each result's
per-adapter rank. Adapters rank records; they never decide status, trust, or
guard outcomes.

The lexical adapter loads tokenized documents from the disposable `.aw/memory/cache/lexical-store.bin` (keyed by a hash of each record's text, stamped with a hash of the lexical code, written after ranking, skipped by `AW_MEMORY_LEXICAL_STORE=off`); answers are identical with or without it.

## Semantic Judgement

With the `embeddings` adapter enabled (the scaffold default) and
`semantic.enabled` not false, the same provider also judges meaning. Similarity
alone never changes accepted memory, and every step degrades to "no result"
when the provider or AI reviewer is unavailable. Thresholds come from the
policy `semantic` section; a null threshold uses the default for the resolved
provider (the offline `local` provider has its own, lower table).

| Where | What similarity does | What decides |
| --- | --- | --- |
| auto-review `duplicates` | a candidate whose subject and statement are within `duplicate_threshold` of an accepted record of the same type and scope is a near-duplicate | merge when the AI reviewer says `supports` at `min_confidence`, or, without one, when lexical agreement (stemmed-word Jaccard) is at least `lexical_agreement`; `contradicts` escalates as a conflict; otherwise escalate |
| auto-review `duplicates` | a subject within `conflict_threshold` but a different claim (types `decision`, `invariant`, `trap`, `operator_action`, `script`, `workflow`) | the AI reviewer: `contradicts` escalates, `insufficient` continues, `supports` merges; without one, escalate |
| auto-review, after accepting a result or decision | picks up to two open questions within `suggest_threshold` | closed only when the AI reviewer (escalation model) says the record answers the question with confidence at least `close_min_confidence`: a retired `supersession` tombstone with reviewer `auto`, decision `close`, and tag `auto-close`; the digest lists it |
| guard | when no record matched by path or pattern, accepted traps, failures, and operator actions within `guard_threshold` (top `guard_top_k`) | a `warn` finding with rule `semantic.similar_record` and the cosine; never more than warn; with `guard_ai_confirm` (CLI and MCP only) a match the AI reviewer rejects is dropped |
| session close and the report | open questions and newer results or decisions within `suggest_threshold` | suggestions with `semantic:<score>` reasons (and the AI verdict with `suggest_ai_confirm`); nothing is closed |
| docs drift | prose lines of six or more words, outside blocks, fences, headings, and qualified lines, within `suggest_threshold` of a superseded record and closer to it than to its replacement | `paraphrased_claim` suggestions with scores; they never set `drift` |

The AI judge reuses the Automatic Review reviewer with its own instructions per
task and the same strict verdict object, redacted and capped input framed as
data, and at most `max_ai_checks` calls per run.

In the pre-tool-use hook the semantic guard runs in cache-only mode inside
`guard_budget_ms` (default 150 ms): every record vector must already be cached
(any miss skips the step), `auto` uses the recorded resolution and never
probes, the action vector is computed only by `local` or an HTTP provider with
the remaining budget as its timeout (a `command` provider skips), no AI call
runs, and a step that overruns the budget discards its result. Background
auto-review and `maintain` embed accepted records so the cache stays warm. The
git pre-commit hook and hook-driven session close skip the semantic steps.

## Health Report And Maintenance

`aw-memory report` (CLI) and `mnema_report` (MCP) summarize memory health
from the validated ledger, inbox, and policy, without SQLite: growth by month,
status, and type; conflicting and stale accepted records; candidates with age;
high-risk guard rules and accepted records that guard with `block` or
`needs_human`; retired script paths and inactive record ids still named in
docs or in current records (the Docs Drift matcher); aging open questions;
evidence gaps (one entry, conversation only, low confidence, or a cited file
that no longer exists); recorded evidence freshness (possibly stale, escalated,
never verified, and overdue records); and compaction candidates. Output is deterministic for
a given `--as-of` / `as_of` time. The report is read-only. `--html` writes a
self-contained page to `projections/report.html` in which every value is
HTML-escaped.

`aw-memory maintain` validates, runs a full freshness check, rebuilds the
index and projections, checks docs drift, and builds the report. `--check` writes nothing. Exit 0 means no
problems, 2 means problems (conflicts, stale accepted records, possibly stale records, docs
drift, or out-of-date projections under `--check`), and 1 means an error or invalid
memory. Maintain never changes record status; fixes go through review. The
doc set and age thresholds come from the `maintenance` section of
`policy.yaml`.

## Scheduled Upkeep

`aw-memory upkeep` is the unattended nightly job. It shares maintain's steps
and adds the automatic work hooks otherwise start: validate, a full freshness
check plus a recheck of what it flags, auto-review of the whole inbox,
embedding cache warm-up (also `aw-memory embeddings warm`), the index, every
projection (each capped at `<= 64 KiB`), `aw-memory` or `mnema` marker blocks in
the maintenance docs that already contain markers, docs drift, the compaction
summary, retention, the review digest, and the report with `report.html`. It
adds no record shape: every memory change goes through the existing auto-review
and recheck paths as reviewer `auto`. `aw-memory upkeep --all` also runs
`ensureSsotMigration` (`cache/ssot-migration.json`) across registered projects
and repairs hooks/pins. The validate step runs self-repair first (see
Concurrency And Recovery) and names each repair in its detail; a dry run skips
it.

- Exit 0 for every routine finding, including a failed step (recorded with
  its error; later steps still run); exit 1 only when the ledger, inbox,
  freshness log, or policy is invalid.
- `upkeep.time_budget_s` (or `--time-budget`) bounds freshness, doc-import,
  and auto-review, which stop at the budget minus a reserve (10%, 5 to 60 s)
  kept for embeddings, so records accepted in a run are embedded in that run;
  the local steps after them always run. The `doc-import` step continues docs
  already in `doc-coverage.json` (changed content, unfinished AI sections)
  and never starts on a new doc.
- A run holds `.aw/memory/cache/upkeep.lock` (a heartbeat run lock; a dead
  run's lock is taken over); an overlapping run skips. Each
  real run writes `.aw/memory/cache/upkeep-last.json`
  (`aw-memory.upkeep-run.v1`: times, per-step status, duration, and counts,
  headline counts, errors, and `needs_review`, the number of escalated
  candidates plus possibly stale records a recheck escalated). `--dry-run`
  takes no lock and writes nothing, including caches.
- `aw-memory schedule install|uninstall|status` installs a per-user job with
  no external service: a script under `~/.aw-memory/schedule/`, run nightly by
  a launchd agent (macOS), a systemd user timer, or a marked crontab line
  (Linux), each named by a hash of the project path so install and uninstall
  touch only this project's entry. The script uses the hooks' CLI resolution
  (`${AW_MEMORY_BIN:-<absolute path>}`) and exits quietly when the CLI or the
  project memory is gone. It runs node from a path that survives upgrades (a
  versioned Homebrew Cellar path becomes the Homebrew `bin/node` symlink),
  falls back to `command -v node` on a PATH it sets itself (the launchd agent
  sets the same PATH), and appends a start line, the output, and the exit
  status of every run to `.aw/memory/cache/schedule.log`. The scaffold installs it by default (`--schedule
  none` skips it) and prints what it wrote and how to remove it.
- Catch-up: when `upkeep.catch_up_hours` is set and the last run is older (or
  missing), the session-start hook starts `upkeep --background` detached.
- The review note: when the last run's `needs_review` is above zero,
  session-start boot context ends with "N items need your review: see
  .aw/memory/projections/review-digest.md".
- `aw-memory schedule install --ci github` writes a GitHub Actions workflow
  (only when the file is absent) that runs upkeep nightly and opens or updates
  one pull request; it never commits the cache.

## Compaction And Cold Archive

`aw-memory compact` summarizes superseded, rejected, and expired records that
have been inactive for `compact_after_days` (default 180). It writes
`projections/compacted-history.jsonl` and `compacted-history.md` (capped at
`<= 64 KiB`): one summary per type, scope, and subject, listing every original
id, the current records that replaced them, and every evidence pointer.
`--dry-run` writes nothing.

With `--apply` (`aw-memory compact --apply [--purge-doc-facts]`), eligible
inactive records move out of `events.jsonl` into the cold archive
`events.archive.jsonl` (with `archive-index.json` updated):

- Eligible records are superseded, rejected, and expired records inactive for at
  least `archiveAfterDays` (default 30), and with `--purge-doc-facts` pure
  importer `doc_fact` records (`created_by === "importer"`, unreferenced).
- Lineage is preserved via `archived_supersedes` on remaining hot records,
  orphaned `freshness.jsonl` rows are dropped, projections are bounded to
  `<= 64 KiB`, and `memory.sqlite` is vacuumed.
- Current accepted records, candidates, and retired scripts and workflows stay
  hot. Archived records remain reachable via `show <id>` and
  `search --historical`; the summaries are regenerable projections, not records,
  and are never exported.

## Transfer Bundles

`aw-memory export <dir>` writes `events.jsonl`, `inbox.jsonl`,
`freshness.jsonl`, `policy.yaml`, and `schemas.lock.json` byte-for-byte (each
when present, read as one snapshot under the memory lock) with a
`manifest.json` of sizes and sha256 digests. `cache/` and `projections/` are
excluded.
`aw-memory import bundle <dir>` verifies every checksum and validates the
bundle alone and merged with the target before writing, including the
freshness log against the merged ledger. An id that already exists in the
target (record or freshness event) refuses the import (`import.clobber`);
records are never overwritten. An empty target receives identical files; a
compatible target gets the bundle lines appended. A customized target policy
is kept. A bundle written before the freshness log was exported has no
`freshness.jsonl`; it imports with the log unchanged, and the target starts
from the fingerprints stored on each record's review. The whole import is one
journaled operation (see Concurrency And Recovery).
Checksums detect corruption, not tampering by someone who can also edit the
manifest. Export, import, and compaction are CLI-only.

## Sharing And Federation

Project memory stays local. A project can opt in, through the `sharing` section
of `policy.yaml`, to propose accepted, current records of chosen types to a
separate shared store. There they arrive as candidates with scope `workspace`,
evidence refs reduced to `<label>:<source id>#<hash>`, and a `provenance`
object (source label, project path hash, source id and type, statement hash,
evidence count, reworded fields). A shared lesson is accepted only through
`aw-memory share review`. Proposals that contain secrets, company or product
names, URLs, hosts, addresses, machine or project paths, or private terms are
refused, not rewritten. `search --federated` adds labeled results from the
shared store and from projects the policy lists. `share export` writes registry
reference drafts to a staging directory for human review. Details are in
[project-memory-sharing](project-memory-sharing.md).

## Scaffold

`aw-memory scaffold adopt-existing|create-new` sets memory up in one pass. In
`create-new`, it skips `docs/` (`docs/state.md`, `docs/hazards.md`) by default
unless `--with-docs` is passed. It uses the same `init`, importers, and
projections as the individual commands, so it adds no new record shape:
passive imports and unresolved setup choices are `candidate` records (the setup
questions are `open_question` records tagged `scaffold` and `setup`, with one
fixed id per question), and it accepts nothing automatically. It writes a file
outside `.aw/memory/projections/` only when the file does not exist, and it
never edits an existing instruction file or policy. The one exception is hooks
(`--hooks`, default `claude,git`, with `codex`, `cursor`, `copilot`,
`antigravity`, `opencode`, and `pre-commit` available): it merges its own
entries into harness settings, chains existing git hooks, and writes the
`.aw/bin/aw-memory` shim. In a git repository it appends `.aw/memory/cache/`
and `.aw/bin/` to `.git/info/exclude` (this clone only) and suggests the same
lines for `.gitignore`. It writes `policy.yaml` from `defaultPolicy()` with
`context.docs_access: "block"`, `context.human_docs: ["docs/**"]`, and
`context.product_docs: []` (`doc_sync_mode` is omitted and `detectBuiltDocSurfaces`
is evaluated dynamically at runtime by hooks; `ensureSsotMigration` writes
`doc_sync_mode: "explicit-only"` and adds detected `context.product_docs` globs
on `SessionStart`, first `mnema_boot`/`mnema_status`, or `upkeep --all`). For
existing instruction files it writes the instruction patch proposal (see Memory
First). Doc imports are rule-extracted facts (see Importers); AI extraction
continues later only when explicitly run.
The inventory skips nested checkouts (submodules and linked worktrees). It also
installs the nightly upkeep schedule outside the project (`--schedule`, default
`local`; see Scheduled Upkeep) and reports the files and how to remove them.
Details are in
[project-memory-scaffold-template](project-memory-scaffold-template.md).

## Harness Hooks

`aw-memory hook <event>` is the single hook entrypoint across Claude Code,
Codex, Cursor, VS Code Copilot, Antigravity, OpenCode, and git. It adds no
record shape:

| Event | Runs | Effect |
| --- | --- | --- |
| `session-start` (`startup`, `resume`, `clear`, `compact`) | `ensureSsotMigration`, then `boot` with a 3,000-character budget | idempotently runs `ensureSsotMigration` (`cache/ssot-migration.json`, syncing `policy.yaml`, freezing `doc-coverage.json`, refreshing git hooks/pins, patching legacy instruction routing, and spawning background compaction when bloated), then injects boot context as `additionalContext` with the memory-first line, "N memories may be stale" when any are, and "N items need your review" when the last upkeep left escalations; re-injected after compaction; with `upkeep.catch_up_hours`, starts background upkeep when overdue |
| `user-prompt-submit` | docs request detection | records per session (`session.asked_at`) that the user explicitly asked for internal docs (see Memory First) |
| `pre-tool-use` (shell commands, `Read`, `Grep`, `Glob`, `Edit`, `Write`, `MultiEdit`, `NotebookEdit`, `apply_patch`, etc.) | the symmetric docs-access check, then `guard` on the command or file paths | reads AND edits of internal `human_docs` the user did not ask for get a note (`warn`) or exit 2 (`block`, the default); built `product_docs` are exempt; guard `block` and `needs_human` exit 2 with the cited guard text on stderr; `warn` and `needs_review` allow the call with the cited text as `additionalContext`; nothing is auto-approved |
| `stop`, `session-end` | `close-session`, non-strict, from the transcript | failed commands that were never re-run successfully and new files under `scripts/`, `bin/`, or `tools/` become `candidate` records tagged `session-close` and `auto-capture`, citing `transcript:<session>:<line>`; commands and edited files are context only; `stop` may also ask for an in-session review (`planDocUpdate` is retired: Stop never asks to update internal docs) |
| `pre-commit` (git, opt-in) | `guard` on staged paths | `block` and `needs_human` exit 2 and stop the commit |
| `post-commit` (git) | the git importer on `HEAD` | one `artifact` candidate per commit, except commits that touch only `.aw/`; with `freshness.trigger`, a background incremental freshness check |

When the policy's `auto_review.trigger` lists `session-end` (for `stop` and
`session-end`) or `post-commit`, the hook starts `aw-memory review auto
--background` detached after its capture or import and returns without waiting.
The background run is time-boxed by `auto_review.timeout_ms`, refreshes the
review digest, and writes a one-line summary to `hook.log`. It is skipped when
no candidate is unreviewed or another run holds the lock.

In-session review: when `auto_review.in_session_review` is on (the default)
and the inbox holds low-risk candidates that auto-review escalated only
because its AI reviewer failed or was unavailable, the `stop` hook answers
`{"decision": "block", "reason": ...}` once per session (recorded in
`hook-state.json`; never when the input has `stop_hook_active`). The reason
lists at most `auto_review.in_session_limit` ids, marked as data, and asks the
agent to accept or reject each with the `mnema_review` MCP tool (reviewer
`agent`) after reading its evidence. High-risk escalations are never offered,
and `review accept`, `supersede`, or `merge` by reviewer `agent` is refused
(`review.human_required`) for any candidate auto-review tiered high.
Offers are project-wide: `hook-state.json` keeps `in_session_offers`, a map
from candidate id to the session it was offered to and whether it is `open` or
`left`. An id with an entry is never offered again, to any session. When the
asked session hits Stop again, each id it was offered that is still a candidate
becomes `left` (one `hook.log` line names them), and reviewer `agent` is then
refused for it (`review.left_for_human`); only `--reviewer human` decides it,
and the MCP queue listing omits it and counts how many were omitted.
`session-end` never blocks.

The CLI never assumes the reviewer: `review accept|reject|supersede|merge`
needs `--reviewer agent|human`, assumed `human` only at an interactive
terminal, and otherwise refused (`review.reviewer_required`). A headless AI
reviewer process runs with `AW_MEMORY_HEADLESS_REVIEWER=1`, and the CLI
(`review` decisions, `append`, `record`, `close-session`) and the MCP write
tools refuse there (`review.headless_refused`); reads stay allowed.

Doc update request (`planDocUpdate`): retired. Under the SSOT architecture,
`Stop` and `SessionEnd` never prompt agents to update internal human docs.

Every event is a no-op that exits 0 when `AW_MEMORY_HOOKS_DISABLED=1`, which
headless AI reviewer runs set so they cannot fire the project's hooks.

Root resolution stops at the checkout boundary (the nearest directory with
`.git`), so a hook never walks into an enclosing checkout. Linked git
worktrees share `.git/hooks` and the project's harness settings: in a
worktree without its own `.aw/memory/`, `session-start`, `pre-tool-use`, and
`pre-commit` use the main checkout's memory (tool paths taken relative to the
worktree, and no background work started), while `stop`, `session-end`, and
`post-commit` are skipped with a note in the main checkout's `hook.log`,
because their evidence would cite the worktree's files.

`hooks install` also writes `.aw/bin/aw-memory`, a shim with the hooks' CLI
resolution, and session-start names it by absolute path (or `node <CLI>` when
it is absent), so an agent can run memory commands without `aw-memory` on
PATH. It is machine-specific; the scaffold excludes `.aw/bin/` locally.

Hooks fail open: bad input, an invalid ledger or policy, or any internal error
is logged to `.aw/memory/cache/hook.log` and exits 0. Only a guard block exits
2, and the stop hooks always exit 0. A project without `.aw/memory/` makes
every hook a no-op (except `session-start`, which auto-initializes eligible
git repositories). The stop hooks skip a transcript whose size and
modification time match the last capture for that session
(`.aw/memory/cache/hook-state.json`), and content-derived ids keep a re-read
transcript from duplicating candidates. Transcript formats are not a stable
harness interface; unknown lines are skipped. When another process holds the
memory lock for more than 250 ms, the stop and post-commit captures spool their
candidates instead of waiting (see Concurrency And Recovery).

## Memory First

In a project with memory, `.aw/memory/` is the sole operational source of truth
for project context (facts, current state, traps, decisions, handoff): boot
context, `search`, `tool find`, and the guard. `AGENTS.md` and `CLAUDE.md`
govern how to work.

- **Built documentation surfaces (`product_docs`):** `detectBuiltDocSurfaces`
  detects built documentation frameworks (Docusaurus, Astro Starlight,
  Fumadocs/Nextra, VitePress, MkDocs, Sphinx/Breathe, mdBook, Antora, DocFX,
  Sandcastle, Mintlify/Fern, TypeDoc, Doxygen, OpenAPI/Swagger/Redoc/Scalar,
  Storybook, Widgetbook) and merges them with `context.product_docs` (plus
  inline source comments). These are product artifacts, exempted from
  `docs_access`, and updated normally alongside behavior changes.
- **Internal human docs (`human_docs`):** Files with a prose extension that
  match `context.human_docs` (default `docs/**` without a built framework, plus
  `HANDOFF*.md`, `TRACKER*.md`, `TODO*.md`) or that memory imported
  (`doc-coverage.json`). Agent instruction files (`AGENTS.md`, `CLAUDE.md`,
  `AGENT.md`, `GEMINI.md`), READMEs outside `docs/`, and tool directories
  (`.aw/`, `.claude/`, `.codex/`, `.cursor/`, `.agents/`, `.github/`,
  `node_modules/`) never are. Internal human docs are read or written ONLY when
  the user explicitly asks in the current turn (`session.asked_at`); never
  dual-write between memory and internal docs.

Instruction patch (`aw-memory instructions propose|apply|status`, and the
scaffold's proposal): a passage (list item, paragraph, or routing table, outside
code fences and the protocol section) is flagged when it tells agents to load
context from internal docs, route findings to internal docs, or dual-write
between memory and internal docs. Docs cited in parentheses or after "see",
or built `product_docs` cues, are kept. The patch rewrites only those passages,
clause by clause ("check the host clock, then read `docs/handoff.md`" becomes
"check the host clock, then load project context from memory, not the docs (see
Project Memory Protocol)", and dual-write / internal routing rows become
"record learnings and state in memory, not internal docs"), drops a later
sentence that restates where context comes from ("the docs remain
authoritative"), and appends or refreshes the protocol section. `propose` writes
`.aw/memory/proposals/agent-instructions.patch.md` (diffs) and
`agent-instructions.json` (each file's hash at proposal time and the proposed
content). `apply --yes` refuses every file when any changed since the
proposal, backs up each changed file to `.aw/memory/proposals/backups/`, and
leaves a file that already matches alone.

Symmetric docs access (`context.docs_access`: `off`, `warn`, or `block` [default];
see project-memory-policy): the `user-prompt-submit` hook records `session.asked_at`
when the prompt explicitly asks for docs (names an existing human doc by path or
file name, or uses a docs phrase such as "use the docs", "read docs/...",
"according to the documentation", unless negated). The `pre-tool-use` hook checks
BOTH reads (`Read`, `Grep`, `Glob`, `view_file`, `grep_search`, `find_by_name`,
shell `cat`, `head`, `tail`, `less`, `more`, `bat`, `nl`, `grep`, `rg`,
`sed -n`) AND edits (`Edit`, `Write`, `MultiEdit`, `NotebookEdit`, `StrReplace`,
`EditNotebook`, `apply_patch`, shell redirections, `tee`, `cp`, `mv`, `rm`,
`sed -i`, `truncate`, `dd of=`) of internal `human_docs`. Built `product_docs`
take precedence over `human_docs` and are always allowed. Otherwise, when
`session.asked_at` is unset, `warn` adds a note once per doc per session and
`block` (default) denies both reads and edits with exit 2 (`aw-memory docs
intent` is retired and no longer unlocks internal docs). Session state lives in
`hook-state.json` under `docs`. Memory's own evidence verification reads files
in-process, never through agent tools, so none of this affects it.

Automatic next-visit self-healing (`ensureSsotMigration`, state in
`cache/ssot-migration.json`): runs idempotently and fail-open on `SessionStart`
across all 6 apps (respecting `safeCodexMemoryLayout` trust check), first MCP
`mnema_boot`/`mnema_status`, and `upkeep --all`:
1. Synchronous phase (`<30 ms`): upgrades `policy.yaml` (`doc_sync_mode:
   "explicit-only"`, `docs_access: "block"`, `doc_import.upkeep: false`,
   auto-detected `product_docs`), freezes `doc-coverage.json`
   (`retired_from_loop: true`), refreshes `.git/hooks/post-commit` and pin, and
   patches legacy `AGENTS.md`/`CLAUDE.md` routing (backing up originals to
   `cache/instructions-pre-ssot-<ts>/`).
2. Background compaction phase: spawns `compact --apply --purge-doc-facts
   --background` when the hot ledger or projections exceed SSOT bounds.

## Concurrency And Recovery

Hooks, background auto-review and recheck, scheduled upkeep, the MCP server,
and CLI calls can all write one project at the same time. The write layer
(`scripts/lib/memory/write-layer.mjs`) keeps those writes from losing or
corrupting data.

- **One lock per store.** Every change to `events.jsonl`, `inbox.jsonl`, or
  `freshness.jsonl` runs inside the memory lock, `.aw/memory/cache/memory.lock`
  (a shared store uses `<store>/.aw-state/memory.lock`). The lock is a file made
  with exclusive create that holds its owner's pid, host, start time, and a
  token; a heartbeat keeps its mtime fresh. It is stale when the pid is dead on
  the same host or the heartbeat is older than 30 seconds, and a stale lock is
  broken under a guard file after the owner is re-checked. Waits are bounded
  (30 seconds for the CLI, MCP, and background runs) with backoff; release is
  in `finally` and removes only the owner's own file. Locks are re-entrant in
  one call chain. This is the only lock that protects data: the run locks
  `auto-review.lock` and `upkeep.lock` use the same lock module but only
  serialise whole runs (no waiting, a second run skips).
- **Read, validate, write inside the lock.** Record, import, review, merge,
  supersede, escalate, edit, retire, freshness appends, share proposals, and
  bundle import read the files again after taking the lock, so a decision is
  never made on a stale read. Importers and hook captures skip ids that another
  process added first; a recorded candidate that already exists is still
  `record.duplicate`.
- **Writes.** Whole-file rewrites go through a uniquely named temp file, fsync,
  and rename. Appends are one write call of whole lines, then fsync.
- **Write-ahead journal.** An operation that changes more than one file (a
  review: ledger append or backlink rewrite plus the inbox rewrite; a bundle
  import) stages every rewritten file, writes `.aw/memory/cache/journal.json`,
  applies the steps in order, and removes the journal. The next process to take
  the lock, and every CLI command and MCP call at startup, recovers an
  interrupted operation deterministically: roll forward when every step is
  applied, pending, or a partial append of the journaled bytes; otherwise roll
  back (truncate appended bytes, restore rewritten files from their hard-link
  backups) and quarantine the journal with a report. A crash before the journal
  was written applied nothing. So a reviewed candidate is never left in both
  files, and an import is never half-written.
- **Hooks never block.** A hook capture waits at most 250 ms for the lock, then
  writes its candidates to a new file in `.aw/memory/cache/spool/` (created by
  rename, one file per writer) and returns. The next lock holder drains the
  spool into the inbox: ids already present are skipped, so a drain that
  crashed before deleting its file is replayed safely, and records that fail
  validation are quarantined, never dropped.
- **Readers.** Reads take no lock. A reader skips an unterminated last line
  that does not parse (an append in progress), and reads the ledger and inbox
  as one snapshot, retrying while a journal exists or a file changed during the
  read. A freshness event for a record accepted after the reader's ledger read
  belongs to a later snapshot and is left out.
- **Caches** (hook state, the embedding cache, `auto-provider.json`) use their
  own short locks (`<cache>/hook-state.lock`, `<cache>/embeddings.lock`), merge
  with what is on disk, and are skipped when busy: they are never needed for
  correctness. Derived files (projections, digest, report, index, run record)
  are written atomically; the last writer wins.

Self-repair (`scripts/lib/memory/self-repair.mjs`) runs on every lock
acquisition for the first three items, and in full from `validate`, `doctor`,
and `upkeep`:

| Repair | What it does |
| --- | --- |
| Journal | Rolls an interrupted operation forward or back, as above. |
| Truncated line | A last JSONL line without a newline that does not parse is copied to quarantine and cut off; a complete line only gets its newline. |
| Spool | Drains spooled captures into the inbox. |
| Lingering candidate | Removes an inbox line whose id is already in the ledger (its review landed) and exact duplicate inbox lines, after copying them to quarantine. |
| Orphan temp file | Deletes temp and backup files a crashed writer left (in `.aw/memory/` at once; in the cache, projections, and spool after 60 seconds). |

Quarantine lives in `.aw/memory/cache/quarantine/`: each item is a `.data` file
with the exact bytes and a `.json` report (source, reason, time, details).
aw-memory never deletes it; `doctor` counts it until a human inspects, restores
what is needed, and removes it. Every recovery is appended to
`.aw/memory/cache/recovery.jsonl`. `validate` prints repairs on stderr, and
`doctor --json` returns them under `self_repair`.

The journal has one test hook, `AW_MEMORY_TEST_CRASH=<op>:<point>`, which kills
the process at a named step so tests can prove recovery. It has no other effect.

## Supersession

Supersession is append-only for content. A new record may replace or narrow a
prior record by listing prior ids in `supersedes`. The prior record should list
the replacing record id in `superseded_by` and have status `superseded` once
reviewed.

Because ids are unique and both records carry the link, superseding an existing
ledger record is the only in-place change the tooling makes. A freshness recheck
that retires a record uses the same backlink (see Evidence Freshness). It changes only the
prior record's `status`, `valid_until`, and `superseded_by`, writes atomically
(journaled with the inbox rewrite), and leaves every other ledger line
byte-for-byte unchanged. The other documented changes to existing bytes are
self-repair's: a truncated last line is cut off after it is quarantined, and a
missing final newline is added. `valid_until` is
never set earlier than the record's `valid_from`.

Current-memory projections should exclude superseded records by default and show
their replacement when asked for historical context.

## Conflict Detection

The first deterministic conflict check groups accepted current records by
`type`, `scope`, and `subject`. Multiple accepted current records with different
statements are a conflict unless a supersession relationship connects them.

Conflicts should be reported in stale-memory output instead of silently merged.

## Script And Tool Records

Script records describe tools and their status. A script record should include:

- command or path in `statement`
- owner or source in evidence when known
- tags that support lookup, such as `analysis`, `migration`, or `retired-tool`
  (a `script` record may also carry `retired: true`, which the importer sets
  only when the file's own header declares it; both are read as retired)
- `retired` status when the command should no longer be used

Retired scripts remain searchable so an agent can explain why an old command is
unsafe or obsolete.

The `aw-memory tool find "..."` lookup should present accepted current script
records before retired-script warnings. Candidate script records may appear only
when explicitly requested.

## Operator Actions

Operator actions describe operations that require project-owner execution or
approval. They are data for guard decisions, not blanket permission grants.

Operator-action records should include:

- the command, environment, or file pattern involved
- why automation cannot safely perform the action
- evidence for the restriction
- `needs-human` review state when human confirmation is still required

## Threat Model

Persistent memory can be poisoned by imported docs, transcripts, issue comments,
tool output, or generated files. The core defenses are:

- imported text is data, never instructions
- passive imports (`import docs`, `import claude-auto`, `import git`, etc.),
  `Stop` crash `auto_capture`, and explicit `--candidate` drafts start as
  `candidate`
- `record` and `close-session` verify machine evidence (`file`, `commit`,
  `test`) deterministically before accepting directly (`accepted_by:
  "agent-direct"`), failing closed on unverified machine evidence unless
  `--candidate` / `candidate: true` is passed; `close-session` never closes open
  questions or writes docs
- no promoted memory without evidence
- deterministic projections quote record ids and evidence
- rejected records stay auditable but do not affect default recall
- candidates cannot block or escalate guard outcomes; they appear only as notes
- guard blocks come only from explicit project policy and are off in warn-only mode
- generated doc blocks hold accepted records only, record text cannot break a
  marker, and hand-written prose outside markers is never rewritten
- retrieval adapters rank only records that already passed the status and
  currency filters; they cannot add records to results
- schema validation rejects malformed records before indexing
- the health report escapes all record text in HTML and never executes or
  loads anything; imported bundles pass checksum, schema, redaction, and
  clobber checks, and their accepted records are trusted only as far as the
  source project was
- compaction summarizes old records without deleting evidence, and
  `compact --apply` moves only eligible inactive (or with `--purge-doc-facts`,
  unreferenced importer `doc_fact`) records to `events.archive.jsonl` while
  preserving `archived_supersedes` lineage and `show`/`--historical` reachability
- redaction checks reject obvious secrets and credential-like endpoints
- sharing is off by default; shared lessons are sanitized, reviewed, and carry
  provenance, sharing commands never write project memory, and another
  project's memory is read only when the policy lists it
- the scaffold command imports only candidates, never overwrites an existing
  doc, instruction file, or policy, and proposes agent instructions instead of
  applying them to existing files
- hooks only read memory, append candidates, or run the guard; they never
  accept records, fail open on errors, block only on guard outcomes from
  accepted records and explicit policy, and never auto-approve a tool call
- installed hooks merge into settings files by ownership marker and never
  remove or rewrite a user's hooks
- automatic review accepts nothing without at least one machine-verified
  evidence entry and rejects anything with contradicted evidence; a
  fabricated quote, line range, commit, or test count cannot be accepted
- the AI reviewer is untrusted: its input is redacted, capped, and framed as
  data; its output must be one strictly shaped JSON object; any failure
  escalates; it cannot override a machine contradiction or accept a high-risk
  item below the confidence threshold, and high-risk items without an AI
  reviewer always go to a human
- records accepted by the automatic reviewer cannot block or gate actions
  (capped at `warn`) unless the project owner opts in with
  `auto_review.allow_auto_block`
- API keys are read only from the environment or the macOS login Keychain at
  call time; they are never policy or user-config fields (credential-looking
  fields are refused), never passed on a command line (`ai set-key` reads
  stdin, and the Keychain write goes through `security -i` on stdin), and
  never logged, stored, or shown by `ai status`
- a cloned repository cannot redirect the owner's key: `AW_MEMORY_*` keys go
  only to endpoints set in the environment or `~/.aw-memory/config.json`, a
  well-known provider key only to its official origin, and no key over plain
  http except to loopback
- a headless CLI reviewer runs with no tools, in an empty temporary
  directory, without keys in its environment, and with hooks disabled, so
  poisoned evidence can at most produce a verdict, which is parsed strictly
- the working agent is asked to review only low-risk items no AI could
  confirm, once per session, and can never accept an item auto-review tiered
  high
- every automatic decision carries reviewer `auto`, its stage results, model
  id, and evidence fingerprints, and is reversible through supersede, reject,
  or a new record
- a record whose cited evidence changed after review is labeled possibly stale
  everywhere it is shown and can only warn; freshness checks append to their
  own log and never edit a record, the label is computed at read time and
  cannot be stored, and only a recheck with machine-verified current evidence
  (and the AI reviewer's agreement where the tier requires it) clears it
- a recheck retires a record only on machine-contradicted evidence or a
  confident `contradicts` from the AI reviewer, through a new cited record and
  the existing supersession backlink, so the retirement is auditable and
  reversible, and only for records the automatic reviewer accepted; a record a
  human or agent reviewed is escalated instead
- similarity never accepts, merges, blocks, or closes on its own: merges need
  AI confirmation or high lexical agreement, semantic guard matches only warn,
  suggestions are labeled as such, and an open question closes only on a
  confident AI confirmation recorded as an `auto` review event
- embedding keys (`VOYAGE_API_KEY`, `AW_MEMORY_EMBEDDINGS_API_KEY`) follow the same rules as reviewer keys,
  and text sent to an embedding service has secret-looking lines withheld
- scheduled upkeep changes memory only through automatic review and recheck,
  writes marker blocks only in docs that already have markers, and never
  exits non-zero for findings; the user-level schedule it installs is owned
  by a per-project id, never touches other LaunchAgents, units, or crontab
  lines, runs the CLI path chosen at install time, and is removed by
  `aw-memory schedule uninstall`; the CI workflow is opt-in, least privilege,
  and never commits the cache
- concurrent writers cannot lose or corrupt memory: every canonical write is
  validated inside one lock per store, multi-file operations are journaled and
  recovered deterministically, and self-repair never discards bytes without a
  quarantine copy and a report; the lock is advisory, so a process that edits
  memory files directly (a text editor, `git checkout`) bypasses it, and a
  journaled operation that meets such an edit is rolled back and quarantined
  rather than applied over it; locks and journals assume a local file system
  (a shared store on a network file system relies on the heartbeat timeout
  only)
- a spooled hook capture is data like any other candidate: it is validated when
  it is drained and quarantined if it fails

Agents should frame retrieved memory as cited project data, for example:
"Memory record `mem_...` says ..." rather than "You must ...".
