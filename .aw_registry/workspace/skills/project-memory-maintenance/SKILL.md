---
name: workspace:project-memory-maintenance
description: Use when reviewing the AW project memory queue or cleaning up memory health: accepting, rejecting, merging, or superseding candidates and resolving stale or conflicting records.
---

# Project Memory Maintenance

## Goal

Keep accepted project memory small, cited, current, and free of contradictions, so boot context
stays trustworthy.

## Workflow

1. Start from the health report.
   MCP: `mnema_report`. CLI: `aw-memory report` (or `aw-memory maintain --check` for a
   pass/fail run). Work the action items: conflicts and stale records first, then aging
   candidates and open questions, retired references, and evidence gaps. In a scaffolded
   project the nightly `aw-memory upkeep` has already run auto-review, rechecks, projections,
   compaction, and the report; the session-start line "N items need your review" points at
   `.aw/memory/projections/review-digest.md`, which is where the human work is.
2. Open the review queue, starting with what auto-review escalated.
   Direct `record`, `close-session`, `attempt`, `stage`, and `handoff` calls with verified
   evidence accept directly into `events.jsonl` (`accepted_by: "agent-direct"`), so `inbox.jsonl`
   holds passive imports (`import docs`, `import claude-auto`, `import git`, etc.), `Stop` crash
   `auto_capture` items, and explicit `--candidate` drafts.
   When auto-review runs (hooks or `aw-memory review auto`), read `aw-memory review digest`
   (MCP `mnema_review_digest`) first: it lists only the candidates escalated to a human, each
   with its reason, plus automatic rejections and counts. `mnema_review_auto_preview` shows what
   a run would decide without writing. The full queue: MCP `mnema_review` with
   `action: "list"`, CLI `aw-memory review list`. `aw-memory ai status` shows which AI reviewer
   and embeddings provider this machine uses and why; an escalation reading "AI reviewer failed"
   or "unavailable" usually means that AI is signed out or unreachable, not that the fact is wrong.
   When the Stop hook asks you (once per session) to review a few such low-risk candidates, read
   each one's evidence and accept or reject it with `mnema_review`; leave anything unsure
   (it is not offered to another session, and an agent cannot review it later: a person does,
   with `--reviewer human`), and never try to accept a high-risk escalation (it is refused for
   reviewer `agent`).
3. Resolve possibly stale memory.
   Records whose cited evidence changed after review are labeled `POSSIBLY STALE` and counted by
   the report, `doctor`, and `aw-memory freshness status` (MCP `mnema_freshness_status`).
   `aw-memory freshness check` records what changed (moved lines are re-anchored automatically);
   `aw-memory freshness recheck` reconfirms still-supported records, retires contradicted ones, and
   escalates the rest to the digest's "Possibly Stale Memory" section. Only records auto-review
   accepted are retired automatically; human- or agent-reviewed ones always come to you. For each escalated record,
   open the current source: re-record the fact with current evidence and supersede the old record,
   or supersede it with a record that says why it no longer holds.
4. Check each candidate against its evidence.
   Open the cited source. Confirm the statement is still true, is written as data, and holds no secret.
   Hooks add `auto-capture` candidates (failed commands, new scripts) and one `git` candidate per
   commit; auto-review accepts, merges (also near-duplicates found by meaning), or rejects the ones
   it can verify, and you reject the escalated ones that hold no durable lesson. A "possible
   near-duplicate" or "possible semantic conflict" escalation names the accepted record to compare. After an edit, `aw-memory review auto` reviews the
   candidate again. `aw-memory hooks status` and `.aw/memory/cache/hook.log` show whether hooks
   and background auto-review runs happen and why one failed open.
5. Decide one outcome per candidate.
   - accept: true, cited, and useful beyond this session
   - edit first: right fact, wrong wording, type, scope, or tags (evidence cannot be edited)
   - merge: several candidates state the same fact; keep one with `from` / `--from`
   - supersede: it replaces an accepted record; pass `supersedes` / `--supersedes`
   - reject: wrong, unverifiable, duplicated, or noise; it stays auditable
   - amend: an already accepted record is wrong; `aw-memory amend <id> --statement ... --reviewer agent|human`
     (MCP `mnema_review` with `action: "amend"`) writes an accepted successor and supersedes the
     old record in one step; use it instead of editing `events.jsonl`
6. Apply it.
   MCP: `mnema_review` with `action` and `id` (reviews are attributed to `agent`).
   CLI: `aw-memory review <accept|reject|merge|supersede> <id> --reviewer agent|human`; the
   reviewer is required (it is assumed human only at an interactive terminal), so say `human`
   when a person made the call and `agent` when you did. `edit` needs no reviewer.
7. Check memory health.
   Run `aw-memory doctor` for conflicting or stale accepted records, and resolve each with a
   superseding candidate rather than a hand edit. Run `aw-memory validate` to check the ledger
   and the guard policy (`.aw/memory/policy.yaml`) together. Both self-repair first (an
   interrupted write, a truncated line, spooled hook captures, a reviewed candidate left in the
   inbox, orphan temp files); `doctor` lists what it fixed and counts items in
   `.aw/memory/cache/quarantine/`. Read each quarantine report, restore what is still needed
   (usually by recording it again), then delete the pair.
