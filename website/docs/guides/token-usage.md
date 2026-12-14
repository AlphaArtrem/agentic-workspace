---
title: Measure token usage
description: Measure local token, cache, compaction, and context-growth metrics across coding agents with token-bench without reading prompt or message text.
sidebar_position: 10
---

# Measure token usage

**What you'll do:** inspect local token usage, context growth, hook and skill overhead, and compaction behaviour across your coding agents.

After running the installer, `token-bench` is available on `~/.agents/bin` (or run `node scripts/token-bench.mjs` from the repository root).

## Run a report

```bash
token-bench report
token-bench report --days 14 --app claude
token-bench report --json --no-write
```

Or directly from the clone:

```bash
node scripts/token-bench.mjs report [--days <N>] [--app <claude|codex|antigravity|cursor|copilot|opencode|all>] [--json] [--out <dir>] [--no-write]
```

### Options

| Option | Default | What it does |
| --- | --- | --- |
| `--days <N>` | `30` | Scan transcripts modified within the last `N` days (positive integer). |
| `--app <name>` | `all` | Measure one app (`claude`, `codex`, `antigravity`, `cursor`, `copilot`, `opencode`) or `all`. |
| `--json` | off | Print the full JSON report to stdout instead of the summary table. |
| `--out <dir>` | `~/.cache/aw-token-bench` | Directory where `latest.json` is written atomically. |
| `--no-write` | off | Print to stdout without writing `latest.json`. |
| `--help`, `-h` | — | Print usage and exit `0`. |

For custom transcript locations or tests, you can also pass `--claude-dir <dir>`, `--codex-dir <dir>`, `--antigravity-dir <dir>`, `--gemini-dir <dir>`, `--copilot-dir <dir>`, or `--opencode-db <path>`.

## What each app measures

| App | Source | What is recorded |
| --- | --- | --- |
| `claude` | `~/.claude/projects/**/*.jsonl` | Deduplicated assistant requests (`ctxTokens = input_tokens + cache_creation_input_tokens + cache_read_input_tokens`), main vs subagent sessions, entrypoints (`interactive` vs `headless` and request buckets `<=2`, `3-20`, `>20`), `hook_additional_context` char lengths by `hookEvent:hookName`, `skill_listing` sizes by prefix (`aw-`, `anthropic-skills:`, `other`), Bash `tool_result` char lengths (`>20k` count included), and `compact_boundary` compactions. |
| `codex` | `~/.codex/sessions/**/rollout-*.jsonl` | `session_meta` entrypoints and `token_count` events (`cached_input_tokens` is a subset of `input_tokens`, so `ctxTokens = input_tokens` and `uncached = input_tokens - cached_input_tokens`), plus compactions (`compacted` events or >40% context drops). |
| `antigravity` | `~/.gemini/{antigravity,antigravity-cli,antigravity-ide}/brain/*/.system_generated/logs/transcript.jsonl` | Probes all three roots (`antigravity`, `antigravity-cli`, `antigravity-ide`), reports found vs missing roots, deduplicates by `sessionId:step_index`, and adds `cache_read_tokens` to `input_tokens` (`ctxTokens = input_tokens + cache_read_tokens`). |
| `opencode` | `~/.local/share/opencode/opencode.db` | Included in `--app all` by default. Opens the SQLite database read-only and reads only numeric token and cost columns from `session_v2` (never titles or message tables). |
| `copilot` | `~/.copilot/session-state/*/events.jsonl` | Reads session lifecycle and usage events from `~/.copilot/session-state/*/events.jsonl` (never prompt or message text) and feeds compaction cap simulation. |
| `cursor` | — | Always reports `not_measurable` because Cursor CLI JSONL transcripts omit token usage telemetry. |

## Privacy and safety invariants

