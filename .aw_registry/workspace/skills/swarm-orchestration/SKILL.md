---
name: workspace:swarm-orchestration
description: Use whenever asked to run a swarm or 2+ parallel workers, subagents or agents in any app: launch them with `aw-memory swarm run --plan <file>`, not native fan-out.
---

# Swarm Orchestration

## Goal

Coordinate a peer-to-peer multi-agent swarm on a shared message board so empirical assumptions, math, edge cases, and deployment dependencies are challenged and verified before code lands — turning multi-agent token spend into lower defect risk rather than parallel hub-and-spoke ticket execution.

## Routing Rule

Launch every swarm with `aw-memory swarm run --plan <file>`, in any app, CLI or MCP client. **Two or more workers running in parallel for one task are a swarm**, however they are started: several parallel subagent calls (`scout`, `subagent`, `task`, `spawn_agent`), several headless CLI processes (`claude -p`, `codex exec`, `copilot -p`, `opencode run`, `cursor-agent -p`, `agy -p`), or the app's own swarm, workflow or team tool (Claude Code `Workflow`). Do not start them natively: only `aw-memory swarm` shows the run on `aw-memory board`, caps workers by hardware, isolates writers in worktrees, gets every Wave-2 commit a critic from another model family, and records verdicts. Read-only jobs (summaries, searches) are swarms too. Only one bounded helper at a time (`scout`, `runner`, `implementer`) is not a swarm and stays allowed.

