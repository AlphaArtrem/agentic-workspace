---
title: Troubleshooting
description: Diagnose project memory problems with doctor, exit codes, hook logs, and self-repair, and fix the common ones.
sidebar_position: 9
---

# Troubleshooting

Start with these three commands from the project root. None of them calls an AI or changes accepted memory:

```bash
aw-memory doctor          # repairs crash leftovers, then reports conflicts, stale records, quarantine
aw-memory hooks status    # which hooks are installed and whether the CLI path they call exists
aw-memory ai status       # which AI reviewer and embeddings provider this machine resolves to
```

Hook and background-run problems are logged, one line each, to `.aw/memory/cache/hook.log`.

## Exit Codes

| Command | 0 | 2 | 3 | 1 |
| --- | --- | --- | --- | --- |
| `guard` | `allow` or `warn` | `block` or `needs_human` | `needs_review` | could not run (invalid ledger or policy) |
| `hook <event>` | always, including internal errors (fail open) | the guard blocked the call | | |
| `maintain` | no problems | problems found (conflicts, stale or possibly stale records, drift, out-of-date projections with `--check`) | | error or invalid memory |
| `docs drift` | no drift | drift | | error |
| `project docs --check` | current | out of date | | error |
| `close-session` | closed | `--strict` check failed | | error |
| `handoff --check` | complete (all 5 fields present) | incomplete or missing | | error |
| `upkeep` | any findings, and an overlapping run that skipped | | | memory is invalid |
| everything else | success | | | error |

## Common Problems

### `ledger.missing ... run aw-memory init first`

```text
ledger.missing .aw/memory/events.jsonl: memory ledger does not exist; run aw-memory init first
```

