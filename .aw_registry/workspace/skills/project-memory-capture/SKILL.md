---
name: workspace:project-memory-capture
description: Use when a task produced durable project learning (a decision, trap, failed approach, new script, or open question) that should be proposed to AW project memory with evidence.
---

# Project Memory Capture

## Goal

Turn what a session learned into small, cited candidate records that a reviewer can accept, so the
next session does not rediscover it.

## Workflow

1. Pick what is worth keeping.
   Keep facts a future session would otherwise re-derive or get wrong: decisions and why, traps,
   failed approaches with their cause, new or retired scripts, invariants, and open questions.
   Skip progress notes and anything already in the code or in memory (search first).
2. Choose one record type per fact.
   Use `decision`, `trap`, `failure`, `script`, `invariant`, `open_question`, `result`, or another
   type from the memory model. Split compound findings into separate records.
3. Write the statement as data.
   One or two sentences describing what is true, with a short stable `subject` for lookup.
   Describe the fact ("X fails when Y"); do not address the reader ("always do X").
   For traps, failures, retired scripts, and operator actions, name the risky path or script in
   the statement (for example `scripts/export.mjs`); the guard matches paths named there.
4. Attach evidence.
   Cite the file, command, commit, test, or URL that shows it. Keep quotes to 25 words or fewer.
   A fact with no evidence is not ready to record.
5. Record it as a candidate.
   MCP: call `aw_memory_record` with `type`, `subject`, `statement`, and `evidence`.
   CLI: `aw-memory record <type> --subject "..." --statement "..." --evidence file:<path> [--quote "..."]`.
6. At the end of a session, close it in one call.
   MCP: `aw_session_close` with `decisions`, `learned`, `traps`, `failed`, `invariants`, `scripts`,
   `artifacts`, `next`, plus `changed`, `commands`, and `regenerate` for context (or a `summary`).
   CLI: `aw-memory close-session --decision "..." --learned "..." --next "..."` or `--summary <file>`.
   Each item becomes a typed, cited candidate. Pass `no_learning` / `--no-learning "<reason>"` when
   nothing durable came out of a session that changed code, which `strict` / `--strict` requires.
   Pass the "possibly answered open questions" it reports to the reviewer.
   With session hooks installed, each stop already captures failed commands and new scripts from
   the transcript as `auto-capture` candidates; still close with decisions, learnings, and next
   steps, which the transcript alone cannot supply.
7. Update the human docs your change affected.
   When the session changed behaviour, update the docs that describe it for human readers, clearly
   and concisely, and capture the same learning in memory: both, never one instead of the other.
   Edit only what the change made wrong or incomplete. With hooks installed, the Stop hook asks once
   per session when a doc whose facts name a changed file was not touched; it never edits docs.
8. Leave promotion to review.
   Candidates stay out of boot context and default search until project memory maintenance reviews them.

## Output

Report:

- each recorded candidate id with its type, subject, and evidence ref
- facts you chose not to record, and why
- anything that looks like it supersedes an accepted record, named by id, for the reviewer
- the session-close strict result and any open questions it flagged as possibly answered
- each human doc updated for the change, or why none needed it

## Guardrails

- Never put secrets, tokens, credentials, or personal data in any field; the redaction check
  rejects obvious cases, but the rest is on you.
- Do not record claims you did not verify in this session; mark uncertainty with `confidence: low`.
- Do not use capture to change accepted memory. Corrections are new candidates that a reviewer
  supersedes the old record with.
- Recording requires an initialized `.aw/memory/`; it never creates one.
- Do not edit text inside `aw-memory` markers in docs to record a fact; the next sync overwrites it.
- Capture is project-local. Sharing a lesson with other projects is a separate, opt-in step on
  accepted records (`aw-memory share propose`); see project-memory-sharing.

## References

- [project-memory-model](../../references/project-memory-model.md)
- [project-memory-sharing](../../references/project-memory-sharing.md)