If `aw-memory swarm run` fails, read its `errorCode` and fix what the message names (`aw-memory swarm profiles` shows cooldowns and logins; `rtk_missing` means `rtk` is on PATH but the app's hooks are not wired). If no worker profile is usable (a task error `no_profile_available` or `no_profile_for_tier` in the report, or `claude` and `codex` signed out or cooling down), ask the user before falling back, in the app's question tool if it has one, and offer: sign in to `claude` or `codex`; add a worker profile for another model or relay in `~/.aw-memory/worker-profiles.json`, and name it by `profileId` in the plan (a relay can be a worker but never the critic; critics are native `claude`, `codex` or `agy` only) (`apiKeyEnv` names the key variable, never the key; use an `anthropic-relay` profile with harness `claude` or an `openai-local` one with harness `codex`: OpenCode-hosted models cannot be workers or critics yet, because their read-only mode is unverified); or run it with the app's single subagent tool. When nobody can answer (headless run), use that single subagent tool, never several shell-started CLIs, and say why in one line.

## Workflow

1. **Check fit (what the swarm adds):** Every parallel run goes through `aw-memory swarm run`. Add Wave 2 builders and a critic when a problem has coupled unknowns, high blast radius, or subtle failure surfaces (latency physics, financial or accounting math, protocol decoding, multi-constraint trade-offs) where peer cross-examination prevents costly mistakes; plain read-only fan-out needs only Wave 1. For one helper at a time (a single file slice or test runner), use [subagent-orchestration](../subagent-orchestration/SKILL.md) instead. Never run a swarm as a hub-and-spoke ticket queue where isolated builders only talk to the coordinator.
2. **Wave 1 — Measure ground truth before committing constants:** Never put guessed constants, latency penalties, fee heuristics, or unverified data schemas into worker briefs. Launch read-only empirical investigators (`workspace: "inherit"`) first to query primary logs, telemetry, or fixtures and post reproducible distributions (`n`, window, percentiles, edge cases, exact commands) to the shared board.
3. **Wave 2 — Spawn isolated builders plus a mandatory `red-team-critic`:**
   - Give each parallel writer its own isolated worktree (`workspace: "share"` or `"branch"`) and disjoint file ownership.
   - Spawn a dedicated read-only `red-team-critic` (`workspace: "inherit"`) in every design, analysis, or build wave. Its sole brief is adversarial falsification: inspect builders' worktrees and diffs directly, test every constant and formula against Wave-1 ground truth, audit unit/scale conversions, survivorship or truncation bias, unbounded inputs, and missing safety guards, and post concrete reproducers on the shared board.
   - State what each worker must verify, never a pre-baked parameter value it must obey without checking.
4. **Require peer-to-peer board debate before `[done]`:** Instruct every builder to post its proposed design and diff path to the shared board and address `@red-team-critic` and sibling builders directly (`@peer`). No builder or analyst may report `[done]` to `@coordinator` until `@red-team-critic` inspects the actual files, every critique is resolved with code or measured evidence, and `@red-team-critic` posts `[APPROVED]` naming the verified files and checks.
5. **Preserve cross-wave continuity:** Keep Wave-1 measurement specialists alive until Wave-2 parameters and models are checked against their findings, or carry their raw artifacts and derived invariants explicitly into `red-team-critic`'s falsification checklist.
6. **Land and verify before killing worktrees:** Killing a worker permanently deletes its `share` or `branch` worktree. Before killing any writer:
   - integrate its changes into the target workspace and inspect `git diff`;
   - run the full test suite, linter, and build;
   - for staged or incremental deployments, verify the full transitive import closure and run tests on an overlay of the live target environment rather than assuming local build artifacts match production.
7. **Clean teardown:** Once changes are landed and verified, terminate every swarm worker on all exit paths so no idle or background worker lingers.

## Multi-App Worker Fleet (`aw-memory swarm`)

When the swarm runs as headless coding-app CLIs (Claude Code, Codex, Antigravity, Cursor, Copilot, OpenCode, an Anthropic-compatible relay, or a local OpenAI-compatible server) instead of in-app subagents:

- `aw-memory swarm hardware` prints the worker cap: `min(4, perf cores ÷ 2, (available RAM − 2 GiB) ÷ 512 MiB)`, and whether the 5 GiB disk floor for Wave-2 worktrees holds. Wave 2 does not start when the RAM cap is 0.
- `aw-memory swarm profiles` lists the worker profiles and which are cooling down after a 429, quota or login failure. Add relays in `~/.aw-memory/worker-profiles.json` by naming the environment variable that holds the key (`apiKeyEnv`), never the key itself.
- Tiers by role: `deep` for plan lock, diagnosis, and the critic; `standard` for builders; `fast` for Wave-1 search and runs. A worker profile may declare a `tier`, and a plan task may give `tier` instead of `profileId` (`profileId` wins if both); selection takes a healthy profile of that tier. A tier-only task needs a profile in `~/.aw-memory/worker-profiles.json` declaring `tier`; built-in profiles declare none, so use `profileId` otherwise. The critic prefers the `deep` tier and is still cross-family; with no deep profile, any cross-family profile is used. Never name concrete models or vendors in plans.
- `aw-memory swarm run --plan <file>` runs Wave 1 read-only in the repository and Wave 2 in `aw-swarm/<thread>/<worker>` worktrees with sandboxed writers only (Claude Code, Codex), commits their work itself, retries a rate-limited worker once on its fallback profile, and asks a critic from a different model family to review each Wave-2 commit. Every worker runs in its own process group with the VM guard and rtk hooks required.
- `aw-memory swarm check-merge --thread <id> --worker <id>` refuses a branch unless the critic approved its exact commit, the critic's family differs from the worker's, and `git merge-tree` merges cleanly. A commit whose diff exceeds the critic's 60,000-character view is refused as `diff_truncated`: keep each worker's slice small or split it. `aw-memory swarm prune --thread <id>` stops idle workers and keeps unmerged work as `orphaned`.

## Output

- **Wave-1 ground-truth summary:** primary measurements (`n`, window, percentiles, commands) posted before design lock-in.
- **Roster and worktree map:** each worker's role, workspace mode (`inherit`, `share`, `branch`), and owned files.
- **Adversarial audit ledger:** every objection raised by `red-team-critic` or peers on the shared board, how it was falsified or fixed, and the `[APPROVED]` sign-off reference.
- **Integration and verification proof:** full test/lint/build counts, transitive overlay or deployment dry-run result, and confirmation that all swarm workers were terminated after landing.

## Guardrails

- Never embed unverified domain constants or heuristics as fixed requirements in a builder's brief; require workers to derive or check them against primary data.
- Never accept a builder's self-reported `[done]` without `@red-team-critic` inspecting the diff on disk and posting `[APPROVED]` on the shared board.
- Never let two writers share the same working tree, and never kill a `share` or `branch` worker before landing and testing its files in the main workspace.
- Never run a swarm without a bounded roster and explicit teardown on every exit path.
- Keep live secrets, private endpoints, and production execution triggers out of worker briefs and automated scripts.

## References

- [subagent-orchestration](../subagent-orchestration/SKILL.md)
