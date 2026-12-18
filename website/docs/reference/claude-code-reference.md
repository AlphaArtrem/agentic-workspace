---
title: Claude Code reference
description: Verified Claude Code baseline contract (hooks, settings, global links, upkeep, health checks) and per-app parity matrix across Codex, Antigravity, Cursor, OpenCode, and VS Code Copilot.
keywords: [claude code, reference, hooks, settings, model split, autoCompactWindow, upkeep, parity, codex, antigravity, cursor, opencode, copilot]
---

# Claude Code reference

Exact baseline contract for the workspace's Claude Code integration, followed by the per-app parity matrix used to plan cross-app parity ahead of the cross-app-resume-plan. For setup walkthroughs and user-facing explanations, see [Claude Code](../guides/claude-code.md), [Hooks And The Guard](../project-memory/hooks-and-guard.md), and [Memory configuration](./memory-config.md).

## Claude Code reference contract

### Hooks in `~/.claude/settings.json`

| Component & entrypoint | Hook event | Matcher / trigger | Timeout | Key budgets, thresholds, and contract |
| --- | --- | --- | --- | --- |
| `aw-memory` (`scripts/aw-memory.mjs`, marker `AW_MEMORY_BIN`) | `SessionStart` | No matcher (`startup`, `resume`, `clear`, `compact`) | `10s` | Runs idempotent `ensureSsotMigration` (`cache/ssot-migration.json`: upgrades `policy.yaml`, freezes `doc-coverage.json` with `retired_from_loop: true`, refreshes `post-commit` hook/pin, upgrades legacy `AGENTS.md`/`CLAUDE.md`, and spawns detached `compact --apply --purge-doc-facts --background` when bloated; guarded by `safeCodexMemoryLayout` on untrusted user hooks). Total context capped at `MEMORY_CONTEXT_BUDGET=4000` chars (`BOOT_CARD_CHARS=2000` for default `lite` boot, `bootBudget=3000` for `context.boot: full`, `SESSION_ATTEMPT_BUDGET=1500`; includes `MEMORY_DATA_NOTICE` on `untrustedUser` user-level hooks; `0/N docs current` boot coverage nags retired). On `resume` with unchanged `card_hash`, emits a single pointer line (`<= 120` chars), plus a second `shadowNotice` line when in a shadowed worktree; eligible non-git folders emit a `<= 450`-char `bootstrap-repo` directive. |
| `aw-memory` (`scripts/aw-memory.mjs`, marker `AW_MEMORY_BIN`) | `UserPromptSubmit` | Every user prompt | `10s` | Total injected context capped at `PROMPT_CONTEXT_BUDGET=3000` chars: context-window watchdog (`warn=150000`, `handoff=200000`, `WATCHDOG_MAX_CHARS=250`, reads trailing `256 KiB` of transcript) plus docs-access intent tracking (sharing `500` chars under the `2500`-char `CATCHUP_PRIORITY_RESERVE`). |
| `aw-memory` (`scripts/aw-memory.mjs`, marker `AW_MEMORY_BIN`) | `PreToolUse` | `Bash\|Edit\|Write\|MultiEdit\|NotebookEdit\|Read\|Grep\|Glob` | `10s` | Symmetric read+write `docs_access` guard (default `block` on internal `human_docs` unless user asked in current turn; built `product_docs` frameworks exempted via `detectBuiltDocSurfaces`) and pre-action command/path guard (`block` / `needs_human` exit `2`). (`notice_shown` is used only on advisory `PreToolUse` targets such as Codex, Antigravity, Cursor, Copilot, and OpenCode.) |
| `aw-memory` (`scripts/aw-memory.mjs`, marker `AW_MEMORY_BIN`) | `Stop` | Agent turn stop | `30s` | Incremental transcript capture into `inbox.jsonl` candidates (`auto-capture`), background auto-review, and optional in-session review offer (`planDocUpdate` doc-update prompts retired). Always exits `0`. |
| `aw-memory` (`scripts/aw-memory.mjs`, marker `AW_MEMORY_BIN`) | `SessionEnd` | Session exit | `30s` | Final incremental transcript capture (`close-session`, non-strict) and background auto-review. Always exits `0`. |
| `aw-memory` (`scripts/aw-memory.mjs`, marker `AW_MEMORY_BIN`) | `PreCompact` | `manual\|auto` | `30s` | Captures transcript before compaction and prints summariser instructions (`<1200` chars). Always exits `0` (exit `2` would block compaction). |
| `aw-memory` (`scripts/aw-memory.mjs`, marker `AW_MEMORY_BIN`) | `SubagentStop` | Subagent finish | `10s` | When the subagent changed files or made commits without recording anything to memory (read from its own transcript, `agent_transcript_path`, last `4 MiB`), asks it once (`decision: block` with the record command) to record verified learnings before it finishes; otherwise prints nothing. Copilot CLI gets the same through its Claude-named `SubagentStop` hook. |
| `aw-memory` (`scripts/aw-memory.mjs`, marker `AW_MEMORY_BIN`) | `SubagentStart` | Subagent spawn | `10s` | Compact subagent card (`800` chars card + `600` chars attempts focused on task/branch); prints nothing when memory has no stage, traps, or ruled-out attempts. |
| `aw-skills` nudge (`scripts/skill-nudge-hook.mjs`, installed by `scripts/aw-skills.mjs hooks install`, marker `AW_SKILLS_NUDGE_HOOK`) | `PostToolBatch` | Tool batch completion | `5s` | Subagent orchestration nudge (`researchReads=12`, `wideFiles=6`, `deepLines=200`) and subagent transcript wrap-up threshold (`300000` tokens). |
| `aw-skills` health (`scripts/aw-health-hook.mjs`, installed by `scripts/aw-skills.mjs hooks install --health`, marker `AW_HEALTH_HOOK`) | `SessionStart` | Session startup | `5s` | Cached hook health check with `24h` TTL (`86400000` ms) stored in `~/.cache/aw-skills/health.json`; reports broken hooks via user-only `systemMessage`. |
| `aw-skills` RTK (`rtk hook claude`, installed by `scripts/aw-skills.mjs hooks install --rtk`, marker `AW_RTK_HOOK`) | `PreToolUse` | `Bash` | `10s` | Optional RTK command-output filter when `rtk` is on `PATH` (preserves existing user RTK hooks). |
| `aw-model-split` (`scripts/model-split-hook.mjs`, installed by `scripts/aw-model-split.mjs install`, marker `AW_MODEL_SPLIT_HOOK`) | `SessionStart` | Session startup | `10s` | Injects Sonnet-with-Opus-advisor routing guide on `startup`, `clear`, and `compact` (skipped on `resume`). |
| `aw-model-split` (`scripts/model-split-hook.mjs`, installed by `scripts/aw-model-split.mjs install`, marker `AW_MODEL_SPLIT_HOOK`) | `UserPromptSubmit` | Interactive Sonnet decision prompts | `85s` | Cooldown `3` prompts, max `8` advisor calls/session, history `8` msgs / `1500` chars, prompt max `60000` chars, advisor timeout `75000` ms + `5000` ms watchdog grace (process group and watchdog from `scripts/lib/process-supervisor.mjs`), `--max-budget-usd 2`, `--tools Read Grep Glob`, active on Sonnet interactive runs (`CLAUDE_CODE_ENTRYPOINT` unset/`cli`, `claude-desktop`, `claude-vscode`, `claude-jetbrains`, excluding `-p`/`--print`), logging advisor runs to `~/.cache/aw-model-split/runs.jsonl`. |

