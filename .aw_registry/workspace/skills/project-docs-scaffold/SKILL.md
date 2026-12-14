---
name: workspace:project-docs-scaffold
description: Use when setting up the docs folder of a new repo or project: a durable agent-facing document set covering current state, plan, external facts, and known hazards.
---

# Project Docs Scaffold

## Goal

Give a new project a small document set that survives context resets, so every session starts
from recorded state instead of rediscovering it.

## Workflow

1. Verify the load-bearing external facts before designing.
   Check the current state of every protocol, API, platform, or dependency the design rests on.
   A fact that was true last year and quietly changed is the most expensive kind, and each one
   is cheap to check now and costly to discover later.
2. Create the document set, one job per file.
   A public `README`, an agent instruction file at the root, and a `docs/` directory holding an
   index, a state tracker, a plan, an external-fact reference, and a hazards file. Resist a
   seventh file; a new one usually means two existing files lost their boundary.
3. Write the state tracker first.
   Record what exists today, what was settled and why, the single next action, and an explicit
   invariant list. Each invariant names what breaks silently when it is violated.
4. Turn the design into a phased build order.
   Give every phase an acceptance criterion that is a demonstration, not a passing test suite.
5. Record every external fact with its source, the date it was checked, and a confidence grade
   separating verified, documented-but-unexercised, and assumed. An undated constant is not
   admissible evidence.
6. Seed the hazards file with domain failure modes, labeled as predictions rather than lessons.
   Rewrite an entry with the concrete incident once one actually occurs.
7. Wire the session protocol into the agent instruction file.
   State the project's defining constraints, validation commands, and answer-shape agreement (full
   technical answer first, then a separator and a short plain-language summary of what the work
   means, what did not work, and the decision now the reader's). When AW project memory is used,
   use the `## Project Memory Protocol` section instead of instructions to load context from
   `docs/` or dual-write findings to internal docs (`docs_access: block` blocks reads and writes
   of internal `human_docs` unless the user asks in the current turn).
8. Initialize version control before any document claims history is the archive.
9. Initialize AW project memory as the SSOT alongside or instead of internal docs.
   - `aw-memory scaffold create-new` skips `docs/` by default unless `--with-docs` is passed; see
     `workspace:project-memory-scaffold`.
   - `aw-memory init`, then `aw-memory import docs README.md docs` when adopting existing human docs
     so existing facts enter the review queue (`inbox.jsonl`) as candidates. Review them; importing
     never accepts anything.
   - Distinguish built documentation frameworks (`product_docs` detected by `detectBuiltDocSurfaces`:
     Docusaurus, Astro Starlight, Fumadocs/Nextra, VitePress, MkDocs, Sphinx/Breathe, mdBook,
     Antora, DocFX, Sandcastle, Mintlify/Fern, TypeDoc, Doxygen, OpenAPI/Swagger/Redoc/Scalar,
     Storybook, Widgetbook, inline comments) from internal `human_docs` (`docs/` without a
     framework, `HANDOFF*.md`, `TRACKER*.md`, `TODO*.md`).
   - Where an internal doc lists state, handoff, traps, scripts, open questions, or retired
     findings, put a generated block there (`<!-- aw-memory:begin traps -->` ...
     `<!-- aw-memory:end traps -->` or `<!-- mnema:begin traps -->` ... `<!-- mnema:end traps -->`)
     and fill it on explicit user request with `aw-memory project docs --sync-blocks <file>`. Prose
     outside markers is never touched.
   - Add `aw-memory docs drift` to validation commands when maintaining marker-backed human docs.

## Memory Or Prose

- Memory (`.aw/memory/`) is the sole operational source of truth for discrete, citable facts:
  decisions and their reasons, traps, failed approaches, invariants, scripts and retired scripts,
  open questions, stage, handoff, attempts, and operator-only actions.
- Built product docs (`product_docs`) hold user-facing, API, and reference documentation updated
  alongside code changes.
- Internal `human_docs` hold human-only narrative (purpose, architecture, phased plans, external-fact
  sources) and are read or updated only when the user explicitly asks in the current turn.
- A fact recorded in memory reaches internal prose only through a generated block (`--sync-blocks`)
  or a cited record id, never by dual-writing.

## Output

Report:

- the file map, with the single job of each file
- the invariants, and whether anything enforces them yet
- external facts recorded, split into verified and assumed
- open questions, and which upcoming work each one blocks
- the next action
- when memory was initialized: candidates imported, blocks added, and drift check result

## Guardrails

- One home per fact. Cross-reference rather than repeating, or the copies will disagree.
- Never hand-edit inside `aw-memory` or `mnema` markers; change memory through `record`/`amend`/review, then re-sync.
- No dates in filenames, and no per-session sections appended to a state document. Edit in place.
- Do not promote a predicted hazard to a lesson until an incident produces it.
- Do not record an external fact without its source and verification date.
- Do not describe planned architecture as though it already runs. Mark unbuilt work plainly.
- Do not let the summary replace the technical body, or the body replace the summary. Both are required.

## References

- [build-increments](../../references/build-increments.md)
- [project-memory-model](../../references/project-memory-model.md)
