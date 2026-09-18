---
title: "Project Memory Maintenance"
weight: 57
draft: false
---

# Project Memory Maintenance

This guide covers keeping a project's memory under `.aw/memory/` healthy over months: automatic review and its digest, the health report, the maintenance command and a schedule for it, compaction of old records, and moving memory to another checkout or project. Commands run from the AW checkout (`node <aw>/scripts/aw-memory.mjs ...`) with `--root <project>`, or from the project root without `--root`.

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
4. Tiers the risk. Scripts, workflows, results, experiments, and failures are low risk by default. Decisions, invariants, operator actions, supersessions, anything that would block or need a human in the guard once accepted, and anything superseding accepted memory are high risk.
5. Optionally asks an AI reviewer whether the evidence supports the statement and whether it contradicts current memory.

Low-risk verified candidates are accepted (when an AI reviewer is configured, only if it agrees). High-risk candidates are accepted only when the AI reviewer's escalation model supports them with at least `auto_review.min_confidence`; without an AI reviewer they always escalate. Every decision is recorded as a normal review with reviewer `auto`, each stage's result, the model id, and fingerprints of the cited content, so it can be audited and undone with `review supersede`, `review reject`, or a new record. A record accepted this way only ever warns in the guard unless the policy sets `auto_review.allow_auto_block`.

The digest is the one page to read. It lists each escalated candidate with the reason, automatic rejections, and counts for the window (default 7 days). Decide an escalation with `review accept`, `review reject`, or `review edit` followed by `review auto`. A re-run skips escalations whose content and reviewer settings did not change.

### AI Reviewer

Configured under `auto_review.ai` in `policy.yaml` (see the `workspace:project-memory-policy` reference):

| Provider | Behaviour |
| --- | --- |
| `none` (default without the section) | Machine checks only; high-risk candidates escalate. |
| `auto` (what the scaffold writes) | `anthropic` when `ANTHROPIC_API_KEY` is set in the environment of the run, else `none`. |
| `anthropic` | Messages API with `claude-haiku-4-5-20251001` for low risk and `claude-opus-5` for high risk (both configurable), a per-call timeout, up to 2 retries on 408/409/429/5xx/529 and network errors, and a 64 KB response cap. |
| `command` | Runs a local argv without a shell: JSON on stdin (`instructions`, `input`, and the structured `request`), one `{"verdict", "confidence", "reason"}` object on stdout. |

The key is read only from `ANTHROPIC_API_KEY` at call time. It cannot be put in the policy, is never passed on a command line, and never appears in output, logs, or memory files. What leaves the machine is the candidate, each evidence entry's machine status and a redacted excerpt (8,000 characters in total by default), and up to five related accepted records. The model's answer is treated as untrusted: anything other than exactly one JSON object with a valid verdict, confidence, and reason, including refusals, truncated answers, timeouts, and errors, escalates. Evidence text is sent as data inside a delimited block, and no answer can override a machine contradiction.

### From Hooks

With `auto_review.trigger` set (the scaffold writes `["session-end", "post-commit"]`), the Stop, SessionEnd, and git post-commit hooks start `review auto --background` detached after capturing, so the hook returns at once. The run is time-boxed by `auto_review.timeout_ms`, never overlaps another run, refreshes `review-digest.md`, and logs a summary line to `.aw/memory/cache/hook.log`. Set `"trigger": []` to run auto-review only by hand or from a schedule.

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
2. Rebuild the SQLite index (skipped with `--check`, and reported as information when `sqlite3` is missing).
3. Write the projections (`project docs`). With `--check`, compare them instead; out-of-date files are a problem.
4. Check the configured docs for drift.
5. Build the report and, without `--check`, write `report.html`.

| Exit code | Meaning |
| --- | --- |
| 0 | No problems. Informational items (aging candidates, evidence gaps, compaction candidates) may be listed. |
| 2 | Problems: conflicts, stale accepted records, docs drift, or (with `--check`) out-of-date projections. |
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

### Sample Schedule

Nothing is installed for you. Pick one of these, adapt the paths, and add it only if the project owner wants a scheduled job.

A weekly cron entry that refreshes projections and the HTML report on a working copy:

```cron
# m h dom mon dow  command
0 6 * * 1  cd /path/to/project && node /path/to/aw/scripts/aw-memory.mjs maintain >> .aw/memory/cache/maintain.log 2>&1
```

A CI job that fails the build when memory has problems. `--check` writes nothing, so it is safe on a read-only checkout:

```yaml
# .github/workflows/memory-health.yml (or the equivalent in your CI)
name: memory-health
on:
  pull_request:
  schedule:
    - cron: "0 6 * * 1"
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
          node-version: 20
      - run: node .aw-tooling/scripts/aw-memory.mjs maintain --check
      - run: node .aw-tooling/scripts/aw-memory.mjs report --html
        if: always()
```

If generated projections are not committed, drop `--check` in CI or run `aw-memory project docs` first, otherwise missing projections are reported as a problem.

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

`export` validates the memory and writes a directory with `events.jsonl`, `inbox.jsonl`, `policy.yaml`, and `schemas.lock.json` (those that exist), copied byte-for-byte, plus `manifest.json` with each file's size and sha256. `cache/` and `projections/` are never exported; `maintain` regenerates them. The destination must be empty or new and outside `.aw/memory/`.

`import bundle` verifies every size and checksum, validates the bundle on its own and merged with the target, and only then writes:

- An empty target gets the ledger and inbox byte-for-byte, so a round trip gives an identical ledger.
- A target with other records gets the bundle lines appended, when no id clashes and the merged ledger validates.
- Any id that already exists in the target refuses the whole import (`import.clobber`). Import never overwrites or rewrites a record.
- A customized target policy is kept; the bundle's policy is written only when the target has none or has the untouched default. An existing schema lock is kept.

Checksums detect corruption and accidental edits. They are not signatures: someone who can edit the bundle can also edit its manifest, so treat bundles from others as untrusted input. The records still pass the full schema and redaction checks, and imported accepted records are trusted exactly as they were in the source project, so review a foreign bundle before importing it.

Export, import, and compaction are CLI-only. The MCP server exposes only the read-only report.