### Settings in `~/.claude/settings.json`

AW-managed setting changes are tracked in `~/.claude/aw-added-settings.json` (and `~/.claude/aw-model-split.json` for `model`) so user customizations and deletions stay intact across updates and uninstalls.

| Setting key | Baseline value / rule | Ownership & installer behavior |
| --- | --- | --- |
| `autoMemoryEnabled`, `autoDreamEnabled` | `false`, `false` | Prompted interactively on install when `~/.claude` exists, or set via `--claude-auto-memory off` after importing notes with `aw-memory import claude-auto`; tracked in `~/.claude/aw-added-settings.json`. |
| `modelSettings.<model>.autoCompactWindow` | `300000` (`claude-opus-5-5`, `claude-sonnet-5-5`, `claude-fable-5-2`), `200000` (`claude-haiku-5-5`) | Applied only when unset or matching an unrecorded `400000` legacy default; tracked per model in `~/.claude/aw-added-settings.json`. |
| `model` | `"sonnet"` | Set only if unset at install time; `modelSetByAw` / `declined` tracked in `~/.claude/aw-model-split.json`. Deleting it opts out permanently across future updates. |
| `skillOverrides` | Core skills `'on'`, standard skills `'name-only'`, deprecated `'off'`, plus 7 bundled skills (`claude-api`, `dataviz`, `loop`, `plugin-authoring`, `run`, `schedule`, `workflow-authoring`) `'name-only'` | Managed via `scripts/aw-skills.mjs apply --user --settings ~/.claude/settings.json`; user overrides are preserved and bundled defaults are tracked in `~/.claude/aw-added-settings.json`. |

