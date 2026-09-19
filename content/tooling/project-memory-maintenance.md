---
title: "Project Memory Maintenance"
weight: 57
draft: false
---

# Project Memory Maintenance

This guide covers keeping a project's memory under `.aw/memory/` healthy over months: automatic review and its digest, evidence freshness, the health report, the maintenance command, the scheduled nightly upkeep, self-repair and quarantine, compaction of old records, and moving memory to another checkout or project. Commands run from the AW checkout (`node <aw>/scripts/aw-memory.mjs ...`) with `--root <project>`, or from the project root without `--root`.

Everything here reads the JSONL ledger directly. SQLite is only a cache and is never needed to review memory health.

## Automatic Review

Hooks and importers fill the inbox with candidates. `aw-memory review auto` triages them so a person only looks at what a machine cannot settle:

```bash
aw-memory review auto --dry-run          # what it would decide; writes nothing
aw-memory review auto                    # apply: accept, reject, merge, or escalate
aw-memory review auto --no-ai --limit 10 # machine checks only, ten candidates
aw-memory review digest                  # what needs a human; writes projections/review-digest.md
aw-memory review digest --since 24h --json
```

For each unreviewed candidate it:

1. Validates the schema and scans for secrets.
2. Verifies every evidence entry against the project: cited files and line ranges exist inside the root and the quote is really there, cited commits exist and touch the claimed paths, cited commands appear in the captured session transcript, and cited test output parses to the quoted counts. URLs and conversation notes cannot be checked. Any contradicted entry (a fabricated quote, a line past the end of the file, a commit that does not exist) rejects the candidate; no verified entry escalates it.
3. Compares it with current accepted memory: an exact duplicate is merged into the accepted record; a conflict (same type, scope, and subject, different statement) escalates.
4. Tiers the risk. Scripts, workflows, results, experiments, and failures are low risk by default, and so are commit artifacts from the git importer (the post-commit hook) whose commit evidence is machine-verified: they only state that a commit exists, an `artifact` never drives a guard rule, and without this every commit would land on the digest (`auto_review.low_risk_commit_artifacts: false` turns it off). Decisions, invariants, operator actions, supersessions, anything that would block or need a human in the guard once accepted, and anything superseding accepted memory are high risk.
5. Optionally asks an AI reviewer whether the evidence supports the statement and whether it contradicts current memory.

Low-risk verified candidates are accepted (when an AI reviewer is configured, only if it agrees). High-risk candidates are accepted only when the AI reviewer's escalation model supports them with at least `auto_review.min_confidence`; without an AI reviewer they always escalate. Every decision is recorded as a normal review with reviewer `auto`, each stage's result, the model id, and fingerprints of the cited content, so it can be audited and undone with `review supersede`, `review reject`, or a new record. A record accepted this way only ever warns in the guard unless the policy sets `auto_review.allow_auto_block`.

The digest is the one page to read. It lists each escalated candidate with the reason, automatic rejections, and counts for the window (default 7 days). Decide an escalation with `review accept`, `review reject`, or `review edit` followed by `review auto`. A re-run skips escalations whose content and reviewer settings did not change.

### AI Reviewer

Configured under `auto_review.ai` in `policy.yaml` (see the `workspace:project-memory-policy` reference):