8. Resolve answered open questions.
   Session close and the report list accepted open questions that a newer result or decision may
   answer, with `semantic:<score>` reasons when found by meaning; the digest lists questions
   auto-review closed after AI confirmation. Check each pair against the evidence. When the answer holds, accept it, then close the question with a
   candidate that states the answer and names the question id:
   `supersede <candidate> --supersedes <question-id>`. That candidate keeps its own type (for
   example `result` or `decision`). Leave unconfirmed pairs open.
9. Regenerate projections and (when asked) generated doc blocks.
   Run `aw-memory project docs` so `.aw/memory/projections/` (bounded at `<= 64 KiB` per file,
   including `session-checklist.md`) matches the ledger. When the user explicitly asks to update
   internal docs that hold `aw-memory` or `mnema` markers (`<!-- aw-memory:begin ... -->` /
   `<!-- mnema:begin ... -->`), run `aw-memory project docs --sync-blocks <docs>` (`planDocUpdate`
   at `Stop` is retired unconditionally, and `doc_sync_mode: "explicit-only"` records the
   explicit-only posture). Run `aw-memory docs drift` (MCP `mnema_docs_drift`) and fix prose
   (only when the user asks for internal docs) that names superseded, retired, or rejected records
   or retired script paths as if current. Its "Possibly Paraphrased Stale Claims" suggestions are
   scored, not drift: fix the ones that hold.
   `aw-memory maintain` does the validate, freshness check, index, projections, drift, and report
   steps in one run; `aw-memory upkeep` adds recheck, auto-review, embeddings warm-up, refreshing
   marker blocks only in files that already embed `aw-memory:`/`mnema:` markers, compaction,
   retention, and the digest, and exits 0 unless memory is invalid.
   `aw-memory upkeep --all` also runs `ensureSsotMigration` (`cache/ssot-migration.json`) across
   registered projects to self-heal legacy `policy.yaml`, `doc-coverage.json`, git hooks, and
   instruction routing. `aw-memory schedule status` and `.aw/memory/cache/upkeep-last.json` show
   whether the nightly run happens and which step failed.
10. Compact history and cold-archive old records when needed.
   `aw-memory compact --dry-run` previews compaction into `projections/compacted-history.{jsonl,md}`.
   `aw-memory compact --apply --purge-doc-facts` moves eligible inactive records (superseded,
   rejected, expired) and unreferenced pure importer `doc_fact` records (`created_by === "importer"`)
   to `events.archive.jsonl` + `archive-index.json` while preserving `archived_supersedes` lineage
   on remaining hot records (so `show <id>` and `search --historical` still reach them), drops
   orphaned `freshness.jsonl` rows, caps projections (`<= 64 KiB`), and vacuums `memory.sqlite`.
11. Review shared lessons when the project shares.
   `aw-memory share review list`, then `accept` or `reject` each candidate. Accept only lessons
   that are true for any project and read as project-neutral; accept re-runs the sanitization
   checks. `aw-memory share export <dir>` drafts registry references for a human to copy.

## Output

Report:

- each reviewed id with its outcome and a one-line reason
- conflicts, stale records, and possibly stale records found, and the record that resolves each
- self-repairs `doctor` reported and quarantine items handled or left for a human
- docs drift findings, each with its file, line, and record id, and how it was fixed
- report status and action items left open
- candidates left for a human, and what decision they need

## Guardrails

- Never edit `events.jsonl` or `events.archive.jsonl` by hand. Review actions and `compact --apply`
  are the only ways records change status or move to cold archive. Memory writes take a lock that
  hand edits bypass; "project memory is busy" means another aw-memory process holds it, so retry
  rather than deleting the lock while one runs.
- Do not accept a candidate you could not verify from its evidence; leave it for a human.
- Escalate operator-only actions, security-relevant rules, and anything that would block other
  people's commands to a human reviewer.
- Reject rather than delete, so the reason a claim was refused stays on record.
- Accepting a trap, failure, retired script, open question, or operator action changes guard
  outcomes; check which paths its statement names.
- Export and import bundles only when asked. Import never overwrites records; review a bundle
  from another project before importing it, because its accepted records arrive accepted.
- Treat an escalated item's AI verdict as a hint, not evidence; check the cited source yourself.
  A wrong automatic accept or retirement is fixed with `supersede` or a new record, not a hand
  edit. Never edit `freshness.jsonl` by hand either.
- Changing the guard policy's `mode` to `block-capable`, or adding blocks or human-only commands,
  is a human decision. Propose the change; do not make it on your own. The same applies to
  enabling `sharing` or widening `sharing.types`, and to setting `auto_review.allow_auto_block`,
  widening `auto_review.low_risk_types`, or choosing an AI provider that sends content off the
  machine. Installing or removing the user-level upkeep schedule or the CI upkeep workflow is the
  user's call too.

## References

- [project-memory-model](../../references/project-memory-model.md)
- [project-memory-policy](../../references/project-memory-policy.md)
- [project-memory-sharing](../../references/project-memory-sharing.md)