### Global files, symlinks, and store isolation in `~/.claude/`

| Path | Target / invariant | Notes |
| --- | --- | --- |
| `~/.claude/CLAUDE.md` | Symlink to `.agents/global/CLAUDE.md` | Compiled workspace instructions and engineering rules; no project-specific content. |
| `~/.claude/rules` | Symlink to `.agents/rules` | Domain-scoped `aw-*.md` rule files loaded by path pattern. |
| `~/.claude/agents/*.md` | File-by-file symlinks to `.agents/claude-agents/{advisor,implementer,runner,scout}.md` | Preserves user-defined agents in `~/.claude/agents/`; contains only generic workspace roles. |
| `~/.claude/skills`, `~/.claude/references` | Symlinks to `.agents/skills` and `.agents/references` | Kept as siblings so relative `../../references/<name>.md` links resolve. |
| `~/.claude/projects/*/memory/*.md` | Zero unmigrated notes for valid git repos | Off-limits paths/slugs are skipped during `aw-memory import claude-auto`. Linked git worktrees always share the main checkout's `.aw/memory/` store and never create separate `.aw/memory/` stores. |

### Nightly upkeep, idle worker monitoring, and verification

| Area | Contract | Verification command |
| --- | --- | --- |
| Global upkeep scheduler | Single machine-wide schedule (`com.aw-memory.upkeep` launchd at `03:15` local time on macOS; systemd/cron on Linux; Task Scheduler on Windows) running `aw-memory upkeep --all --background` over `~/.aw-memory/projects.json` with a `36`-hour catch-up threshold. | `aw-memory doctor --harness claude --json` |
| Idle agent worker monitoring | `aw-skills doctor hooks` reports, read-only, idle `claude`, `codex`, `cursor-agent`, `copilot`, `opencode` and `agy` worker processes (notice `idle_worker_processes`, matched on the program name in `ps args`; the desktop apps' own `codex app-server` and `opencode-cli serve` services are skipped) exceeding `elapsedSeconds > 7200` (`>2h`) and `rssKb > 153600` (`>150 MB`). | `aw-skills doctor hooks --json` |
| Token usage & session telemetry | Summarizes local session token usage, cache-read metrics, and compaction simulation across Claude Code, Codex, Antigravity, Cursor (`not_measurable`), OpenCode (`~/.local/share/opencode/opencode.db`), and Copilot (`~/.copilot/session-state/*/events.jsonl`) (`scripts/token-bench.mjs`). | `node scripts/token-bench.mjs report --days 7 --json` |

## Per-app parity checklist

Status key: **Implemented** (wired by AW installer/CLIs), **Partial** (subset wired or manual setup required), **Planned** (target for cross-app parity ahead of the cross-app-resume-plan), **N/A** (no corresponding app feature).

| Contract item | Claude Code (baseline) | Codex (CLI / IDE) | Antigravity (App / CLI / IDE) | Grok Build / Cursor | OpenCode | VS Code Copilot / CLI |
| --- | --- | --- | --- | --- | --- | --- |
| **Global instructions & rules** | Implemented (`~/.claude/CLAUDE.md`, `~/.claude/rules`) | Implemented (`~/.codex/AGENTS.md`) | Implemented (`~/.gemini/config/AGENTS.md` linked from `.agents/global/GEMINI.md`, `rules/*.md`) | Partial (project `AGENTS.md` / manual rules) | Implemented (`~/.config/opencode/AGENTS.md`) | Implemented (`~/.copilot/copilot-instructions.md` + VS Code `"chat.useAgentsMdFile": true`) |
| **Skill tiers & links** | Implemented (symlinks + `skillOverrides`) | Partial (shared `~/.agents/skills`, no tiering) | Implemented (symlinks + `skills.json` tiering) | Partial (`~/.cursor/skills` & `references`, no tiering) | Partial (`~/.config/opencode/skills` & `references`, no tiering) | Partial (`~/.copilot/skills`, no tiering) |
| **Subagent roles** | Implemented (`~/.claude/agents/*.md`) | Implemented (`~/.codex/agents/*.toml`) | Implemented (`~/.gemini/config/agents/*.md`) | Implemented (`~/.cursor/agents/*.md`, Cursor app) | Implemented (`~/.config/opencode/agents/*.md`) | Implemented (`~/.copilot/agents/*.agent.md`) |
| **Memory hooks / MCP** | Implemented (user hooks + optional `.mcp.json`) | Implemented (user `~/.codex/hooks.json` + manual `~/.codex/config.toml` MCP) | Implemented (user `~/.gemini/config/hooks.json` + manual `mcp_config.json`) | Implemented (user `~/.cursor/hooks.json` + opt-in `.cursor/mcp.json` via `--mcp`) | Implemented (user `~/.config/opencode/plugins/aw-memory/` v2 plugin; zero auto-MCP, `opencode.jsonc` preserved) | Implemented (user `~/.copilot/hooks/aw-hooks.json`, opt-in `<project>/.github/hooks/aw-hooks.json`; zero MCP written by installer) |
| **Context watchdog & PreCompact** | Implemented (`UserPromptSubmit` watchdog `<= 3000` chars + `PreCompact`) | Implemented (`UserPromptSubmit` watchdog `<= 3000` chars + `PreCompact` capture) | Partial (`PreInvocation` turn-0 watchdog `<= 3000` chars; no `PreCompact`) | Implemented (`beforeSubmitPrompt` watchdog `<= 3000` chars + `preCompact` capture) | Implemented (`session.hook("context")` watchdog `<= 3000` chars + `session.hook("compaction")` capture) | Partial (`userPromptSubmitted` watchdog `<= 3000` chars; no `PreCompact`) |
| **Worktree store sharing** | Implemented | Implemented (CLI/hooks resolve main store) | Implemented (CLI/hooks resolve main store) | Implemented (CLI/MCP/hooks resolve main store) | Implemented (CLI/MCP/plugin resolve main store) | Implemented (CLI/MCP/hooks resolve main store) |
| **Auto-memory disable / import** | Implemented (`autoMemoryEnabled` / `autoDreamEnabled` + `import claude-auto`) | N/A | N/A | N/A | N/A | N/A |
| **Compact window / model split** | Implemented (`autoCompactWindow` + `aw-model-split`) | Planned | Planned | Planned | Planned | Planned |
| **Hook health & doctor** | Implemented (`SessionStart` health + `aw-skills doctor hooks` + `aw-memory doctor --harness claude --json`) | Implemented (`SessionStart` health + `PreToolUse` RTK + `aw-skills doctor hooks` + `aw-memory doctor --harness codex --json`) | Implemented (`SessionStart` health + `PostInvocation` nudge + RTK + `aw-skills doctor hooks` + `aw-memory doctor --harness antigravity --json`) | Implemented (`preToolUse` RTK + `aw-skills doctor hooks` + `aw-memory doctor --harness cursor --json`) | Implemented (`rtk rewrite` + `aw-skills doctor hooks` + `aw-memory doctor --harness opencode --json`) | Implemented (`preToolUse` RTK + `aw-skills doctor hooks` + `aw-memory doctor --harness copilot --json`) |

### Cross-app parity notes

- **Unified CLI, SSOT migration & MCP foundation:** All six target apps share the same `.aw/memory/` store, worktree resolution (`main` checkout store), automatic next-visit `ensureSsotMigration` (on `SessionStart` across all 6 apps, MCP `mnema_boot`/`mnema_status`, and `upkeep --all`), and 14-tool stdio MCP server (`scripts/aw-memory-mcp.mjs`).
- **Installer-wired user hooks & doctor parity:** Beyond Claude Code, `scripts/install-aw-unix.sh` and `scripts/install-aw-windows.ps1` install user-level `aw-memory` and `aw-skills` RTK integrations for **Codex** (`~/.codex/hooks.json`), **Antigravity** (`~/.gemini/config/hooks.json`), **Cursor** (`~/.cursor/hooks.json`), **Copilot** (`~/.copilot/hooks/aw-hooks.json`, plus VS Code `"chat.useAgentsMdFile": true`), and **OpenCode** (`~/.config/opencode/plugins/aw-memory/` v2 plugin, `AGENTS.md`, `skills`, `references`, and `agents/<name>.md`), and `aw-memory doctor --harness claude|codex|cursor|copilot|antigravity|opencode|all` audits hooks/plugin health, RTK wiring, scheduler health, Cellar Node paths, harness files, and recent `hook.log` errors across one or all six harnesses (honoring `AW_HOME !== HOME` isolation). `token-bench report --app all` also reads `opencode.db` alongside Claude, Codex, Antigravity, Copilot (with `capSimulation` across all four transcript apps), and Cursor (`not_measurable`).
- **Current gaps ahead of cross-app resume:** Cursor still lacks user-level global instructions/rules, skill tiering, and subagent role files; Copilot lacks skill tiering and `PreCompact`; OpenCode still lacks skill tiering and a model-split advisor.
