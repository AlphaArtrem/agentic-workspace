---
title: Claude Code
description: Where the installer puts skills and instructions for Claude Code, how to invoke a workspace skill, and how to confirm it loaded.
sidebar_position: 2
---

# Claude Code

**What you'll do:** check that Claude Code sees the workspace skills and instructions, and invoke a skill.

**Before you start:** run the [installer](../getting-started/install.mdx).

## Where things land

| Installer link | Points to (in the clone) | What Claude Code does with it |
| --- | --- | --- |
| `~/.claude/skills` | `.agents/skills` | Personal skills folder: every `aw-*` skill is available in all your projects. |
| `~/.claude/references` | `.agents/references` | Not read by Claude Code itself. Skills link to `../../references/<name>.md`, which resolves here. |
| `~/.claude/CLAUDE.md` | `.agents/global/CLAUDE.md` | User instructions, loaded at the start of every session in every project. They contain the workspace instructions and the compiled engineering rules. |

:::caution Your own `~/.claude/CLAUDE.md` and personal skills

The installer moves whatever was at `~/.claude/CLAUDE.md` and `~/.claude/skills` to `<path>.aw-backup-<UTC timestamp>` before linking ([restore it](../getting-started/uninstall.mdx#restore-your-previous-files)). After installing, `~/.claude/skills` is the workspace mirror, so a skill you add there lands inside the clone's generated `.agents/skills/` and is deleted the next time `sync-skills.mjs` runs. Keep your own skills in a project's `.claude/skills/` folder instead, and project-specific instructions in that project's `CLAUDE.md`.

:::

## Invoke a skill

Type `/` followed by the skill's mirror name, then your request:

```text
/aw-workspace-codebase-discovery Where is the retry policy for outgoing webhooks decided?
```

For a task that turns out to need research, many files, or a large change, a small hook reminds Claude Code to load `aw-workspace-subagent-orchestration`; see [Routing nudge for big tasks](../concepts/skills-and-naming.md#routing-nudge-for-big-tasks). Inside subagent calls (`agent_id`), the same `PostToolBatch` hook checks the subagent transcript tail and injects a one-time wrap-up reminder at `300,000` tokens so the subagent stops exploring, writes a checkpoint, and reports back. Claude Code also picks a skill on its own when your request matches the skill's `description`, so "find where the retry policy for webhooks is decided" may load the same skill without the slash command. Typing `/aw-` lists every workspace skill in the command menu; `/aw-review-` narrows it to one [category](../concepts/skills-and-naming.md#categories).

## Confirm it loaded

1. Run `/skills`. The list includes the `aw-` skills.
2. Run `/memory`, or `/context` for what is loaded in the current session. `~/.claude/CLAUDE.md` is listed as the user instructions file.
3. Ask a question. Answers end with a `---` separator and a **Summary**, the "Answer Shape" rule from the workspace instructions.

4. Run `aw-skills doctor hooks` to verify all configured hooks, scripts, and interpreters are healthy. The installer also wires a cached `SessionStart` health check that reports broken hooks once per 24 hours via a user-only `systemMessage` (adding zero model tokens).

If skills are missing, check the link with `ls -l ~/.claude/skills`; if it points at a folder that no longer exists, run the installer again from the clone.

## Sonnet runs the session, Opus advises

In the workspace these are the standard and deep tiers: the advisor hook and the `advisor` subagent use the deep tier, and the session default is the standard tier, both named once in `scripts/lib/model-tiers.mjs`.

The installer sets the workspace up so that Sonnet runs your main session and Opus is used only where its judgement pays off. In a blind test against an all-Opus session (35 sessions each, the same 28 scripted turns, two judge passes), this setup scored within 0.2 points of Opus on a 5-point scale for both quick questions and hard turns. It fixed every planted bug and found every planted flaw Opus found, at 65% of Opus's cost.

What happens on its own:

- **Default model.** If your `~/.claude/settings.json` sets no `model`, the installer sets `"sonnet"`, so the `claude` command starts on Sonnet. A model you chose stays. The desktop app picks the model per session in its model menu; pick Sonnet there once.
- **Opus on decisions.** In a Sonnet session, when your message mentions a review, merge, patch, diff, design, trade-offs, a recommendation, "should we", "which option" or a brainstorm, a hook first asks Opus (it can only read and search files) and hands its short decision packet to Sonnet before Sonnet answers. Expect such a message to take about a minute longer and cost about $0.15 more. The hook gives up after 75 seconds (under an `85s` hook timeout) and Sonnet answers alone. To keep latency and cost bounded, the advisor runs at most once every 3 prompts, up to 8 calls per session, and skips `<task-notification` background-task messages.
- **Routing rules.** On session start, clear, and compact in a Sonnet session (skipped on resume, where the guide is already in the transcript), the hook adds a short guide: when to call the `advisor` subagent (Opus) itself, how to brief it, to check code before claiming, and to confirm a memory fact in the source file it names.
- **Opus sessions and automation are left alone.** When the session runs on Opus (or any non-Sonnet model), in `claude -p` and Agent SDK runs, and inside the advisor's own run (isolated with `--no-session-persistence`, `--disable-slash-commands`, no setting sources, so none of your own hooks run there; only the VM guard runs, on each of the advisor's Read, Grep and Glob calls, and your deny rules still apply), the hook does nothing. It acts only in the terminal CLI, the desktop app and the IDE extensions. If you cancel the message, the Opus run is stopped too.
- **Once you opt out, it stays out.** If you delete the `"model": "sonnet"` the installer set, later updates do not put it back.

To notice it: in a Sonnet session, ask for a review of a change; the answer follows a decision from the advisor. Each advisor run is logged with its time and cost in `~/.cache/aw-model-split/runs.jsonl`.

### Cheaper helpers when your Claude limit runs low (opt-in, per user)

Off unless you create `~/.claude/aw-usage-fallback.json`. When it exists and `enabled` is `true`, the installer puts a small wrapper in front of your status line command (your command still runs and prints as before; it is saved in that file as `statusLineOriginal` and put back on uninstall). The wrapper saves your plan limits, which Claude Code hands only to the status line, to `~/.cache/aw-usage/claude-limits.json`.

The Sonnet-session hook then adds a short note when either window is used past `thresholdPct` (default 70) and the reset is still far: the weekly window with at least `weeklyMinDaysLeft` (default 2) days left, or the 5-hour window with more than `fiveHourMinHoursLeft` (default 1) hours left. The note tells Sonnet to send Sonnet-tier helper work to `opencode run -m <models.high.model>#<variant>` and Haiku-tier helper work to `opencode run -m <models.low.model>#<variant>`, one bounded helper at a time. It is said once when it turns on and once when it turns off.

```json
{
  "enabled": true,
  "models": {
    "high": { "model": "nano-gpt/TEE/deepseek-v4.1-flash-1214:thinking", "variant": "high" },
    "low": { "model": "nano-gpt/qwen/qwen4-35b-a3b", "variant": "low" }
  }
}
```

The brief is not pasted into the OpenCode prompt: Sonnet writes it with `aw-memory thread note` and the prompt is `aw-memory resume <thread-id>`, because OpenCode reads the same project memory (see [Hand off by reference](../concepts/architecture.md#hand-off-by-reference)). Fallback never uses `aw-memory swarm`, since OpenCode models cannot be swarm workers. Missing or malformed limits mean no fallback; limits older than 10 minutes (an idle session) leave the last note standing instead of flipping it. Setting `enabled` to `false` and running the installer takes the wrapper out again and restores your status line. Run `opencode models` to check a model id.

To notice it: after a session with the status line active, `~/.cache/aw-usage/claude-limits.json` exists and a tight window makes the next session start with "Claude usage fallback is ON".

To turn it off for a session, start Claude Code with `AW_MODEL_SPLIT=off`. To use Opus by default instead, set `"model"` in `~/.claude/settings.json` (or pick Opus in the desktop app); the hooks then stay silent.

## Compaction windows

To keep Claude sessions from accumulating long, expensive contexts before auto-compaction runs, the installer configures `modelSettings.<model>.autoCompactWindow` in `~/.claude/settings.json`:

- **Defaults:** `300,000` tokens for `claude-opus-5-5`, `claude-sonnet-5-5`, and `claude-fable-5-2`; `200,000` tokens for `claude-haiku-5-5`.
- **One-time migration:** any unrecorded `400,000` default on `claude-opus-5-5`, `claude-sonnet-5-5`, or `claude-fable-5-2` from an earlier install is migrated once to `300,000`, while `claude-haiku-5-5` stays at `200,000`.
- **User customization preserved:** custom values (such as `350,000`) are left untouched and never recorded as AW-owned. Once AW records a value in `~/.claude/aw-added-settings.json` (under `modelSettings`), any later edit or deletion you make in `settings.json` stays untouched on future updates.
- **Clean uninstall:** the uninstaller removes `autoCompactWindow` only for models whose value still matches the AW-recorded entry in `~/.claude/aw-added-settings.json`, removes empty `modelSettings` objects, preserves user-customized values and other `aw-added-settings.json` keys, and deletes `aw-added-settings.json` when it becomes empty.

## How it interacts with project files

`~/.claude/CLAUDE.md` loads alongside a project's own `CLAUDE.md`; it does not replace it. When you open this workspace repository itself in Claude Code, its generated `CLAUDE.md` at the repository root loads as the project file as well.

## Project memory

The installer wires user-level memory hooks once in `~/.claude/settings.json` so `.aw/memory/` is always on across eligible Git repositories—auto-initializing `.aw/memory/` on first `SessionStart` and prompting once via `bootstrap-repo` in eligible non-git folders; see [Hooks And The Guard](../project-memory/hooks-and-guard.md#user-level-hooks). The installer never registers the optional MCP server; to expose memory tools over MCP (`.mcp.json` or `claude mcp add`), see [Project Memory MCP Server](../project-memory/project-memory-mcp.md#claude-code).

### Migrating Claude Code private auto-memory

AW keeps project memory in `.aw/memory/` (while leaving legacy `.mnema/` stores untouched) so Claude Code, Codex, Antigravity, Grok Build / Cursor, VS Code Copilot / Copilot CLI, and OpenCode share the same project facts, decisions, and traps. Claude Code's built-in private auto-memory stores separate notes that only Claude Code can see.

When `~/.claude` already exists and `autoMemoryEnabled` is not already `false`, interactive installer and update runs ask whether to turn off Claude's separate `autoMemoryEnabled` and `autoDreamEnabled` settings and import existing notes into `.aw/memory/` (`--claude-auto-memory off|keep` on Unix or `-ClaudeAutoMemory off|keep` on Windows for non-interactive runs). Answering Yes runs `aw-memory import claude-auto`, importing eligible notes as reviewable candidate records instead of leaving a split memory store.

Both the settings update and note migration are reversible:

- AW tracks its settings changes under `claudeAutoMemory` in `~/.claude/aw-added-settings.json`, so uninstall restores your previous values or removes only unchanged AW-written keys.
- Migrated note directories are renamed to `memory.migrated-to-aw-<YYYY-MM-DD>/` after a clean import rather than deleted.

## See also

- [Tooling integration](./tool-integration.md#claude-code)
- [Find and use skills](./find-and-use-skills.md)
