---
name: workspace:subagent-orchestration
description: Use when a change needs research before editing, edits more than five files, or changes ~200+ lines even in one file: plan, build, review and test with subagents. Not for questions or small edits.
---

# Subagent Orchestration

## Goal

Ship a large, deep, or research-heavy change by a thin standard-tier orchestrator that delegates bounded slices to subagents, with the deep tier (advisor) only for judgement. Review, fix, and test in rounds until no high-severity finding remains, without exhausting machine resources or agent context.

## Workflow

### 1. Check Fit and Token Threshold

Spawning a subagent costs ~13K input tokens on its first request. **Do the work yourself under ~40K tokens**—answer questions, write summaries, review diffs, or handle changes touching `<= 5` files, `< 200` lines, or narrow targeted reads directly without spawning.

Orchestrate only when at least one holds:
- **Research first:** deciding the approach requires reading many files, docs, or outside sources.
- **Wide:** the change edits more than five files.
- **Deep:** the change is ~200+ lines, even in one or two files.

Select the installed role when available (`scout` for read-only search, `runner` for test/build runs, `implementer` for file-owned edits, `advisor` for hard judgement); otherwise name the task for the role and include its rules in the brief.

### Tiers By Role

Tiers are `deep`, `standard`, `fast`; never name a concrete model or vendor in a brief or plan.
- **deep (advisor):** plan lock, recurring bugs, diagnosis, final review.
- **standard:** build, test, and orchestrate.
- **fast:** search and run (`scout`, `runner`).

The orchestrator is thin and standard-tier: it sends ~150-word briefs, relays replies of `<= 60` words, and never builds or reads big files itself.

### 2. Pick the Shape and Plan (Orchestrator)

- **Research first:** launch `scout` agents with one question each (two or more in parallel run as a swarm, see below); fold findings into the plan before building.
- **Wide:** `implementer` agents on disjoint file sets (two or more in parallel run as a swarm, see below).
- **Deep:** one `implementer` or the orchestrator builds in stages; planning, gates, review, and test loops provide the leverage.

Two or more workers running in parallel for one task, even read-only ones, are a swarm: run them with `aw-memory swarm run --plan <file>` (see [swarm-orchestration](../swarm-orchestration/SKILL.md)), never several parallel subagent calls, headless CLI processes or the app's native swarm or workflow tool. This skill covers one `scout`, `runner` or `implementer` at a time. The "Research first" and "Wide" shapes above run as a swarm when they have two or more parallel workers.

Read the affected code first, then write one plan file in a shared gitignored scratch path inside the workspace (never a conversation-private artifact directory subagents cannot read). Include findings, slices, disjoint file owners, interface contracts (function names, return shapes, errors), and a resume point.

### 3. Brief Each Subagent

Copy and fill `references/brief-template.md` for every slice so each brief includes:
- **Goal & disjoint files:** exact owned paths (plus its own test file); shared entrypoints, docs, and changelog get one owner or a later slice; small glue belongs to the orchestrator.
- **Read budget:** exact `path` and line ranges to read; grep before reading and skip unrelated files.
- **Slice size and 300K checkpoint:** size each slice to justify an agent yet finish well under `300K` tokens, with no compaction. At ~`300K` the subagent writes a checkpoint with `aw-memory attempt "<idea>" --thread <plan> --verdict running --result "<summary>"` (`path:line`, done vs. not done, next step) and stops; the orchestrator starts a continuation from it. Only the orchestrator and advisor compact.
- **Parallel tool calls:** batch independent `Read`, `Grep`, `Glob`, or read-only checks in one turn rather than serializing one call per turn.
- **Done-when commands & git safety:** write failing tests first (TDD), run listed checks, and never `commit`, `push`, `stash`, `checkout`, or `reset`.
- **Handoff via memory:** the slice writes its full result (`path:line` evidence, exact pass/fail counts, open risks) with `aw-memory attempt "<idea>" --thread <plan> --verdict running --result "<summary>"`; results and checkpoints pass between agents there, not through the orchestrator. The reply to the orchestrator is `<= 60` words: changed paths, pass/fail, blockers. Attribute cross-slice failures without editing other slices' files; no file or diff dumps.

### 4. Launch, Gate, and Loop

1. **Launch with limits:** run at most N implementers at once, N = min(4, performance cores ÷ 2, (available RAM − 2 GiB) ÷ 512 MiB), at least 1. Cores: `sysctl -n hw.perflevel0.physicalcpu` (else `nproc`); available RAM: free + inactive + purgeable pages from `vm_stat` on macOS (never `os.freemem()`), `MemAvailable` on Linux. Add a worktree only with ≥ 5 GiB free on `df -h /`; stop any headless CLI worker you started once its process group has gained no CPU time (sum `ps -A -o pgid=,time=` over its group) for 15 minutes. Launch asynchronously and wait instead of polling while doing independent orchestrator work.
2. **Gate each slice:** read its diff and rerun its tests before trusting its report. Send follow-up fixes to the same agent to preserve its context instead of spawning a fresh one.
3. **Verify and loop:** run the full suite and send one independent reviewer the code and risk areas without your conclusions. Reproduce every finding in a scratch copy before acting, turn confirmed findings into the next round of slices in the same plan file, and repeat until green with no high-severity findings.

### 5. Test End to End

The orchestrator designs criteria (thresholds, sample sizes, hidden ground truth) and makes the pass/fail call; `runner` or standard-tier agents execute on identical scratch copies with restricted tools, no MCP servers, and spend/time caps:

| Test work | Who runs it |
| --- | --- |
| Run the suite and report failures | `runner` (fast tier) |
| Walk a web or mobile app like a user | standard tier |
| Run external service/API proofs of concept | standard tier |
| Judge dependency fit or diagnose flaky failures | `advisor` (deep tier) |

Before delegating a judgement call to the deep tier, try it once on the orchestrator at low effort. See `references/brief-template.md` for the runner addendum.

### 6. Commit and Handoff

Commit once per passing round (when asked to commit) and capture durable lessons in AW memory. Before ending a long or unfinished orchestrator session—or when the S6 `200K` context watchdog fires—write a 5-field handoff via `aw-memory handoff` and verify it with `aw-memory handoff --check` (exits `0` when complete).

## Output

- **Plan file:** slices, disjoint file owners, interface contracts, and resume point.
- **Per round:** slices launched, gate results, review findings (`verified` or `plausible`), fixes, and test pass/fail counts with `path:line` evidence.
- **End-to-end comparison:** pass criteria, measurements, sample sizes, exact commands, tier per part, and unmeasured gaps.
- **Handoff & commits:** `aw-memory handoff --check` result when unfinished, commits made, and open items.

## Guardrails

- Two agents never edit the same file; parallel runs require disjoint paths.
- Never spawn a subagent when the work fits comfortably under ~40K tokens.
- A subagent report is a claim; inspect its diff and rerun checks before building on it.
- A `runner` never relaxes pass criteria, edits code, or sees hidden ground truth; stop it after two failed retries.
- Scratch copies only for experiments: strip secrets, restrict tools, cap spend, and guard destructive paths (`"${DIR:?}/x"`).
- After a restart, reconcile surviving agents and disk state against the plan's resume point before relaunching.
