# Subagent Brief Template

Copy and fill one brief per slice (~150 words). Keep the brief self-contained so the subagent does not spend turns rediscovering paths or constraints.

```markdown
## Goal & Slice
- **Plan file:** `<shared-gitignored-plan-path>` (slice `<N>`)
- **Task:** <1-2 sentences on the exact outcome and interface contract>
- **Owned files (disjoint):** `<path/a>`, `<path/b>`, `<path/a.test>`
  - Do not edit outside these paths; other agents may be editing other files in parallel.

## Read Budget
- Grep before reading (`rg`/`grep`); read only the named slices in ranges (`offset`/`limit`):
  - `<path/a>`: lines `<start>-<end>` (<why>)
  - `<path/b>`: lines `<start>-<end>` (<why>)
- Skip unrelated files, generated mirrors, and broad repo walks.

## Context Ceiling
- Finish well under `300K` tokens; never compact.
- At ~`300K` tokens, write a **checkpoint** with `aw-memory attempt "<idea>" --thread <plan> --verdict running --result "<summary>"` and stop:
  - `path:line` inspected or changed
  - Done vs. not done
  - Exact next step

## Parallel Tool-Call Guidance
- Batch independent `Read`, `Grep`, `Glob`, or read-only checks in a single turn instead of serializing one call per turn.

## Done-When Commands
- Write failing tests first (TDD), then implement, then run:
  - `<targeted test command>`
  - `<lint / check command>`
- **Never** `git commit`, `git push`, `git stash`, `git checkout`, or `git reset`.

## Result Handoff
- Record the full result with `aw-memory attempt "<idea>" --thread <plan> --verdict running --result "<summary>"`; other agents read it there, not via the orchestrator:
  - `path:line` evidence, exact commands with pass/fail counts, open risks or cross-slice blockers (do not fix other slices)
- Reply to the orchestrator in `<= 60` words: changed `<path>` list, pass/fail, blockers. No whole-file or diff dumps.
```

## Runner Brief Addendum

- **Pass criteria:** quote exact thresholds, expected exit codes, and sample sizes from the plan.
- **Evidence only:** return exact commands, pass/fail counts, and failure `path:line` snippets (no code edits; stop after two failed retries).
- **Least access:** test credentials, spend cap, and time limit only.

## Orchestrator Handoff Rule

- Before ending a long or unfinished orchestrator session—or when the S6 `200K` context watchdog prompts—write a 5-field handoff (`stage`, `open tasks`, `files touched`, `failing tests`, `next command`) via `aw-memory handoff` and verify completeness with `aw-memory handoff --check` (exits `0` when complete, `2` when missing or incomplete).