The command ran outside a project with memory. Run it from the project root, pass `--root <project>`, or scaffold the project. For the MCP server, the harness started it in another directory: add `--root <project>` to the server arguments or set `AW_MEMORY_ROOT`. See [Project Root](./project-memory-mcp.md#project-root).

### Hooks do not fire

1. Run `aw-skills doctor hooks` (or `aw-memory doctor --harness all`) to check every configured hook/plugin file across Claude Code, Codex, Antigravity, Grok Build / Cursor, VS Code Copilot / Copilot CLI, and OpenCode for invalid JSON, unknown event names, missing scripts or interpreters, Python/Node version mismatches, and recent Claude `hook_non_blocking_error` counts. Pass `--fix-safe` to pin a newer interpreter or disable a broken AW-owned entry (user hooks such as `rtk` or custom scripts are never modified).
2. Run `aw-memory hooks status` to check installation. If a checkout moved, the installer refreshes its executable paths. Codex reports a missing engine or Node executable as a hook error.
3. Codex requires trust for each new or changed non-managed hook. Use `/hooks` in the Codex CLI to review the exact definition. Claude Code may also ask you to approve new project hooks.
4. `AW_MEMORY_HOOKS_DISABLED=1` in the harness environment turns every hook off.
5. `SessionStart` initializes `.aw/memory/` in eligible Git repositories and emits a one-time bootstrap directive in eligible folders without Git. Excluded and declined paths are skipped. Project hooks resolve the project from `--root`, then `CLAUDE_PROJECT_DIR`, then the working directory’s nearest memory project.
6. Run `aw-memory doctor --harness codex --json` in the affected project. The `checks.hooks.invocations` section combines native hook enablement and trust from the local Codex app server with this project's bounded cache observations. An observation records the outcome and output shape. Verify context delivery separately with a fresh conversation and a fixture marker.
   The all-app hook health check also recognizes Codex `SubagentStop` entries.
7. Look at `.aw/memory/cache/hook.log`. A memory handler can continue after malformed input, for example:

```text
pre-tool-use error codex-invocation/v1 failed invalid-input none-or-other
stop warn capture skipped: no absolute .jsonl transcript_path in hook input
```

To test a hook by hand, pipe it the JSON the harness would send:

```bash
echo '{"hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":{"command":"npm publish"},"cwd":"'"$PWD"'"}' \
  | aw-memory hook pre-tool-use; echo "exit $?"
```

### Auto-review escalates everything

`aw-memory ai status` probably shows `Provider: none`. Without an AI reviewer, high-risk candidates (decisions, traps, invariants, operator actions, supersessions) and anything with only conversation evidence always escalate. Options:

- Sign in a CLI: `claude auth login` (or `claude setup-token`) or `codex login`. A signed-out CLI is skipped.
- Point tier 1 at an endpoint, including a local LM Studio chat model. See [Which AI It Uses](./ai-providers.mdx).
- Check that `AW_MEMORY_DISCOVERY=off` is not set in your shell; it disables CLI discovery, LM Studio, the user config, and the Keychain.

A re-run skips escalations whose content and reviewer settings did not change, so fixing the reviewer does not re-review old escalations until something changes; the exception is an escalation caused by a failed reviewer call ("AI reviewer failed"), which is reviewed once more automatically on the next run with a working provider. `aw-memory review auto --retry-escalated` re-runs the ones that stopped at the evidence or reviewer stage. Each one is retried once per unchanged input, so repeated runs work through the queue instead of returning the same items; the summary says how many were re-run and how many are still waiting. Decide the rest from the digest.

### Runs defer everything, or `ai status` says "unavailable until"

`aw-memory ai status` shows `Availability: unavailable until <time> (<cause>): <reason> (aw-memory ai reset <provider> to ask again now)`. The provider hit its usage limit (`quota`), was signed out or rejected a key (`auth`), or its CLI kept exiting non-zero (`failing`), and memory is leaving it alone so each run does not spend another window's quota on calls that fail. Runs say so in one line (`AI reviewer unavailable: ... until ...`) and defer the work: candidates stay unreviewed, doc sections stay undone, and nothing is escalated for it.

- `quota`: wait for the time shown, or switch provider (pin one in the user config, see [Which AI It Uses](./ai-providers.mdx)).
- `auth`: sign in again (`claude auth login`, `codex login`) or fix the key. The note lasts until its time; run `aw-memory ai reset <provider>` to ask again now.
- `failing`: run the CLI by hand to see why it exits non-zero. The note lasts 15 minutes.

`auto_review.ai.cooldown_minutes` sets the wait when the error names no reset time. Once the time passes, the next run calls the provider again, and a success clears the note.

### `embeddings warm` fails with "request timed out" (or the provider's error)

`aw-memory embeddings warm` exits non-zero with `Embeddings not warmed: the provider failed (<provider>: request timed out after 10000ms ...)` and the hint `lower retrieval.adapters.embeddings.batch_size / batch_max_chars or raise timeout_ms`. A warm never switches to the built-in `local` provider: its vectors are not comparable with the model you chose, and a silent swap used to leave search quality lower with no sign why. The cache is left as it was, apart from any vectors the provider finished before it failed (the message says how many), so a re-run continues instead of starting over.

A local model such as LM Studio or Ollama is the usual cause: a request of 64 long texts can take longer than the timeout. Size the requests in `policy.yaml` (the defaults are 64 texts, 16000 characters, and 60000 ms for a local server, 10000 ms for a remote one):

```json
{
  "retrieval": {
    "adapters": {
      "embeddings": { "batch_size": 16, "batch_max_chars": 8000, "timeout_ms": 120000 }
    }
  }
}
```

`upkeep` records the same failure on its `embeddings` step (a provider that is down does not fail the whole upkeep run). If search shows `embeddings: <provider> failed (...); used local`, the provider failed during that search and it was answered with the local provider; fix the provider and the next search uses it again.

### The digest is full and the reason looks the same every time

Read the "By cause" line in `aw-memory review digest`. A digest that is mostly `ai_insufficient` usually means the reviewer was reading the wrong lines: docs were edited after they were imported, so the candidates cite offsets that have moved. Run `aw-memory review auto --retry-escalated`, which re-anchors each citation to where its quote is now and decides again. A digest that is mostly `ai_below_threshold` means the reviewer agreed but not confidently enough; lower `auto_review.verified_evidence_min_confidence` or `auto_review.high_risk_min_confidence` in `policy.yaml` after reading a few of the escalated items.

### `tool find` returns a test file, or a record that says "Review imported script command"

Both are fixed by re-importing: `aw-memory import scripts`. Tests and fixtures now rank below real entry points, and a re-import replaces a placeholder record with one that says what the script does. The replacement is a candidate, so run `aw-memory review auto` after it — it is decided without a reviewer call and is swept before anything that needs one, so one run is enough. Until it is reviewed, the placeholder is labelled `PENDING CORRECTION` and counted by `doctor` as stale.

Meanwhile the lookup no longer answers with the placeholder text: when a matched record still carries it, the purpose is read from the script's own header comment and shown in its place, labelled as read from the file. Nothing is written — the record still needs review.

### `tool find` never returns a script, and it is stuck as a candidate

The script was probably marked retired. A retired script is kept off the free review path and out of the current-tools group on purpose, and the importer used to mark one whenever the words "retired", "deprecated" or "legacy" appeared anywhere in the file — so a script that talks about retiring things was caught by its own vocabulary. A script is now retired only when its own header comment declares it (`@retired`, `Retired:`, `Deprecated:`, `Legacy:`, `Superseded by`, `Do not use`), and the record quotes the line it acted on. Re-import (`aw-memory import scripts`) to clear an old wrong mark, then `aw-memory review auto`.

To retire a tool by hand instead, record it with the `retired-tool` tag; the guard and `tool find` read both signals.

### Search returns two accepted records with different numbers

They are both labelled `DISPUTED` and the newer one is listed first. `aw-memory doctor` and `aw-memory report` name each pair with the quantity and the two values. Decide which is current and supersede the other (`aw-memory review supersede <id> --supersedes <old id>`, or re-record the current value and supersede). Until then nothing hides either side: an agent that reads only one of them would act on a number the project has moved off.

### `doctor` says "stale accepted records" for a record that looks fine

An unreviewed candidate retires it or says something else about the same subject. The line names the candidate. Review that candidate (`aw-memory review auto`, or `review accept`/`review reject` on it) and the label goes away. Until then the record is treated as disputed everywhere it appears and is kept out of session-start context.

### The digest fills up with commits

Each commit becomes an `artifact` candidate. Commits with machine-verified evidence are low risk by default (`auto_review.low_risk_commit_artifacts`), so most are accepted. If they still reach the digest, remove `post-commit` from `auto_review.trigger`, or remove the git hook with `aw-memory hooks uninstall --hooks git`.

### "N memories may be stale"

The cited evidence of accepted records changed after review. `aw-memory freshness status` lists them and says why. `aw-memory freshness recheck` reruns them through auto-review. Records a person accepted are never retired automatically; record the fact again with current evidence, then supersede the old record. The [Quickstart](./quickstart.mdx#7-what-happens-on-a-commit) walks through it.

### `project memory is busy`

```text
project memory is busy: could not take <path> within <n> ms; retry, or remove the file if no aw-memory process is running
```

Another aw-memory process (a hook, a background review, upkeep, the MCP server) held the memory lock for more than 30 seconds. Retry. If no aw-memory process is running, the lock is stale and the next command replaces it: a lock whose process is gone is replaced at once, one from another host after 30 seconds without a heartbeat. Hooks never wait: a capture that finds memory busy is spooled to `.aw/memory/cache/spool/` and added at the next command. `auto-review.lock` and `upkeep.lock` in the same folder only keep two background runs from overlapping (a second run says it is in progress and skips); a lock left by a dead run is taken over by the next run, so never delete them by hand.

### `hook.log` says "stopped by the N s hard stop for background runs"

A detached background run (upkeep, auto-review, or a freshness check) was still going after `AW_MEMORY_BACKGROUND_MAX_S` seconds (default 7200), so it was killed together with every process it had started. Each run has its own, much shorter time box, so this means one step never returned: usually a `git`, `sqlite3`, or AI CLI process that hung and ignored the request to stop. Nothing is lost; the next trigger starts a fresh run, and a lock left by the killed run is taken over. If it repeats, run the same command in the foreground (for example `aw-memory upkeep`) and watch which step stalls.

### Quarantine items reported by `doctor`

After a crash, `doctor`, `validate`, and `upkeep` repair what they can: an interrupted write is finished or rolled back, a truncated last line is cut off, and leftover temp files are removed. Anything cut out is copied to `.aw/memory/cache/quarantine/` as a `.data` file with a `.json` report of where it came from and why. Nothing there is deleted automatically: read the report, re-record anything still needed with `aw-memory record`, then delete the pair. See [Self-Repair And Quarantine](./project-memory-maintenance.md#self-repair-and-quarantine).

### `sqlite3 command is not available`

The SQLite search cache is optional. Without the `sqlite3` command, `aw-memory index rebuild` reports this, `maintain` lists it as information, and search uses in-memory ranking with the same results. Install `sqlite3` to enable the cache, then run `aw-memory index rebuild`. If the cache ever looks wrong, delete `.aw/memory/cache/memory.sqlite` and rebuild; it is always regenerated from the ledger.

### Projections or doc blocks are out of date

`maintain --check` exits 2 with `projections_stale`. Run `aw-memory project docs`, and `aw-memory project docs --sync-blocks <docs>` for docs with marker blocks. Upkeep does both nightly. A malformed marker stops `--sync-blocks` before anything is written; `aw-memory docs drift` names the file and line.

### The nightly job does not run

`aw-memory schedule status` shows the installed global entry (`com.aw-memory.upkeep` on macOS, `aw-memory-upkeep` or `# aw-memory-upkeep` on Linux, `AW Memory Upkeep` on Windows), the CLI it calls, the projects registered in `~/.aw-memory/projects.json`, and the last run from `.aw/memory/cache/upkeep-last.json`. Each scheduled run also appends its start, output, and exit status to `~/.aw-memory/schedule/upkeep.log`; `upkeep skipped: node not found` there means neither the recorded node nor a `node` on the job's PATH exists (reinstall with `aw-memory schedule install --global` from a shell where `node` works). The job exits quietly when the CLI is gone and skips projects whose store is empty. A laptop that was off catches up at the next session start when `upkeep.catch_up_hours` is set (`36` by default). The real scheduler run has not been verified on a machine yet (see [Current Limitations](./index.md#current-limitations)); if it never runs, `aw-memory upkeep` by hand does the same work.

### Context watchdog warnings, incomplete handoffs, or Antigravity `PreInvocation` turns

- **Context watchdog warnings (`150K` / `200K`):** `UserPromptSubmit` (`PreInvocation` turn 0 in Antigravity) reads the trailing tail of `transcript_path` and emits a `<= 250`-character notice once at `150K` tokens (`context.watchdog.warn`) and once at `200K` (`context.watchdog.handoff`), even when `context.docs_access` is `off`. Adjust thresholds or set `"watchdog": { "enabled": false }` under `context` in `.aw/memory/policy.yaml` if needed.
- **Incomplete handoffs:** `aw-memory handoff --check` verifies without writing that the latest handoff includes all five fields (`stage`, `open tasks`, `files touched`, `failing tests`, `next command`) and exits `2` when missing or incomplete. Write a full handoff with `aw-memory handoff --stdin` and re-run `aw-memory handoff --check` until it exits `0`.
- **Antigravity `PreInvocation` turn-0 gating:** Antigravity fires `PreInvocation` before every model step in a turn (`invocationNum: 0, 1, 2, ...`). `user-prompt-submit` runs only when `invocationNum === 0` and returns `{}` immediately when `invocationNum` is `> 0` or omitted so docs-access detection and the watchdog do not fire mid-loop. Also, `composePromptContext` enforces a 3,000-character budget (reserving a 2,500-character slot for future thread catch-up).

### The guard blocks something you need to do

In warn-only mode (the default) only `needs_human` and `needs_review` stop a call. A human-only command is meant to be run by a person: run it yourself outside the agent. For the git `pre-commit` guard, `git commit --no-verify` is the deliberate override. To change what the guard does, edit `.aw/memory/policy.yaml` (see [Pre-Action Guard](./hooks-and-guard.md#pre-action-guard)); a record that should no longer guard is superseded or retired through review, not deleted.

## Removing Memory From A Project

```bash
aw-memory hooks uninstall --hooks claude,codex,git,pre-commit
aw-memory schedule uninstall   # optional: removes the machine-wide global nightly job
rm -rf .aw/memory
```

Also remove any MCP registration you added (`.mcp.json`, `claude mcp remove aw-memory`, or the `[mcp_servers.aw-memory]` table in `~/.codex/config.toml`), a key stored with `aw-memory ai set-key` (`security delete-generic-password -s aw-memory -a <ENV_NAME>`), and `~/.aw-memory/config.json` if you created one.
