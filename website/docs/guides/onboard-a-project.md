---
title: "Project Onboarding"
sidebar_position: 7
---

# Project Onboarding

Use the onboarding template when adopting this workspace for a new project.

## Required Decisions

- Project type and primary stack.
- Runtime, package manager, and test commands.
- Design system and theming ownership.
- Deployment environments.
- Security and privacy constraints.
- Required quality gates.

## Adopting Project Memory

Projects that already use the project docs scaffold can adopt AW project memory one stage at a time: initialize it, import existing docs as review candidates (`inbox.jsonl`), optionally embed dual `aw-memory` / `mnema` marker blocks where humans want generated summaries, check drift in CI, and replace "read these docs first" lists with memory-first protocol (`aw-memory boot` / `context.docs_access: "block"` guarding internal `human_docs` while exempting built `product_docs` frameworks). See [Adopting Project Memory](../project-memory/project-memory-adoption.md).

## Session Close With Project Memory

Projects that use AW project memory (`.aw/memory/`) end each working session by capturing what it learned so the next session does not rediscover it. The tooling lives in this workspace; `<aw>` below is the path of your clone.

1. Run `node <aw>/scripts/aw-memory.mjs close-session` with what the session produced. Each flag can repeat:
   - `--decision`, `--learned`, `--trap`, `--failed`, `--invariant`, `--script`, `--artifact`, and `--next` each become one typed record (`decision`, `result`, `trap`, `failure`, `invariant`, `script`, `artifact`, `open_question`).
   - `--changed`, `--regenerate`, and `--command` are reported but not recorded. Items that name a command or a changed file cite it as evidence.
   - `--summary <file>` (or `-` for stdin) reads a session summary instead. Bullets under headings such as "Decisions", "What was learned", "What failed", "Scripts", "Artifacts", "Next steps", "What changed", and "Regenerate" become the same items, and `$ command` lines become command evidence.
   - `--commits <n>` also looks at the last `n` commits. Add `--dry-run` to preview without writing, or `--candidate` to queue unverified drafts into `inbox.jsonl` instead of verifying and accepting directly.
2. By default, `close-session` verifies machine evidence (`file`, `commit`, `test`) against the repository and accepts items directly into `.aw/memory/events.jsonl` (`accepted_by: "agent-direct"`), failing closed if evidence cannot be verified unless `--candidate` is passed to queue items in `.aw/memory/inbox.jsonl`. It never writes projections or internal human docs.
3. Read the "Possibly Answered Open Questions" section. It lists accepted open questions that a newer result or decision may answer. These are suggestions, and review decides whether to supersede or reject the question.
4. Review any remaining queued candidates (`aw-memory review list`, then `accept`, `edit`, `merge`, `supersede`, or `reject`), then run `aw-memory project docs`. This also regenerates `.aw/memory/projections/session-checklist.md`, a checklist built from accepted invariants and open questions. Docs with `aw-memory` or `mnema` marker blocks sync via `aw-memory project docs --sync-blocks <docs>` (explicitly when requested), and `aw-memory docs drift` reports prose that still treats a superseded or retired record as current.

When nothing durable was learned, say so: `close-session --no-learning "<reason>"`.

`--strict` enforces this step, for example in CI or a wrapper script. The command exits 2 when all of these are true:

- git shows a code change, meaning a changed path outside `.aw/` that is not a prose document (`.md`, `.mdx`, `.markdown`, `.txt`, `.rst`, `.adoc`). Git looks at the working tree, including untracked files, plus the last `--commits` commits.
- the session produced no valid candidates, counting ones that are already recorded
- no `--no-learning` reason was given

A root that is not a git work tree also fails strict mode unless the session captured something or gave a reason.

Session close is local and deterministic, with no network or model calls. Values that look like secrets are skipped or withheld and are never echoed. The MCP tool `mnema_session_close` takes the same fields (including `candidate: true`) and returns the same result.