| Provider | Behaviour |
| --- | --- |
| `none` (default without the section) | Machine checks only; high-risk candidates escalate. |
| `auto` (what the scaffold writes) | The first available of `openai`, `claude-cli`, `codex-cli`, then `none` (see Which AI It Uses below). |
| `openai` | An OpenAI-compatible `POST <base_url>/chat/completions` endpoint (OpenAI, DeepSeek, Anthropic's OpenAI-compatible endpoint, OpenRouter, LM Studio, and similar), with the endpoint's model and escalation model, a per-call timeout, retries, and a response cap. |
| `claude-cli` | `claude -p --output-format json` headless on the owner's login, in an empty temporary directory, with no tools, no MCP servers, hooks disabled, and `claude-haiku-4-5-20251001` / `claude-opus-5` (configurable). |
| `codex-cli` | `codex exec --sandbox read-only` headless on the owner's login, in an empty temporary directory, reading the final message from `--output-last-message`. |
| `anthropic` (explicit only) | Messages API with `ANTHROPIC_API_KEY`, `claude-haiku-4-5-20251001` for low risk and `claude-opus-5` for high risk (both configurable), a per-call timeout, up to 2 retries on 408/409/429/5xx/529 and network errors, and a 64 KB response cap. |
| `command` | Runs a local argv without a shell: JSON on stdin (`instructions`, `input`, and the structured `request`), one `{"verdict", "confidence", "reason"}` object on stdout. |

Keys are read at call time from the environment or the macOS Keychain. They cannot be put in the policy or the user config, are never passed on a command line, and never appear in output, logs, or memory files. A run makes at most `auto_review.ai.max_reviews_per_run` reviewer calls (default 10; upkeep shares one budget across recheck and auto-review); the rest are deferred to the next run. What leaves the machine is the candidate, each evidence entry's machine status and a redacted excerpt (8,000 characters in total by default), and up to five related accepted records. The model's answer is treated as untrusted: anything other than exactly one JSON object with a valid verdict, confidence, and reason, including refusals, truncated answers, timeouts, and errors, escalates. Evidence text is sent as data inside a delimited block, and no answer can override a machine contradiction.

### Which AI It Uses

Run `aw-memory ai status` (or `--json`) to see what this machine resolves to and why. It never prints a key.

| Role | With `auto`, the first available wins |
| --- | --- |
| AI reviewer (auto-review, freshness recheck, semantic confirmation) | 1. an OpenAI-compatible endpoint you configured (with a key, or on loopback); 2. the Claude Code CLI, signed in; 3. the Codex CLI, signed in; 4. none (machine checks only) |
| Embeddings | 1. your OpenAI-compatible embeddings endpoint; 2. LM Studio at `http://127.0.0.1:1234/v1` with an embedding model (Qwen3-Embedding preferred, then nomic-embed-text); 3. Ollama; 4. Voyage AI with `VOYAGE_API_KEY`; 5. the offline `local` provider |

No API key is needed by default: the Claude Code or Codex CLI uses your existing login. The CLI is found through `AW_MEMORY_CLAUDE_BIN` / `AW_MEMORY_CODEX_BIN` (a path, or `none` to disable), then `PATH` and common install directories, then on macOS the newest Claude Code build bundled with the Claude desktop app. A CLI that reports itself signed out is skipped; sign it in with `claude auth login` (or `claude setup-token` for a long-lived token) or `codex login`. `ANTHROPIC_API_KEY` on its own selects nothing.

To use an API instead, configure tier 1 in `~/.aw-memory/config.json` (non-secret settings only; credential-looking fields are refused):

```json
{
  "version": 1,
  "ai": { "endpoint": { "base_url": "https://api.anthropic.com/v1", "model": "claude-haiku-4-5", "escalation_model": "claude-opus-5" } },
  "embeddings": { "endpoint": { "base_url": "https://api.openai.com/v1", "model": "text-embedding-3-small" } }
}
```

The example points the reviewer at Anthropic's OpenAI-compatible endpoint, which takes `ANTHROPIC_API_KEY`; DeepSeek (`https://api.deepseek.com/v1`, `DEEPSEEK_API_KEY`), OpenAI (`OPENAI_API_KEY`), OpenRouter (`OPENROUTER_API_KEY`), and a local LM Studio chat model (`http://127.0.0.1:1234/v1`, no key) work the same way. `AW_MEMORY_AI_BASE_URL`, `AW_MEMORY_AI_MODEL`, and `AW_MEMORY_AI_ESCALATION_MODEL` (and the `AW_MEMORY_EMBEDDINGS_*` pair) do the same from the environment, and `AW_MEMORY_AI_PROVIDER` pins one provider. A project policy can also name an endpoint (`auto_review.ai.endpoint`), but then only that provider's well-known key is sent, never your `AW_MEMORY_AI_API_KEY`.

Setting a key: export it in your shell, or on macOS store it in the login Keychain so the nightly launchd job finds it too:

```sh
pbpaste | aw-memory ai set-key AW_MEMORY_AI_API_KEY   # or: aw-memory ai set-key DEEPSEEK_API_KEY, then paste at the hidden prompt
```

The key is read from stdin only (never from an argument) and stored as service `aw-memory`, account `<ENV_NAME>`. Remove it with `security delete-generic-password -s aw-memory -a <ENV_NAME>`. `AW_MEMORY_DISCOVERY=off` turns off CLI discovery, the LM Studio probe, the user config, and Keychain reads, for CI.

### From Hooks

With `auto_review.trigger` set (the scaffold writes `["session-end", "post-commit"]`), the Stop, SessionEnd, and git post-commit hooks start `review auto --background` detached after capturing, so the hook returns at once. The run is time-boxed by `auto_review.timeout_ms`, never overlaps another run, refreshes `review-digest.md`, and logs a summary line to `.aw/memory/cache/hook.log`. Set `"trigger": []` to run auto-review only by hand or from a schedule.

When a low-risk candidate escalates only because the AI reviewer failed or was unavailable (a signed-out CLI, a network error, a timeout), the Stop hook asks the working agent once per session to review up to `auto_review.in_session_limit` (default 5) of them with the `aw_memory_review` MCP tool, recorded with reviewer `agent`. It never offers high-risk items, never fires while Claude Code reports `stop_hook_active`, and an agent cannot accept a candidate auto-review tiered high. Turn it off with `"in_session_review": false`. A headless reviewer run sets `AW_MEMORY_HOOKS_DISABLED=1`, so it never fires the project's hooks.

## Evidence Freshness

Accepted memory cites files, line ranges, and commits that keep changing. A freshness check compares each accepted record's evidence with the fingerprints stored when it was reviewed, so a fact whose source changed is never shown as current without a warning:

```bash
aw-memory freshness check              # classify and record; appends to .aw/memory/freshness.jsonl
aw-memory freshness check --dry-run    # classify only
aw-memory freshness recheck            # reconfirm, retire, or escalate records that may be stale
aw-memory freshness recheck --dry-run --no-ai
aw-memory freshness status [--json]    # recorded state plus what a check would find now; writes nothing
```

Each checkable evidence entry is:

| Class | Meaning | What happens |
| --- | --- | --- |
| fresh | The cited lines, file, or commit are unchanged. | Nothing. |
| moved | The same lines, or the quote, now sit elsewhere in the file, or in a file git reports as renamed (`git diff -M` from the commit recorded at the last verification, else the last 200 commits of `git log -M`). | The entry is re-anchored with a `reanchor` event carrying the new ref, such as `docs/build.md:5` or `docs/handbook.md:2`. |
| changed | The file exists, but the cited content differs. | The record becomes possibly stale (`needs_recheck`). |
| gone | The file or commit no longer exists. | The record becomes possibly stale. |

Records reviewed before evidence verification existed (or accepted by hand without it) get one `baseline` verification, which stores their fingerprints. A record last verified more than `freshness.max_age_days` ago (default 90) is verified again in full. Checks never edit `events.jsonl`; they append events to `.aw/memory/freshness.jsonl`, and a record's state is folded from that log when memory is read.

A possibly stale record is labeled `POSSIBLY STALE (cited evidence changed on <time>; recheck pending)` in boot context, search, tool lookup, guard output, projections, and generated doc blocks. The guard caps it at `warn` with a "may be stale" note, so it never blocks or gates an action. Session start adds one line, "N memories may be stale". `report`, `maintain`, and `doctor` count it.

A recheck runs each possibly stale record through the automatic review pipeline against its current evidence:

| Result | Decision | Effect |
| --- | --- | --- |
| Machine verification passes, and the AI reviewer (if configured) says `supports` | reconfirm | A `reconfirm` event stores the new fingerprints; the label goes away. High-risk records need the escalation model's `supports` at `auto_review.min_confidence`, as in auto-review. |
| Any evidence contradicted (a quote that is gone, a missing file or commit), or the AI reviewer says `contradicts` with at least `min_confidence`, on a record auto-review accepted (`reviewed_by: auto`) | retire | A new `retired` record with reviewer `auto` and the reason supersedes the old one, which leaves current memory. Scripts and workflows stay scripts and workflows, so tool lookup and the guard warn about the retired command. |
| The same finding on a record a human or agent reviewed | escalate | Never retired automatically: it stays labeled and appears under "Possibly Stale Memory" with a "possibly stale: ..." reason, so a person decides. |
| Anything else (no verified evidence, high risk without an AI reviewer, a malformed or failed answer, low confidence) | escalate | The record stays labeled and appears under "Possibly Stale Memory" in `review digest`. A re-run skips it until its evidence or the reviewer settings change. |

Retirement is the only recheck outcome that writes `events.jsonl`, through the same supersession backlink as `review supersede`. It is reversible the same way: record the fact again with current evidence.

With `freshness.trigger` set to `["post-commit"]` (the scaffold does this), the git post-commit hook starts `freshness check --head --background` detached. It checks only the records whose file or test evidence cites a path the commit changed (both sides of a rename), and with `freshness.auto_recheck` it rechecks what it flagged, refreshes the digest, and logs one line to `hook.log`. It is time-boxed by `freshness.timeout_ms` and waits for the auto-review lock rather than overlapping a review run. A full check runs from `maintain` or by hand.

## Semantic Judgement

The scaffold turns on semantic retrieval with provider `auto`: a local Ollama server with `nomic-embed-text` pulled, else the Voyage AI API when `VOYAGE_API_KEY` is set, else the built-in offline `local` provider. Nothing needs configuring, and a provider that fails falls back to `local` for the rest of the call. To pick one explicitly, set `retrieval.adapters.embeddings.provider` to `ollama`, `voyage`, `local`, or `command` (see the policy reference).

```bash
ollama pull nomic-embed-text          # optional: a local model auto-review and search will use
export VOYAGE_API_KEY=...             # optional: the Voyage AI API, when no Ollama is running
aw-memory search "why are the charts slow" --explain   # shows which provider ran
```

The same provider judges meaning in four places. Similarity alone never changes accepted memory:

| Where | What you see | What it can change |
| --- | --- | --- |
| `review auto` | "semantic near-duplicate of `mem_...`" merges; "possible near-duplicate" or "possible semantic conflict" escalations | Merges only with the AI reviewer's confirmation, or without one when the wording also mostly agrees; everything uncertain goes to the digest. |
| `review auto` after accepting a result or decision | "close open question `mem_...`" lines and a digest section | Closes a question only when the AI reviewer confirms the answer with confidence of at least `semantic.close_min_confidence` (0.9). |
| `guard` and the pre-tool-use hook | `semantic.similar_record` warnings when no record matched by path | Warn only, never block. In the hook it reads cached vectors only and stays within `semantic.guard_budget_ms` (150 ms), or is skipped; background auto-review and `maintain` keep the cache warm. |
| `close-session`, `report`, `docs drift` | `semantic:<score>` reasons on possibly answered questions; "Possibly Paraphrased Stale Claims (suggestions)" | Nothing: they are suggestions for a person. |

Tune thresholds in the policy `semantic` section. The defaults depend on the provider, because the offline `local` provider scores paraphrases lower than a model.

## Health Report

```bash
aw-memory report                 # Markdown to stdout
aw-memory report --html          # also writes .aw/memory/projections/report.html
aw-memory report --json          # the structured report
aw-memory report --as-of 2026-12-01T00:00:00Z
```

| Section | What it shows |
| --- | --- |
| Action items | Counted problems and informational items, most important first. |
| Memory growth | Ledger and inbox counts by status and type, and records added per month with a running total. |
| Stale facts | Conflicting accepted records (same type, scope, and subject) and accepted records that are expired or carry `superseded_by` links (the same checks as `doctor`). |
| Unresolved candidates | Inbox candidates and any candidate lines in the ledger, oldest first, with age in days. |
| High-risk guards | Policy mode, blocked and human-only command patterns, domains with their effective outcome, and accepted records that guard with `block` or `needs_human` (including warn-only downgrades). |
| Retired or inactive records still referenced | Doc lines that name a retired script path or a superseded, expired, retired, or rejected record id (the `docs drift` rules), and current accepted records whose statement does the same. |
| Open questions aging | Accepted, current open questions with days open. |
| Evidence gaps | Current accepted records with one evidence entry, only conversation evidence, low confidence, or a cited project file that no longer exists. |
| Evidence freshness | Recorded freshness: possibly stale records with the reason, how many a recheck escalated, records never verified, records due for re-verification, and the last check time. It reads `freshness.jsonl`, not the files; `freshness check` looks at the files. |
| Compaction | How many records `aw-memory compact` would summarize. |

The report is deterministic: the same ledger, inbox, policy, docs, and `--as-of` time give the same output. Without `--as-of` the current time is used, so ages change from day to day. Record text is untrusted: Markdown output keeps each value on one line, and the HTML page escapes every value, has no scripts, loads nothing external, and follows the system light or dark setting.

The MCP tool `aw_memory_report` returns the same report (`structuredContent` equals `report --json`, text equals the Markdown). It is read-only and never writes the HTML file.

`report.html` depends on the report time, so `project docs --check` does not compare it. Regenerate it with `report --html` or `maintain`.

## Maintenance Command

```bash
aw-memory maintain           # validate, rebuild index and projections, drift, report
aw-memory maintain --check   # same checks, writes nothing (for CI)
```

Steps:

1. Validate the ledger, the inbox with the ledger, and the policy. Invalid memory stops here with exit 1.
2. Run a full freshness check and record the results (with `--check`, classify only; unrecorded results are listed as information). Skipped when `freshness.enabled` is false. Maintain does not recheck; run `freshness recheck` or `upkeep`.
3. Rebuild the SQLite index (skipped with `--check`, and reported as information when `sqlite3` is missing).
4. Write the projections (`project docs`). With `--check`, compare them instead; out-of-date files are a problem.
5. Check the configured docs for drift.
6. Build the report and, without `--check`, write `report.html`.

| Exit code | Meaning |
| --- | --- |
| 0 | No problems. Informational items (aging candidates, evidence gaps, compaction candidates) may be listed. |
| 2 | Problems: conflicts, stale accepted records, possibly stale records (evidence changed after review), docs drift, or (with `--check`) out-of-date projections. |
| 1 | Error, including an invalid ledger, inbox, or policy. |

Maintain never accepts, rejects, or supersedes records. Every fix still goes through review (see the `workspace:project-memory-maintenance` skill).

### Configuration

The `maintenance` section of `.aw/memory/policy.yaml` sets which docs are checked and the age thresholds (defaults: candidates 14 days, open questions 30 days, compaction 180 days). See Maintenance in the `workspace:project-memory-policy` reference.

```json
{
  "version": 1,
  "maintenance": { "docs": ["README.md", "docs"], "candidate_age_days": 14 }
}
```

### A Read-Only CI Check

`maintain --check` writes nothing, so it can fail a pull request build when memory has problems. This is separate from the nightly upkeep below, which writes.

```yaml
# .github/workflows/memory-health.yml (or the equivalent in your CI)
name: memory-health
on:
  pull_request:
permissions:
  contents: read
jobs:
  maintain:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/checkout@v4
        with:
          repository: <org>/<aw-repo>
          path: .aw-tooling
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: node .aw-tooling/scripts/aw-memory.mjs maintain --check
```

If generated projections are not committed, drop `--check` in CI or run `aw-memory project docs` first, otherwise missing projections are reported as a problem.

## Scheduled Upkeep

Once a project is scaffolded, memory keeps itself current with one unattended nightly job. A human only reads the digest when the session-start note says something needs them.

```bash
aw-memory upkeep                      # the full job; exit 0 for any finding, 1 only for invalid memory
aw-memory upkeep --dry-run            # what a run would do; writes nothing, not even caches
aw-memory upkeep --time-budget 300    # bound the slow steps to 5 minutes (default upkeep.time_budget_s, 600)
aw-memory embeddings warm             # only the embedding warm-up step
```

Steps, in order (each listed with its status, duration, and counts):

| Step | What it does |
| --- | --- |
| validate | Self-repair (see [Self-Repair And Quarantine](#self-repair-and-quarantine)), then the ledger, inbox, freshness log, and policy. Invalid memory records the run as `broken` and exits 1. Always runs. |
| freshness | A full freshness check, then a recheck of every possibly stale record (up to 500). |
| auto-review | Auto-review of the whole inbox, in passes of 500 until none is left or the budget is spent. |
| embeddings | Embeds every current accepted record into the cache, so the pre-tool-use hook's semantic guard has vectors. `off` when semantic judgement is off. |
| index | Rebuilds the SQLite index (`skipped` without `sqlite3`). |
| projections | Rewrites every projection. |
| doc-blocks | Refreshes `aw-memory` marker blocks in the maintenance docs (`maintenance.docs`, else README, AGENTS, CLAUDE, `docs/`) that already contain markers. A doc without markers is never written; a doc with a malformed marker is left unchanged and reported. |
| docs-drift | Checks the same docs for drift and paraphrase suggestions. |
| compaction | Writes the compaction summary. |
| digest | Writes `projections/review-digest.md` and counts what needs a human (escalated candidates plus possibly stale records a recheck escalated). |
| report | Builds the health report and writes `projections/report.html`. |

Behaviour:

- Routine findings never fail the run: drift, escalations, possibly stale records, a provider that is down, or a step that throws. A failed step is recorded with its error, the later steps still run, and the run status is `degraded`.
- The time budget bounds freshness, auto-review, and embeddings; once it is spent they are skipped (`time budget used up`) and the local steps after them still run, so projections, the digest, and the report always describe the current ledger.
- A run holds `.aw/memory/cache/upkeep.lock`. An overlapping run skips with exit 0; a lock older than the budget plus 10 minutes is treated as left by a dead run.
- Every real run writes `.aw/memory/cache/upkeep-last.json` (`aw-memory.upkeep-run.v1`): start and finish times, duration, per-step status, duration, and counts, headline counts, errors, and `needs_review`.
- `upkeep --background` (what the scheduler and the catch-up run) prints nothing, writes one summary line to `.aw/memory/cache/hook.log`, and always exits 0.
- `maintain` is unchanged: it shares the validate, freshness check, index, embeddings, projections, and report steps, but never reviews, rechecks, syncs doc blocks, or writes the digest.

### Local Schedule

The scaffold installs the nightly schedule by default, and prints exactly what it installed and how to remove it. For an existing project:

```bash
aw-memory schedule install      # --scheduler launchd|systemd|cron to choose; --dry-run to preview
aw-memory schedule status       # scheduler entry, job script, CLI path, CI workflow, and the last run
aw-memory schedule uninstall    # removes only this project's entry and script
```

This writes user-level configuration outside the project and uses no external service:

- The job script `~/.aw-memory/schedule/<id>.sh`, where `<id>` is the first 12 hex characters of sha256 of the project path. It runs `node "${AW_MEMORY_BIN:-<absolute path of scripts/aw-memory.mjs>}" upkeep --root <project> --background`, the same CLI resolution as the harness hooks, and exits quietly when the CLI or the project's `.aw/memory/` is gone.
- macOS: a per-user launchd agent `~/Library/LaunchAgents/com.aw-memory.upkeep.<id>.plist`, loaded with `launchctl bootstrap gui/<uid>`. launchd runs a calendar job it missed during sleep when the machine wakes.
- Linux: a systemd user timer (`~/.config/systemd/user/aw-memory-upkeep-<id>.{service,timer}`, `Persistent=true`) when `systemctl --user` works; otherwise one line in the user crontab ending with `# aw-memory-upkeep:<id>`.
- The time is `upkeep.time` (local, `HH:MM`) or a fixed time between 02:00 and 04:59 derived from the project path, so projects on one machine do not all start at once.

Install is idempotent: files are rewritten and the agent reloaded only when the content changes, other LaunchAgents, units, and crontab lines are never touched, and a changed time replaces this project's crontab line in place. Uninstall removes only this project's entry and script. Scaffold with `--schedule none` to skip it; when the `CI` environment variable is set the scaffold skips it unless `--schedule local` is passed.

### Catch-Up And The Review Note

A laptop that was off at the scheduled time catches up at the next session: when `upkeep.catch_up_hours` is set (the scaffold writes 36) and the last run finished longer ago than that, or never ran, the session-start hook starts `aw-memory upkeep --background` detached (time-boxed, and skipped while a run holds the lock). The hook itself returns at once.

When the last run left items for a human, session-start boot context ends with one line, for example `2 items need your review: see .aw/memory/projections/review-digest.md.` That line is the only human touchpoint; everything else is automatic.

### CI Upkeep (Opt-In)

For a repository where memory should change through pull requests instead of on a laptop:

```bash
aw-memory schedule install --ci github   # writes .github/workflows/aw-memory-upkeep.yml only if absent
```

The workflow runs nightly (the derived time, in UTC) and on demand, checks out the project with full history and a clone of the agentic workspace, runs `upkeep --time-budget 900` with the offline `local` embeddings provider, commits what changed, force-pushes the single branch `aw-memory/upkeep`, and opens a pull request with `gh` when none is open (an open one is updated by the push). It never commits `.aw/memory/cache/`, the time-dependent `report.html` and `review-digest.md`, or the workspace checkout. Ledger, inbox, and freshness-log changes are committed with the projections because the projections are derived from them.

- Uses only `actions/checkout@v4`, `actions/setup-node@v4`, and the `gh` CLI preinstalled on GitHub-hosted runners; no third-party action.
- `permissions: {}` at the top; the job has `contents: write` and `pull-requests: write` only.
- Needs the repository variable `AW_WORKSPACE_REPOSITORY` (`owner/name` of the workspace; optional `AW_WORKSPACE_REF`, default `main`) and "Allow GitHub Actions to create and approve pull requests" under Settings > Actions > General. A private workspace repository also needs a read token passed to that checkout step.
- No AI reviewer runs in CI by default (runners have no signed-in CLI); to add one, set `AW_MEMORY_AI_BASE_URL`, `AW_MEMORY_AI_MODEL`, and `AW_MEMORY_AI_API_KEY: ${{ secrets.AW_MEMORY_AI_API_KEY }}` in the upkeep step's `env`. Without them auto-review is machine-only.
- Pull requests opened with the default token do not trigger other workflows; close and reopen the pull request, or use a separate token, to run checks.

The command never overwrites an existing workflow file; delete it to regenerate. It is opt-in because it needs repository settings, and it is not part of the scaffold.

## Self-Repair And Quarantine

Hooks, background runs, the MCP server, and CLI calls can write the same project at once. Every write to `events.jsonl`, `inbox.jsonl`, and `freshness.jsonl` takes the memory lock (`.aw/memory/cache/memory.lock`), and writes that touch two files are journaled, so nothing is lost or half-written. The model reference's Concurrency And Recovery section has the full contract. What a maintainer sees:

```bash
aw-memory doctor          # repairs, then reports; lists quarantine items
aw-memory doctor --json   # the same, with repairs under self_repair
aw-memory validate        # repairs first (reported on stderr), then validates
aw-memory upkeep          # its validate step repairs first
```

| Repair | When | What it does |
| --- | --- | --- |
| Interrupted operation | any command, any lock | A review or bundle import that crashed midway (`.aw/memory/cache/journal.json` exists) is finished, or undone when a file was changed by hand in the meantime. An undone operation's journal is quarantined. |
| Truncated last line | any lock | Half a JSONL line left by a crashed append is copied to quarantine, then cut off. |
| Spooled captures | any command, any lock | Hook captures that found memory busy (`.aw/memory/cache/spool/`) are added to the inbox; ids already present are skipped, invalid records are quarantined. |
| Lingering candidate | doctor, validate, upkeep | An inbox candidate whose review is already in the ledger, or an exact duplicate inbox line, is copied to quarantine and removed. |
| Orphan temp file | doctor, validate, upkeep | Temp and backup files (`*.aw-tmp-*`, `*.aw-base-*`, `*.tmp`) a crashed writer left are deleted (in the cache only when older than a minute). |

Quarantine is `.aw/memory/cache/quarantine/`. Each item is a `.data` file with the exact bytes and a `.json` report saying where they came from and why. Nothing there is deleted automatically: read the report, restore anything still needed (for example re-record a candidate with `aw-memory record`), then delete the pair. `doctor` keeps counting the items until they are gone. Every repair is also appended to `.aw/memory/cache/recovery.jsonl`.

If a command fails with "project memory is busy", another aw-memory process held the lock for more than 30 seconds. Retry; if no aw-memory process is running, the lock is stale and the next command replaces it (a lock whose pid is gone is replaced at once, one on another host after 30 seconds without a heartbeat). Editing memory files by hand while aw-memory runs bypasses the lock; prefer the review commands.

## Compaction

```bash
aw-memory compact --dry-run   # show what would be summarized
aw-memory compact             # write the summaries
```

Compaction targets old, low-value records: superseded records, rejected records, and accepted records whose validity ended, once they have been inactive for `compact_after_days`. It never touches current accepted records, candidates, or retired scripts and workflows (those still drive retired-script warnings).

It writes two regenerable files and never changes `events.jsonl`:

- `.aw/memory/projections/compacted-history.jsonl`: one summary per type, scope, and subject, with every original id, the current records that replaced them, and every evidence pointer they carried
- `.aw/memory/projections/compacted-history.md`: the same summaries for reading

The originals stay in the ledger, so `aw-memory show <id>`, `list --all`, and `search --historical` still reach them, and every supersession link keeps validating. This keeps the append-only contract: moving lines out of `events.jsonl` would be a second kind of in-place rewrite, would break validation of `supersedes` links into moved records unless every reader also loaded an archive file, and would give a transfer bundle two sources of truth. The cost is that the ledger file keeps growing; physical archiving is deferred until a project needs it.

## Moving Memory Between Projects

```bash
aw-memory export /tmp/memory-bundle
aw-memory import bundle /tmp/memory-bundle --root <other-project> --dry-run
aw-memory import bundle /tmp/memory-bundle --root <other-project>
aw-memory maintain --root <other-project>
```

`export` validates the memory and writes a directory with `events.jsonl`, `inbox.jsonl`, `freshness.jsonl`, `policy.yaml`, and `schemas.lock.json` (those that exist), copied byte-for-byte from one locked snapshot, plus `manifest.json` with each file's size and sha256. `cache/` and `projections/` are never exported; `maintain` regenerates them. The destination must be empty or new and outside `.aw/memory/`.

`import bundle` verifies every size and checksum, validates the bundle on its own and merged with the target, and only then writes:

- An empty target gets the ledger, inbox, and freshness log byte-for-byte, so a round trip gives an identical ledger and freshness history.
- The freshness log is validated against the merged ledger. A bundle made before the log was exported has no `freshness.jsonl`; it imports with the target's log unchanged, and the imported records start from the fingerprints stored at their review.
- All files are written as one journaled operation: a crash midway is finished by the next command, so a re-run reports `import.clobber` instead of leaving the inbox behind.
- A target with other records gets the bundle lines appended, when no id clashes and the merged ledger validates.
- Any id that already exists in the target refuses the whole import (`import.clobber`). Import never overwrites or rewrites a record.
- A customized target policy is kept; the bundle's policy is written only when the target has none or has the untouched default. An existing schema lock is kept.

Checksums detect corruption and accidental edits. They are not signatures: someone who can edit the bundle can also edit its manifest, so treat bundles from others as untrusted input. The records still pass the full schema and redaction checks, and imported accepted records are trusted exactly as they were in the source project, so review a foreign bundle before importing it.

Export, import, and compaction are CLI-only. The MCP server exposes only the read-only report.