- **Zero prompt or message text:** output (`--json`, summary table, and errors) never includes user prompts, assistant text, thinking text, tool commands, tool stdout/stderr, file contents, or skill descriptions — only counts, token and character-length integers, timestamps, model names, entrypoints, `hookEvent`/`hookName`, skill name prefixes, and percentiles (`p50`, `p90`, `p95`, `max`, `mean`, `total`).
- **Never writes inside a git repository:** `--out <dir>` resolves the real path (falling back to the nearest existing ancestor) and exits `1` if the target is inside a git working tree, even when `--json` is passed. Use `--no-write` if you only want stdout.
- **Fail-open parsing:** malformed JSONL lines and missing or unreadable files are skipped and counted in `malformedLines` instead of aborting the report.

## Compaction cap simulation

The report simulates `restart_cap` thresholds at `150000`, `200000`, `300000`, and `400000` context tokens (with Claude main sessions as the primary baseline). Whenever a turn's `ctxTokens` crosses a cap, the simulation resets to a post-compaction baseline and replays subsequent per-turn growth deltas, reporting `triggeredCompactions`, `sessionsAffected`, `simulatedTotalCtx`, `deltaVsUncappedPct`, and the direct `300000` vs `400000` comparison (`cap300kVs400k`).

## Output filtering (`rtk`)

When `rtk` is installed on `PATH`, the AW installers register a fail-open `PreToolUse` rewrite hook (`aw-skills hooks install --user --rtk`) across verified transparent-rewrite surfaces:

- **Antigravity (`~/.gemini/config/hooks.json`):** wires `aw-rtk` (`matcher: "run_command"`) invoking `rtk hook antigravity`, which returns `{"decision":"allow","overwrite":{"CommandLine":"rtk ..."}}` on rewritable shell calls and falls back to `{"decision":"allow"}` if `rtk` is missing. Skips automatically if `plugins/rtk/hooks.json` or an unowned `rtk` entry already exists.
- **Codex (`$CODEX_HOME/hooks.json`):** wires `rtk hook codex` (`matcher: "Bash"`). Verified on `codex-cli 0.173.0-alpha.4.1`: Codex natively applies `hookSpecificOutput.updatedInput` with `permissionDecision: "allow"`, rewriting commands transparently without deny-and-retry.
- **Claude Code (`~/.claude/settings.json`):** preserves any existing user-added `rtk hook claude` entry untouched (never overwriting or recording it in `aw-added-settings.json`), and wires AW's entry only when none exists.
- **Cursor (`~/.cursor/hooks.json`):** wires `preToolUse` `Shell` RTK rewriting when `rtk` is on `PATH`.
- **Copilot (`~/.copilot/hooks/aw-hooks.json`):** wires `preToolUse` RTK rewriting across Copilot CLI and VS Code Copilot.
- **OpenCode (`~/.config/opencode/plugins/aw-memory/rtk.json`):** configures the v2 plugin to rewrite shell commands via `rtk rewrite`, leaving external OpenCode RTK plugins untouched.

No separate Claude `PostToolUse` `Bash` trimmer is installed: `token-bench` baseline measurements across 68,257 Claude `Bash` tool results showed a p95 length of 9,259 characters (well below the 20,000-character threshold, with only 635 results over 20,000 chars).

## A/B and slice verification

Use `scripts/token-ab.mjs` to run headless hooks-on vs hooks-off evaluations (`run`) and verify the S1–S8 deterministic optimization invariants (`compare`):

```bash
node scripts/token-ab.mjs run --driver codex --max-budget-tokens 3500000 --json
node scripts/token-ab.mjs compare --baseline ~/.cache/aw-token-bench/latest.json --ab-report ~/.cache/aw-token-bench/ab-report.json --json
```

- **Isolation and safety:** runs execute in scratch copies outside git working trees, kill the entire child process group on pass, fail, or timeout, never persist prompt or transcript text, and reject `--driver claude` or `--judge claude` with exit code `2` by policy.
- **Results:** see [Token Optimization A/B Report](../project-memory/design/token-optimization-ab-report.md).
