---
name: workspace:project-memory-capture
description: Use when a task produced durable project learning (a decision, trap, failed approach, new script, or open question) that should be recorded to AW project memory with evidence.
---

# Project Memory Capture

## Goal

Turn what a session learned into small, cited memory records with verified evidence so the next
session does not rediscover them.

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
5. Record it directly (or queue as a candidate when unverified).
   MCP: call `mnema_record` with `type`, `subject`, `statement`, and `evidence` (pass
   `candidate: true` to queue).
   CLI: `aw-memory record <type> --subject "..." --statement "..." --evidence file:<path> [--quote "..."] [--candidate]`.
   `record` runs deterministic `evidence-verify` on `file`, `commit`, and `test` evidence and writes
   directly to `events.jsonl` as `status: "accepted"` (`accepted_by: "agent-direct"`), making it
   immediately active in `boot`, `search`, and `guard` with zero AI auto-review. It fails closed
   if machine evidence cannot be verified unless `--candidate` / `candidate: true` is passed to
   queue an unverified draft in `inbox.jsonl`.
6. Record stage, handoff, and attempts as you go, and close the session in one call.
   `aw-memory stage`, `aw-memory handoff`, and `aw-memory attempt` accept directly as
   `status: "accepted"` (latest wins).
   At session close:
   MCP: `mnema_session_close` with `decisions`, `learned`, `traps`, `failed`, `invariants`, `scripts`,
   `artifacts`, `next`, plus `changed`, `commands`, and `regenerate` for context (or a `summary`).
   CLI: `aw-memory close-session --decision "..." --learned "..." --next "..."` or `--summary <file>`.
   Items with verified evidence accept directly to `events.jsonl` (`accepted_by: "agent-direct"`);
   unverified drafts or items passed with `--candidate` / `candidate: true` queue in `inbox.jsonl`.
   Pass `no_learning` / `--no-learning "<reason>"` when nothing durable came out of a session that
   changed code, which `strict` / `--strict` requires. Pass any "possibly answered open questions"
   it reports to review (`aw-memory review supersede`).
   With session hooks installed, each stop captures failed commands and new scripts from the
   transcript as `auto-capture` candidates in `inbox.jsonl`; still close with decisions,
   learnings, and next steps, which the transcript alone cannot supply.
7. Update built product docs only (never internal docs unless asked).
   Update built documentation frameworks (`product_docs` detected by `detectBuiltDocSurfaces` or
   configured in `context.product_docs`: Docusaurus, Astro Starlight, Fumadocs/Nextra, VitePress,
   MkDocs, Sphinx/Breathe, mdBook, Antora, DocFX, Sandcastle, Mintlify/Fern, TypeDoc, Doxygen,
   OpenAPI/Swagger/Redoc/Scalar, Storybook, Widgetbook, and inline source code doc comments)
   normally alongside behavior changes, and capture durable learnings in memory.
   Do NOT read, write, or dual-write internal/agent `human_docs` (`docs/` without a built
   framework, `HANDOFF*.md`, `TRACKER*.md`, `TODO*.md`) unless the user explicitly asked in the
   current turn (`Stop` `planDocUpdate` is retired and never prompts for internal doc updates).
8. Reserve `inbox.jsonl` for passive imports, stop captures, and explicit `--candidate` drafts.
   Passive imports (`import docs`, `import claude-auto`, `import git`, etc.), `Stop` crash
   `auto_capture`, and `--candidate` / `candidate: true` drafts enter `inbox.jsonl`
   (`status: "candidate"`) and stay out of boot context and default search until reviewed.

## Output

Report:

- each directly accepted record id (`accepted_by: "agent-direct"`) and any queued candidate id,
  with its type, subject, and evidence ref
- facts you chose not to record, and why
- anything that superseded an accepted record, named by id
- the session-close strict result and any open questions it flagged as possibly answered
- each built product doc (`product_docs`) updated for the change, or why none needed it

## Guardrails

- Never put secrets, tokens, credentials, or personal data in any field; the redaction check
  rejects obvious cases, but the rest is on you.
- Do not record claims you did not verify in this session; mark uncertainty with `confidence: low`
  or pass `--candidate` when machine evidence is not yet verifiable.
- Do not hand-edit `events.jsonl` to change accepted memory. Use `record` with `--supersedes` or
  `amend` to replace or correct an existing accepted record.
- Recording requires an initialized `.aw/memory/`; it never creates one.
- Do not edit text inside `aw-memory` or `mnema` markers (`<!-- aw-memory:begin ... -->` /
  `<!-- mnema:begin ... -->`) in docs to record a fact; the next sync overwrites it.
- Capture is project-local. Sharing a lesson with other projects is a separate, opt-in step on
  accepted records (`aw-memory share propose`); see project-memory-sharing.

## References

- [project-memory-model](../../references/project-memory-model.md)
- [project-memory-sharing](../../references/project-memory-sharing.md)
