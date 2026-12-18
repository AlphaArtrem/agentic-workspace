---
title: "Token Optimization A/B Report"
sidebar_position: 4
---

# Token Optimization A/B Report

This report records the empirical A/B evaluation and deterministic slice verification for token optimization slices S1–S8 (phase P6 / S9), executed via `scripts/token-ab.mjs` (see [Measure token usage](../../guides/token-usage.md)).

## Pilot Scope and Methodology

- **Headless A/B (`token-ab run`):** `codex exec` on `n=5` generic read-only tasks from `scripts/fixtures/token-ab/tasks.json`, 60 s per-task timeout cap, `3,500,000` cumulative token cap, seeded blind `stub` rubric judge (`candidate-a` / `candidate-b` anonymization), hooks **ON** (`--enable codex_hooks`) vs **OFF** (`--disable codex_hooks`, `MNEMA_HOOKS_DISABLED=1`, `AW_SKILLS_NUDGE=off`, `AW_HOOK_HEALTH=off`), and **zero** `claude -p` calls (blocked by policy with exit code `2`).
- **Isolation and privacy:** each `(task, arm)` ran in its own fresh scratch copy outside any git working tree, with full process-group teardown (`SIGTERM` -> `SIGKILL` on `-pid`) and zero raw prompt or transcript text persisted in reports or stdout.
- **Deterministic slice suite (`token-ab compare`):** verified S1–S8 payloads and invariants in isolated temp states (`passed: true`, `counterIntuitiveFindings: []`).

## Headless A/B Results (`codex exec`, n=5)

| Metric | Hooks ON | Hooks OFF | Delta (ON − OFF) |
| --- | ---: | ---: | ---: |
| Deterministic pass rate | `4/5` (`0.80`) | `4/5` (`0.80`) | `0.00` |
| Total tokens | `856,989` | `1,029,010` | `-172,021` (`-16.72%`) |
| Uncached input tokens | `135,086` | `139,088` | `-4,002` |
| Output tokens | `2,543` | `3,394` | `-851` |
| Command calls | `18` | `27` | `-9` (`-33.3%`) |
| Wall-clock duration | `170,196 ms` | `191,326 ms` | `-21,130 ms` |

- **Timeout & teardown check:** both arms hit the symmetric 60 s timeout on `hook-fail-open` (`4/5` passed per arm), exercising process-group teardown with zero leaked child or grandchild processes.

## Deterministic Slice Verification (S1–S8)

| Slice | Check | Measured Result | Threshold / Invariant | Status |
| --- | --- | --- | --- | --- |
| S1 | `SessionStart` resume delta | `932` -> `90` chars (`-90.34%`) isolated; `3,263` -> `90` chars populated | `<= 120` chars and `<` startup | Pass |
| S1 | `PreToolUse` guard notice dedup | `310` chars (1st edit, `MEMORY_DATA_NOTICE` present) -> `0` chars (same-file repeat) -> `167` chars (2nd distinct file, `MEMORY_DATA_NOTICE` omitted) | Notice once per session; `0` on same-file repeat; `<` 1st on 2nd file | Pass |
| S2 | Sonnet guide `SessionStart` resume | `1,593` -> `0` chars (`-100%`) | `0` chars on `resume` | Pass |
| S4 | Health hook warm cache | `0` stdout chars, `0` model tokens | `0` output & `0` `additionalContext` when healthy `<24h` | Pass |
| S5 | RTK `PreToolUse` wiring & probes | Antigravity rewrite `true`; Codex hook exit `true`; Bash trimmer skipped (`p95=9,259 <= 20,000`) | Fail-open `AW_RTK_HOOK` wiring across targets | Pass |
| S6 | `context-usage` 50 MB tail + handoff | `0.56 ms` on `53,397,631` bytes (`53,000` ctx tokens); `handoffCompleteness` verified | `< 50 ms` latency; 5-field handoff validation | Pass |
| S7 | Subagent orchestration `SKILL.md` | `6,200` chars generated (`6,197` canonical vs `8,001` baseline) | `<= 8,001` chars | Pass |
| S8 | Subagent wrap-up nudge (300K since 2026-12-18) | `0` chars at `299K` -> `116` chars at `301K` -> `0` chars on repeat | `0` at `<300K`; `1..200` chars once at `>=300K` | Pass |

## 30-Day Baseline Context and Cap Simulation

`token-bench` baseline telemetry across the prior 30 days establishes the context scale feeding the S10 restart-cap gate:

- **Claude Code:** `19,425,239,413` context tokens across `2,078` sessions and `91,693` requests.
- **Codex:** `4,911,201` context tokens.
- **Antigravity:** `435,532,679` context tokens.
- **Compaction cap simulation (`300K` vs `400K`):** `-1,960,480,395` simulated tokens (`-19.85%`), with `+92` triggered compactions — informing the S10 compaction-cap decision gate.
