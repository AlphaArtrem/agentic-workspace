---
title: Changelog
description: Notable changes to the workspace, grouped by milestone, newest first, with the commits that made them.
keywords: [changelog, history, release notes, milestones]
---

# Changelog

Notable changes, newest first. Each milestone names the pull request or commits that made it (`git show <hash>` has the details). The repository has no version tags; dates are commit dates. The full history is in `git log`.

## 2026-12-19: AW Memory CLI branding and Codex hook diagnostics

Codex can retrieve the current project's memory at startup and on relevant prompts. Hook diagnostics show which definitions still need review and which have run. [AW PR #104](https://github.com/AlphaArtrem/agentic-workspace/pull/104)

### Fixed

- `aw-memory` displays AW Memory help, setup labels, and command examples. The standalone Mnema CLI retains its own help.
- Updated installers retire the legacy AW-owned `mnema` command shim. Existing project memory and independent tools are preserved.
- Codex reports missing memory runtimes. AW Memory captures session closure and gives a subagent a single reminder when its transcript shows unrecorded work. Stop and session closure share the same transcript checkpoint.
- The hook health check accepts Codex's new subagent stop hook.
- Codex looks up relevant AW Memory records on each user prompt and reuses context when the same records still match.
- macOS upkeep checks the loaded LaunchAgent's property-list path before replacing it, unloading it, or reporting it as active.

### How to use

The installer updates these hooks. Codex prompts for review in `/hooks` when a definition changes. The Codex doctor shows native trust and recent invocation evidence for the current project.

## 2026-12-18: Swarm transcript redaction closes two remaining gaps

### Fixed
- The short summaries the adapters cut themselves (a tool's one-line command, notes and error text) did not know the worker's environment secrets, so a credential value straddling the cut left a readable prefix (a Bash command with an env secret near character 170 showed most of it). The cut now consults the credential values of every open event log and masks them whole first. The same holds for an unknown tool's name used as the card title, and a finished worker's event log is now closed, which releases those credential values and the open file.
- The labelled-secret pattern (`key=…`, `token: …`) looked only 64 characters past the label word, so a value after a very long label (for example `prefixtoken` plus 80 characters before `=`) stayed visible. It now looks 128 characters; 5 MB of repeated label words still masks in under a second.

### How to use
Nothing to do. The next install picks it up; event logs already on disk are not rewritten.

## 2026-12-18: The VM guard treats PowerShell and run_in_terminal as shell tools and denies a shell call with no command

A review of the guard hook found that it kept its own list of shell tools, separate from the guard library, and that a shell-like tool it did not know was not checked as a shell at all.

### Fixed
- `scripts/aw-vm-guard-hook.mjs` and `scripts/lib/vm-guard.mjs` now share one list of shell-like tool names and command keys. `powershell` and `run_in_terminal` (Copilot) are on it, so their commands are inspected like `Bash`. Tool names match without regard to case, `_` or `-`, so Copilot's camelCase `runInTerminal` is the same tool as `run_in_terminal`.
- A shell-like tool call that carries no recognisable command (empty, missing, or under an unexpected key) is denied instead of allowed. Commands nested as Codex `local_shell` sends them, and argv arrays, still count as commands. New tests cover payloads from all six supported apps to confirm none is wrongly denied.

### How to use
Nothing to do. The next install picks it up.

## 2026-12-18: A failed swarm run now exits non-zero, and two hook counters match their guidance

A review of PRs 79-94 found three defects that no pull request covered.

### Fixed
- `aw-memory swarm run` exited `0` even when every task failed, so scripts and CI read a dead run as success. It now exits `1` unless every task ended `done`, which includes a partial failure and a wave 2 refused by the concurrency check. `--json` output is unchanged.
- The routing nudge split a command line on every operator character, so `2>&1` was read as a background `&` and could count one launch twice. Redirects are no longer separators; each fragment that is itself a headless launch still counts once (`cd x && claude -p y` is one, `claude -p a && claude -p b` is two). Operators inside quotes or heredocs still split, as before.
- The subagent wrap-up reminder fired at `80,000` tokens, while the subagent-orchestration skill and its brief template tell subagents to checkpoint at about `300K`. The hook now reminds at `300,000`, the number the skill states, so the two no longer disagree.

### How to use
Nothing to do. The next install picks it up. A caller that ran `aw-memory swarm run` and ignored the exit code now sees `1` on a failed run; check `--json` for which task failed.

## 2026-12-18: Swarm worker capabilities are configurable per profile, so opencode can review

`opencode` was refused for every read-only swarm job because the allowed harnesses were hard-coded. A worker profile can now declare what it may do, with the launch enforcing it where that is possible.

### Added
- Profile fields `readOnly`, `sandboxedReader` and `sandboxedWriter` (booleans), `attest` for a capability only you can vouch for, and `critic` to allow a profile as the critic. Defaults come from the harness and are unchanged: with no configuration `opencode` is still refused and `claude` and `codex` keep what they had.
- opencode read-only profiles run through a deny-by-default agent (read, glob, grep and list only, `.env` files unreadable), never `--auto`. Before use the swarm checks opencode's effective permissions for that agent in the task's folder; if it cannot prove them the profile is skipped with `read_only_not_enforced`.
- After the Wave 1 read-only jobs the swarm compares the checkout with how it was and fails the finished tasks with `read_only_violation` and the changed paths if anything changed.
- `aw-memory swarm profiles` shows each profile's family, tier and capabilities, marked `default`, `enforced` or `attested`, and warns for an attested opencode writer, which runs with `--auto` and can write outside its worktree.
- The read-only wave check also covers git-ignored files, symlink targets and the repository's hooks and config, and fails the tasks when the checkout cannot be read before the wave.

### Fixed
- opencode's `plan` agent, previously used for read-only runs, allows shell commands, so it was not read-only. It is no longer used.

### How to use
Nothing to do for existing setups. To use opencode as a reviewer, add a profile with `"harness": "opencode"` and `"readOnly": true`; the reference page has a worked example. `sandboxedWriter` on opencode needs `attest` because its edit permission cannot be limited to a worktree.

## 2026-12-17: Swarm transcripts no longer leak PEM keys or secrets cut by the size cap

A review found two ways a secret could reach the structured event log that the swarm board's live view reads. The plain-text transcript was not affected by the first.

### Fixed
- A tool output holding a PEM private key (`-----BEGIN ... PRIVATE KEY-----` through `-----END ... PRIVATE KEY-----`) was shown unmasked in the board's live view. The shared redaction now masks the whole block, and everything after a `BEGIN` line that has no `END` marker.
- Event fields were cut to their size caps before secrets were masked, so a key straddling the cut kept a readable prefix (for example `sk-` plus 17 characters). Fields, and the `diffs` patches, are now masked first and clipped after. The same holds for the one-line summaries and notes the Claude, Copilot and Agy adapters cut themselves, and masking is bounded so a multi-megabyte line cannot stall the orchestrator. The labelled-secret pattern (`key=…`, `token: …`) no longer backtracks on a very long word made of repeated label words, and a known credential value longer than 1 KiB that straddles a size cap is masked whole.

### How to use
Nothing to do. The next install picks it up; new worker runs write masked event logs. Event logs already on disk are not rewritten.

## 2026-12-17: The swarm critic can no longer approve a diff it only partly saw

The critic prompt embeds at most 60,000 characters of the worker's diff, but an `[APPROVED]` still covered the whole commit, so a large generated file could hide a later source change. A critic whose output was cut mid-answer could also be counted as approving from an earlier message.

### Fixed
- A verdict on a diff over the 60,000-character cap records `diffTruncated` and `diffChars`, and `aw-memory swarm check-merge` refuses it with `diff_truncated`, even when the critic wrote `[APPROVED]`. `check-merge` measures the commit's diff itself, so verdicts saved before this fix are refused too, and the board shows the flag.
- A critic whose output hit the capture limit now scores no verdict (`critic_output_truncated`) instead of approving from an earlier message.

### How to use
Nothing to run. If `check-merge` says `diff_truncated`, the worker's commit is too large for one review: keep each worker's task small, or split it across workers so every commit stays under the cap, and generated or lock files do not belong in a reviewed commit.

## 2026-12-17: The VM guard no longer strips skill-nudge hooks, and denies empty calls

A review of the guard scripts found two defects. On a machine without a VM, the guard installer treated any hook command carrying `--harness <app>` as its own, which AW's skill-nudge hooks also use, so it deleted the Codex, Cursor and Copilot nudge hooks. The guard hook also allowed a payload with no tool name and a shell call with no command.

### Fixed
- The installer recognises its own entries only by the `AW_VM_GUARD` marker or the `aw-vm-guard-hook.mjs` script name. Repeated no-VM installs leave the nudge hooks in place and still remove a guard.
- The guard hook denies (fail closed) a payload with no tool name and a shell call with no command string. Other tools, argv-style commands and every app's normal payload shapes still pass.

### How to use
Nothing to do. The next install picks it up. On a machine without the VM, the skill-nudge hooks now stay in `~/.codex/hooks.json`, `~/.cursor/hooks.json` and the Copilot hooks file after the installer runs.

## 2026-12-18: Agents hand work to each other by memory id, and an opt-in cheaper Claude fallback

Long briefs pasted between sessions, agents and apps cost input tokens twice, and every app on a project already reads the same `.aw/memory/`.

### Added
- A universal rule in `global.md`, for every app, CLI, provider and model: put the brief in memory (`aw-memory thread note <id>`, `handoff`) and send only the id; the receiver runs `aw-memory resume <id>` and answers with a note. The steps, and "never put secrets in a note", are in the `aw-workspace-subagent-orchestration` skill.
- An opt-in, per-user Claude fallback. With `~/.claude/aw-usage-fallback.json` present, the Sonnet-session hook tells Sonnet to send Sonnet-tier helper work to OpenCode on a high-reasoning model and Haiku-tier work to a low-reasoning one when a plan window is over 70% used and its reset is still far (weekly: 2 or more days; 5-hour: over 1 hour). The installer wraps the status line (restoring it on uninstall) to save the plan limits, since only the status line receives them.

### Fixed
- (Found in review before merge.) Turning the fallback off (`enabled: false`) and running the installer takes the status line wrapper out and restores your command; idle sessions no longer flip the fallback note off and on when the saved limits are older than 10 minutes.

### Improved
- `global.md` Answer Shape and Skills wording was tightened to fit the new "Hand off by id" line inside the 4,300-byte cap; the rules are unchanged.

### How to use
Nothing to do for the hand-off rule: the next install carries it. For the fallback, create the config file once (example in the Claude Code guide); the next install wires the status line and the next Sonnet session notes it when limits are tight. With no file, nothing changes.

## 2026-12-17: A swarm with no usable worker asks you what to do

When `aw-memory swarm run` found no usable worker (`claude` and `codex` signed out or cooling down), apps such as OpenCode fell back to a native subagent on their own and only said so afterwards.

### Improved
- The swarm skill now tells the agent to ask first, in the app's question tool, and offer: sign in to `claude` or `codex`, add a worker profile for another model or relay in `~/.aw-memory/worker-profiles.json` and name it by `profileId` in the plan (a relay can be a worker but never the critic), or run it with the single subagent tool. A headless run with nobody to ask still falls back to one subagent with a one-line reason.
- The skill states that OpenCode-hosted models cannot be swarm workers or critics yet (their read-only mode is unverified); an `anthropic-relay` (harness `claude`) or `openai-local` (harness `codex`) profile works.

### How to use
Nothing to do. The next install picks it up. Ask an app for a swarm while `claude` is signed out and it should ask which alternative you want.

## 2026-12-17: Copilot critics count, sibling critics no longer starve each other, and `auto` is not a family

A live swarm on real apps found three defects in the critic gate: a Copilot critic that wrote `[APPROVED]` scored no verdict, so every merge was refused; one failed critic could leave the next worker's critic with no profile; and a Copilot profile on model `auto` could route to the writer's own model family while being counted as another.

### Fixed
- The critic verdict is read from Copilot's JSON stream (its last `assistant.message`), so a Copilot critic's `[APPROVED]` or `[CHANGES]` counts. A prompt echo in the stream still cannot plant a verdict.
- Critics for several workers in one swarm choose their profile from the health state as it was before any of them started. One critic's failure still cools the profile for later runs, but no longer starves a sibling in the same wave; a critic that fails still falls back to its fallback profile.
- A Copilot, Cursor or OpenCode profile with no model, or the model `auto`, is always family `unknown`, even if the profile file declares a family, so it never counts as a cross-family critic. Give it an explicit model to give it a family.

### How to use
Nothing to run. If a Copilot critic is what you want, set an explicit model on its profile; an `auto` Copilot profile will not be picked as the reviewer. Your profile files are not changed.

## 2026-12-16: Agents and swarm workers pick a model tier, and orchestration stays thin

Agent files and swarm tasks named Claude models, which mean nothing in Codex, Cursor or Antigravity, and the orchestration guidance let the orchestrator carry long briefs and replies. Both now work from three capability tiers, `deep`, `standard` and `fast`, so each app picks its own model and the orchestrator stays small.

### Added
- `scripts/lib/model-tiers.mjs` maps each tier to a model per app (Claude, Codex, Antigravity, Cursor; Copilot and OpenCode inherit) in one place, with `model-tiers.test.mjs`.
- Swarm profiles and plan tasks accept `tier`. A task that names a tier gets the first available profile of that tier; `profileId` wins when both are given.

### Improved
- Agent sources use `tier:` instead of a model name; the sync turns it into each app's model. The model-split advisor runs on the deep tier.
- The swarm critic prefers a deep-tier profile and is still from a different model family than the worker.
- The orchestration skills describe a thin standard-tier orchestrator: briefs of about 150 words, replies of at most 60 words, results recorded with `aw-memory attempt --thread <plan>`, a 300k-token ceiling for subagents followed by a checkpoint and a continuation, and only the orchestrator and advisor compact. Guidance names tiers, not models.

### How to use
Nothing to do. The next install regenerates every app's agent files with the right model for its tier, and orchestrated work follows the thinner rules on its own. A swarm task that names only a `tier` needs a profile in `~/.aw-memory/worker-profiles.json` that declares `tier`; the built-in profiles declare none, so use `profileId` otherwise.

## 2026-12-16: The VM guard installs only on a machine that has the VM

Machines with no virtual machine were blocked from using AW: the guard's hook refuses every call when its script cannot be found, and the guard was registered everywhere, so any machine whose copy of the script was missing or moved stopped working.

### Fixed
- The installer registers the VM guard only when the machine has the VM (its project folder, UTM's container or the handoff folder exists). Elsewhere it adds nothing and removes any guard an earlier install left, keeping your other hooks.
- Swarm workers no longer fail with `vm_guard_missing` on a machine without a VM. The rtk check is unchanged.

### How to use
Nothing to run once you have updated and re-run the installer: a machine without a VM loses the guard on its own, and the VM's machine keeps it. `AW_VM_GUARD=on` or `off` overrides the detection. If an agent on an affected machine is already blocked, run the installer from a normal terminal.

## 2026-12-17: Headless Cursor sessions can join a thread

`resume <thread id>` did nothing in a headless Cursor run: `cursor-agent -p` never runs the prompt hook that binds the session to the thread, so the run read the thread but kept its own.

### Fixed
- A headless Cursor session is now named for its first prompt and, when that prompt is `resume <thread id>`, joins that thread: when the run ends, mnema reads the first user message from Cursor's own session transcript, binds the thread, writes the checkpoint to it and renames the chat. A session the prompt hook did see is left alone, and only Cursor reads its prompt this way.

### How to use
Nothing to do. Send `resume <thread id>` as the first prompt of a Cursor run as before; the join and the new name appear when the run ends, not at its start, and the catch-up is read by the agent through the `resume` skill rather than injected by a hook.

## 2026-12-16: Plan limits show a pace estimate, and prices can use the LiteLLM file

The limit bars showed only what is left. A bar that is 70% used after three hours is a different situation from one that is 70% used after four and a half, and the board did not say which. Cost for API-key workers also knew only ten models.

### Added
- Each plan-limit bar says "at this pace, runs out in 77 min (before it resets)" or "at this pace, lasts until it resets", from the percent used and how far into the window it is. It says nothing when the window has just started or its length is unknown.
- `aw-memory swarm prices` shows the cached price file; `--refresh` downloads the public LiteLLM price file, keeps chat models and stores it with mode `0600`. Models it lists now get a cost for API-key workers.

### Improved
- Price priority is the cached LiteLLM copy, then the built-in table, then your `model-prices.json`. With no copy, nothing changes.

### How to use
The pace line appears on its own for Claude and Codex limits (Antigravity's window labels were not checked, so its bars may show none). Prices are optional: run `aw-memory swarm prices --refresh` once if an API-key worker shows "cost unavailable". Nothing downloads on its own. ccusage is not used: it is not installed here, and installing it would be a download of its own, so it stays out until you ask for it.

## 2026-12-16: Live, readable transcripts for every app on the swarm board

The board's transcript was plain text, and for Claude it only appeared when the worker finished. Each app keeps its own session somewhere else (a stream, a JSONL file, a SQLite database), so the board could not show what a worker was doing, or its plan limit, as it happened.

### Added
- Live transcripts for Claude, Codex, Copilot, OpenCode, Cursor and Antigravity workers. Each app's own session is read while it runs (Claude's stream, Codex's and Copilot's session files, and OpenCode's and Cursor's databases opened read-only) and written, masked, as one common event format.
- A redesigned board: threads on the left, a wave stepper, summary tiles, a card per member, and a transcript that reads like the apps' own: messages in Markdown, tool calls that fold open to their output, coloured diffs, code blocks with a copy button, a toggle that hides tool calls, and a live cursor while a worker runs.
- Plan limits where the app reports them: Claude's rate-limit event and Codex's session file now show 5-hour and weekly windows next to Antigravity's.

### Improved
- Claude's transcript no longer waits for the worker to finish. Verdicts and usage are still read from its final result.
- Each number in the side panel says where it came from; a number an app does not report says so.
- The board's scripts now load from the board itself, and its security policy no longer allows inline scripts.

### Fixed
- Antigravity critic verdicts were read from the wrong field of its JSON output and never counted.
- If the live transcript cannot start or misses a run's final line, the critic verdict and token usage are still read from the streamed output instead of being lost.

### Removed
- The "does not expose plan limits" wording: it is now "reported no plan limit in this run" or "keeps no plan limit on this machine".

### How to use
Nothing to do. The next `aw-memory swarm run` writes the live transcript, and the board shows it. Copilot, OpenCode and Cursor keep no plan limit on this machine, so the board says that instead. Cost for API-key workers is unchanged; pricing for the other apps is not part of this change.

## 2026-12-16: Copilot CLI can load the swarm and orchestration skills

Copilot CLI never loaded `aw-workspace-swarm-orchestration`: it parses skill frontmatter as strict YAML and skips any skill whose plain `description:` holds `: `. Its log listed 23 AW skills skipped for that reason, including both orchestration skills, so a swarm request reached Copilot with no skill at all.

### Fixed
- The generated skill mirror (`.agents/skills`, which `~/.copilot/skills` points at) now double-quotes a description that a strict YAML reader would reject. Canonical skill files are unchanged, and a test fails if any mirrored description is left unsafe.

### How to use
Nothing to do. The next install regenerates the mirror, and Copilot loads the 23 skills it skipped before.


## 2026-12-16: mnema's tool docs are checked against its tools

mnema's own MCP tools pages had drifted from the tools its server defines: two tools were never documented, and two pages claimed to be generated by a script mnema does not have.

### Improved
- mnema now has a test that fails when a memory MCP tool has no docs section or no row in its MCP index, when the stated count is wrong, or when a Read/Write label disagrees with the tool. When it first ran, it caught `mnema_resume` undocumented, and that is now fixed.

### Fixed
- [Project memory MCP](./project-memory/project-memory-mcp.md) said the server has 18 memory tools; it has 19 since `mnema_resume`.

### How to use
Nothing to do. The next install picks it up.

## 2026-12-16: Swarm transcripts read as text, with the model the run used

A real swarm run showed two gaps on the new worker cards: Claude's transcript was its raw JSON envelope (timings, session ids), and the model read "default" although the run reported one.

### Fixed
- A Claude worker's transcript now holds what it said (its `result`, or `[error] ...`); token counts and cost stay in the usage fields.
- The card shows the model the run reported when the profile names none.

### How to use
Nothing to do. The next `aw-memory swarm run` records it.

## 2026-12-16: Swarm board shows each agent's name, transcript and usage

The swarm board listed workers as a bare table: an id, a status, a profile. You could not tell what a worker was for, read what it said, or see what it cost. Antigravity's `/swarm board` shows its members, briefs and quota; the AW board now shows the same kind of detail for every app's workers.

### Added
- Each worker is a card with name, description, role (worker or critic), wave, status, model, profile, app and family, plus the critic verdict (who reviewed which commit) on its card.
- Live and saved transcripts per worker, kept in the git-ignored thread cache with keys and tokens masked.
- Usage by billing mode. API-key and relay workers show tokens and a cost computed from a documented price table (`scripts/lib/model-prices.mjs`, extendable in `~/.aw-memory/model-prices.json`). Subscription workers show no cost, the plan limit where the app exposes it (Antigravity) and any cooldown.
- Plan tasks accept optional `name` and `description`.

### Improved
- Prices match the exact model id, never a similarly named older model, and a run with several Claude models is priced per model. Transcript files are opened without following symlinks.
- Anything unknown says so on the card (no token counts, model not in the price table, limit not exposed by the app) instead of showing a guess.

### How to use
Nothing to install. Add `"name"` and `"description"` to tasks in your plan file, run `aw-memory swarm run --plan <file>`, and open the board address it prints; click Transcript on a card. Claude prints its result only when it finishes, so its transcript fills at the end.

## 2026-12-16: The VM guard blocks access, not mentions

The VM guard scanned the whole text of a command for the VM's tool and folder names. So it blocked work that never touched the VM: a memory note naming the VM project, a read-only grep whose pattern was the control tool's name, edits to skill files that describe the guard, and a grep for a phrase in the guard's own source. On Codex it also scanned file content.

### Fixed
- A control tool now counts only in command position, including after `sudo`, `env`, `xargs`, `timeout` or find's `-exec`. A protected folder counts only as a path argument or redirect, after resolving `~`, `cd` and symlinks.
- Text that never runs is ignored: echo and printf arguments, grep, rg, sed and awk patterns, message and note flag values, `aw-memory` notes, free-text fields of other tools (memory statements, queries), and heredoc bodies.
- Edit, Write and Read check only the target path, never the content. Patch headers are read only from patch tools (`apply_patch`, `patch`, `git apply`).
- Codex no longer gets a stricter whole-input scan. All six apps and the model-split advisor use the same matcher.

### Improved
- Everything that can run is still checked: `$(...)` and backticks (also in quoted messages), heredocs, here-strings and echo output fed to a shell or interpreter, and string literals in `python -c`, `node -e` or a Python heredoc. A narrow backstop still scans the live words (never patterns, messages or data heredocs) for the VM's tool and folder names, so `$(which …)`, variables, `watch '…'`, `ssh host '…'`, heredoc, here-string or echo text that reaches anything but a passive reader (`cat`, `grep`, `tee`, `pbcopy`, `git`, `aw-memory` …; awk or sed with `-f` and git with hooks or `!` aliases do not count as passive), `rg --pre`, sed's `e` command, awk programs, Perl and Ruby `qx{}`/`%x()` strings, sed scripts, patterns or messages printed back into a shell, xargs or a `$(...)` command word, echo, heredoc or written text followed in the same command by anything that can run a program (including git, gh, awk and sed), and heredocs the parser cannot match are still denied.

### How to use
Nothing to do. The next install puts the guard back in every app, and real access to the VM, its app and its shared folders is still denied.

## 2026-12-16: Swarms launch from OpenCode and Copilot, not only Claude Code

A live test asked six apps for a three-worker swarm. OpenCode and Copilot tried `aw-memory swarm run` first and fell back to native workers (OpenCode three `scout` subagents, Copilot three `claude -p` processes). The cause was not their wording: every swarm worker on the `claude` profile was refused with `rtk_missing` (fixed in the entry below), so no app finished a swarm.

### Improved
- The swarm skill and the global instructions now say that two or more parallel workers are a swarm however they start (parallel subagent calls, headless `claude -p` / `codex exec` processes, a workflow tool), that read-only jobs count, and what to do when `swarm run` fails: read its `errorCode`, then fall back to one subagent with a one-line reason, never to several shell-started CLIs.
- The swarm nudge also fires when a task starts two or more headless coding-app runs from the shell (Claude Code, Codex, Cursor, Copilot).

### How to use
Nothing to do. The next install picks it up. Ask any app for "a swarm of N workers" and it should run `aw-memory swarm run --plan <file>`.

## 2026-12-16: Swarms accept your own rtk hook

`aw-memory swarm run` refused every worker with `rtk_missing` when rtk was on `PATH` and the app's hook was one you had added yourself (`rtk init -g`). The installer leaves such a hook alone, but the swarm only accepted the AW-written one, so reinstalling could never fix it. It surfaced when the swarm was started from an app whose `PATH` contains rtk (such as Antigravity) and launched a Claude Code worker.

### Fixed
- The swarm's rtk check now counts an rtk hook you added as wired, the same rule the installer uses. The error names the settings file and the command to run when no rtk hook exists.

### How to use
Nothing to do. The next install picks it up and swarms start from any app.

## 2026-12-16: Memory hooks never run a repository's git fsmonitor

Memory hooks run git in your repo on every turn: the branch lookup, `git status` at session close, and `ls-files`. A repository can set `core.fsmonitor` to any command, and git runs it whenever it refreshes the index. So opening an untrusted repo in an agent app could run that command through a memory hook.

### Fixed
- mnema now passes `-c core.fsmonitor= -c core.hooksPath=/dev/null` on every git call its hooks make in your repo (mnema PR 39). A test plants a marker-writing fsmonitor and checks it never runs.

### How to use
Nothing to do. The next install picks it up.

## 2026-12-16: Copilot's routing nudge counts per prompt

Copilot CLI sends no turn id on a tool call, so the routing nudge treated a whole Copilot session as one task. In a long session the counts built up across many prompts and the nudge fired at most once. Codex and Cursor already restart per turn or generation; Copilot now restarts per prompt too.

### Improved
- The Copilot hook is also installed on `userPromptSubmitted`. That event only bumps a per-session prompt counter (it prints nothing), and each count starts a fresh task. Six edits spread over two prompts no longer nudge, and six in each prompt nudge each time. `aw-skills hooks status --target copilot` reports installed only when both entries are present.

### How to use
Nothing to do. The next install adds the second Copilot hook entry and keeps your other hooks. Each prompt then gets its own count, so the nudge can appear once per prompt. `AW_SKILLS_NUDGE=off` still turns it off.

## 2026-12-16: Swarms in any app run through `aw-memory swarm`

A swarm launched with an app's own workflow tool is invisible to `aw-memory board`, has no worktree isolation and gets no critic from another model family. A session that ran swarms through Claude Code's `Workflow` tool showed nothing on the board for exactly that reason.

### Added
- A rule in the global instructions: swarms (parallel workers) in any app, CLI or MCP client run through `aw-memory swarm run`, never the app's native swarm tool.
- A routing line in Claude Code: the first time a task calls the native `Workflow` tool, the agent is told to use `aw-memory swarm run` instead, or say in one line why it cannot. It fires once per prompt and is separate from the research, wide and deep line.

### Improved
- The swarm and subagent orchestration skills now state the routing rule: a single `scout`, `runner` or `implementer` subagent is not a swarm and stays allowed.

### Removed
- To stay under the 4,300-byte cap on the global instructions, three phrases were shortened: the note to say which of memory or docs is stale, "unexplained shorthand" in the summary style line, and "each with only the facts needed" after the subagent roles.

### How to use
Nothing to do. The next install picks up the rule. Codex, Cursor, Copilot CLI and Antigravity get the instruction only, because their native swarm tool names have not been confirmed in live hook payloads. `AW_SKILLS_NUDGE=off` silences the Claude Code line.

## 2026-12-16: The routing nudge works in Codex, Cursor and Copilot

The one-line nudge that points a big task at `aw-workspace-subagent-orchestration` only ran in Claude Code and Antigravity. In Codex, Cursor and Copilot CLI an agent could read 30 files or rewrite 10 without ever being reminded. A live check confirmed that all three apps put text a post-tool hook prints into the model's context, so the same nudge now runs there.

### Added
- `skill-nudge-hook.mjs --harness codex|cursor|copilot` reads each app's own post-tool payload. It counts the reads, searches, edited files and changed lines, using the same thresholds as Claude Code, and replies in that app's own format.
- Patch edits (`apply_patch` in Codex and Copilot) count each file in the patch and its added lines. A leading `rtk ` on a shell command is ignored, so `rtk grep` still counts as a search.
- `aw-skills hooks install|uninstall|status --user --target codex|cursor|copilot`. Both installers add the hook and both uninstallers remove it, keeping every other hook.

### Improved
- A task is one Codex turn, one Cursor generation, or a whole Copilot session, because Copilot sends no turn id. Each fires at most once.

### How to use
Nothing to do. The next install adds the hook. When a task in Codex, Cursor or Copilot crosses 12 reads and searches before its first edit, 6 edited files, or about 200 changed lines, the agent sees one line telling it to load the orchestration skill. Each tool call costs about 55 ms more. `AW_SKILLS_NUDGE=off` turns it off. Codex asks you to review new user-level hooks in `/hooks` once.

## 2026-12-16: A Cursor critic can review swarm work

A swarm critic that ran on a Cursor profile never returned a verdict: headless `cursor-agent` in a new folder stops at its Workspace Trust prompt and exits 1. The critic always runs in a new, empty scratch folder, so the change it was meant to approve stayed unapproved.

### Fixed
- The critic's launch now adds `--trust` for `cursor-agent`. Its folder is the empty scratch folder the orchestrator makes and then removes, so there is nothing in it to trust. No other read-only launch passes `--trust`, and writers keep `--force` as before. Found in the live check that confirmed Cursor, Copilot, Antigravity and OpenCode all receive the branch catch-up on their first prompt.

### How to use
Nothing to do. A swarm whose critic resolves to a Cursor profile now gets its verdict.

## 2026-12-16: Every worktree shares one thread journal, and MCP-only apps can read it

Swarm workers and parallel sessions run in linked git worktrees. A new test proves that their thread notes reach the main checkout's journal, so the next session on the branch, in any app, is caught up from them.

### Added
- `mnema-shim.test.mjs` runs `aw-memory thread new`, `note`, `note --worker`, `show`, `list` and `sweep` through the shim from a main checkout and a linked worktree. It checks that both write to one store in the main checkout, that the worktree never grows a `.aw` store, that a worker shard is listed before a sweep and folded once after it, and that a bad thread id writes nothing.

- Work threads for MCP-only clients (mnema bump): `mnema_thread_list` and `mnema_thread_show` (read-only), and `mnema_thread_new` and `mnema_thread_note` (append-only), in the opt-in `aw-memory-mcp` server, so an app with no hooks, such as Claude Desktop, can read and add to the same threads. The thread store is checked for links before every call, errors never carry paths, and a headless reviewer cannot write.

### How to use
Nothing changes for you. CI runs the test with the other project memory tests. An app that uses the opt-in `aw-memory-mcp` server now lists four more tools, and needs nothing installed to get them.

## 2026-12-16: A live board for worker swarms

`aw-memory swarm run` now opens a live view of the swarm in your browser, so you can watch each worker and the critic's verdicts without reading state files.

### Added
- `aw-memory board`: a read-only page on `127.0.0.1` showing, for every repository that ran a swarm, each thread's workers (wave, status, profile, app, branch, commit, whether the process is alive) and the critic verdicts. It updates within a second of a change.
- `aw-memory swarm run` starts the board, or reuses the one already running, and prints its address. `--no-board` or `AW_SWARM_BOARD=off` skips it.

### Security
- Listens on `127.0.0.1` only and refuses any other `Host` header. A random token made when the board starts, carried in the printed address, becomes an `HttpOnly`, `SameSite=Strict` cookie; every data route needs it. `GET` only, a strict Content-Security-Policy, no external requests, and the page renders data as text. Prompts, environment, worktree paths, keys and worker output never reach the page.

### How to use
Run a swarm as before; the board address appears on its output. The board closes itself 30 minutes after the last worker and the last open page are gone. `aw-memory board --status` shows whether one is running.

## 2026-12-16: `resume <thread id>` now joins the thread in Copilot CLI

A live test in Copilot CLI showed that sending `resume <thread id>` as the first prompt did not join the thread: Copilot reports its start before the prompt, and the resume check took that as "not the first prompt". The session started its own thread and kept the name `resume thr_...`. This is Fixed in the mnema bump.

### Fixed

- A session whose first prompt is `resume <thread id>` joins that thread in Copilot CLI, writes its checkpoints there, and is renamed to the thread's name.
- A one-prompt session, such as a headless run, is renamed at the end of its turn, when its own session store exists.

### How to use

Nothing to do: the next install picks this up. In Cursor's headless mode no prompt hook runs, so a resume there still needs an interactive session.

## 2026-12-16: Sessions resume by thread, not by branch

Every session on a branch used to share one thread, and the session-title sync then gave all of them the same name (on `main`, "work on main"). A branch can carry unrelated work, so sessions now belong to a thread of their own, and you join a specific one on purpose.

### Added
- `aw-memory resume` lists the open threads, newest activity first, with each one's id, name, app, age and a one-line description; `aw-memory resume <id>` prints a short brief of that thread's recent work.
- Sending just `resume` as a prompt gives the same list, in apps whose prompt hook can add context. The `mnema_resume` MCP tool and a new `resume` skill cover clients without a shell or a prompt hook.
- Sending `resume <thread id>` as the first prompt of a session in any app joins it to that thread. It gets the thread's recent checkpoints (and any unfinished turn) as its catch-up and writes to the same thread from then on.
- A resumed session takes the thread's name. Claude Code and OpenCode take it from the prompt hook. Copilot CLI, Codex and Cursor get it written into their own session store, only when the session still has the app's auto-name, so a name you set is never changed.

### Improved
- Each session writes checkpoints to its own thread, named after its first prompt.
- The S10 cross-app check in `token-ab.mjs` now resumes a thread by id.

### Fixed
- Sessions on one branch no longer all get the same name. Other sessions keep their own names.

### Removed
- The "Recent work on this branch" catch-up for every session on a branch. It is now "Recent work on this thread", for a session that resumed one.

### How to use
Nothing to set up; the next install picks this up. To continue a session in another app, open that app in the same folder and send `resume <thread id>` first (`aw-memory resume` lists the ids). Antigravity keeps its own title, and a session killed before its first end-of-turn checkpoint leaves no thread to resume.

## 2026-12-16: One session title across apps, and a check that switching apps keeps the prompt cache

When you pick up a branch's work in another app, that session now carries the same name as the work it continues. A new check also proves that switching apps never costs a prompt-cache miss.

- **Added:** session title sync. A session whose first prompt gets the "Recent work on this branch" catch-up takes the branch thread's title. This works in Claude Code, through the prompt hook's session title, and in OpenCode, through the plugin. Codex, Cursor, Copilot and Antigravity hooks cannot rename a session, so those keep their own titles. `context.title_sync: false` in the memory policy turns it off.
- **Added:** the S10 cross-app resume check in `token-ab.mjs`. It covers four things:
  - Another app's work on the branch leaves every SessionStart card byte-identical, for both Claude Code and Codex, so the cached prompt prefix still hits.
  - The catch-up arrives only in the next session's first prompt.
  - It arrives once, within 2,500 characters.
  - The Claude Code session is named after the thread.
- **Fixed:** each Stop now saves the session's branch, not only its first prompt. A session that switched branches mid-session is now listed as unfinished on the branch it is on.
- **How to use:** nothing to run. After the next install, a session that continues work from another app shows the thread's title in Claude Code and OpenCode.

## 2026-12-16: Multi-app worker swarms with 429 failover and a cross-family critic (`aw-memory swarm`)

Swarm workers could only be in-app subagents. Running Claude Code, Codex, Antigravity, Cursor, Copilot or OpenCode as headless workers had no shared way to pick a CLI, move off one that hit its rate limit, keep parallel writers apart, or make sure a reviewer from a different model family approved the exact commit that merges.

- **Added:** `aw-memory swarm` with `hardware`, `profiles`, `run --plan <file>`, `status`, `check-merge` and `prune`. Wave 1 runs read-only in the repository; Wave 2 runs each writer in its own worktree and branch (`aw-swarm/<thread>/<worker>`); a critic from a different model family then reviews each commit, and `check-merge` refuses a branch whose tip is not the approved commit, whose base moved, or that would not merge cleanly. See [`aw-swarm.mjs`](./reference/scripts.md#aw-swarmmjs-aw-memory-swarm).
- **Added:** worker profiles for the six coding-app CLIs, Anthropic-compatible relays and local OpenAI-compatible servers (LM Studio, vllm-mlx, omlx). A profile names the environment variable that holds its key; keys are never stored, and only a relay's host and port are shown.
- **Added:** 429 failover. A worker that hits a rate limit, quota or login failure cools its profile down (1, 2, 4 … minutes, up to an hour, or until the reset time the provider names) and is retried once on its fallback profile. Cooldowns are kept per machine in `~/.aw-memory/worker-health.json`.
- **Added:** the worker cap follows the machine (at most 4, half the performance cores, one per 512 MiB of available memory above 2 GiB), Wave 2 needs 5 GiB of free disk, and a worker idle for 15 minutes is stopped with its whole process group.
- **Improved:** the `swarm-orchestration` skill describes running the swarm as a CLI fleet.
- **Safety:** every worker runs with your settings and hooks loaded; `aw-memory swarm` refuses to start a worker whose app is missing the VM guard (or rtk, when rtk is installed). Writers are limited to Claude Code and Codex, whose edits stay inside their worktree; the critic starts in an empty folder and sees the change only as a diff; approvals are kept outside the repository; each worker gets an allowlisted environment with only its own provider's keys (no cloud keys or SSH agent); and Git commands the orchestrator runs in a worktree ignore anything the worker could plant there, never enter nested repositories, and refuse a change that adds a submodule.
- **How to use:** nothing to set up. An agent running a swarm can call `aw-memory swarm hardware` and `aw-memory swarm run --plan plan.json`; add a relay or local server to `~/.aw-memory/worker-profiles.json` only if you use one.

## 2026-12-16: Save reminders and end-of-turn capture reach Codex, Cursor, Copilot, Antigravity and OpenCode; work threads and cross-app catch-up

The workspace installs the memory hooks for Codex, Cursor, Copilot, Antigravity and OpenCode at user level, and user-level hooks were never allowed to ask an agent to keep going. So the save reminder from the previous update reached only Claude Code. Live checks of the five apps found three more gaps: headless `cursor-agent -p` never fires its stop hook, Copilot CLI edits made with `apply_patch` were not seen, and OpenCode's end-of-turn capture never ran at all.

- **Fixed:** the one-time save reminder now fires from user-level hooks. It is fixed text with no project data, and it names the installed `aw-memory`, never a project's own launcher. Review and docs follow-ups that carry project text still need trusted project hooks.
- **Fixed:** Copilot CLI shows the reminder at the end of the main agent's turn (checked live on 1.0.125: Copilot continues the turn when asked). Subagent turns never get it. Edits made with `apply_patch` now count as work.
- **Fixed:** Cursor also captures at `sessionEnd`, which headless `cursor-agent -p` runs (the way swarm workers run) when it never runs `stop`. A second capture of an unchanged transcript changes nothing.
- **Fixed:** OpenCode 2.5 captures at the end of every turn. It ends a turn with a different event than older versions, and headless `opencode run` stopped the capture process within milliseconds. The plugin now listens for both events and starts the capture in its own process, which ends itself after 30 seconds at most. Checked live on macOS; Windows is not verified.
- **Fixed:** commits, merges and rebases written as `git --no-pager commit`, `git -P ...` or `git --git-dir=... commit` count as work.
- **Added:** work threads (`aw-memory thread new|note|show|list|close|fork|sweep`): a running journal of one piece of work that any app or swarm worker can add to, kept in the memory cache. Workers add notes without waiting on each other, and upkeep removes threads idle for 30 days. See [Work Threads](./project-memory/project-memory-maintenance.md#work-threads).
- **Added:** cross-app catch-up. At the end of each turn with new work, every app adds a checkpoint to the branch's work thread; the next session on that branch, in any app, starts with a short summary of what the last sessions asked, changed and left failing. It rides the first prompt, not the session start, so prompt caching is unaffected. A session that crashed, was closed mid-turn, or is still running in another app is named too, with its last prompt.
- **Fixed:** an MCP tool call made right after the client named its project could run against the server's own folder and fail with "memory ledger does not exist".
- **How to use:** nothing to run. After the next update, the installer refreshes the hooks in all five apps; an agent in Codex, Cursor, Copilot or Antigravity that changed files without saving what it learned is asked once to save it. OpenCode and headless `cursor-agent -p` capture the turn but show no reminder, since neither waits for the hook's answer.

## 2026-12-15: The VM guard now also runs inside the model-split advisor

The Opus advisor that the model-split hook starts ran with every hook switched off, to keep your memory and other hooks out of it. That also switched off the VM guard, so the advisor's file reads were the one place agents ran unguarded.

- **Fixed:** the advisor now loads none of your settings files and gets a single hook, the VM guard, on each of its Read, Grep and Glob calls. When the guard script is missing, fails or hangs, the call is blocked instead of let through. Your `permissions.deny` and `ask` rules and your `apiKeyHelper` are carried over. Your settings `env` reaches the advisor through its environment, so no value from it appears on a command line. Checked live: a normal read went through, a read covered by a deny rule was blocked, and with the guard script missing the read was blocked.
- **How to use:** nothing to run. The next advisor run after updating uses the guard; you will notice nothing unless a read is refused.

## 2026-12-15: Idle worker notice covers every agent CLI, and subagent limits follow the machine (AW4c)

The idle worker notice only looked for `claude`, so a forgotten `codex` or `cursor-agent` holding memory for hours went unreported. The subagent orchestration skill capped parallel implementers at a fixed three, whatever the machine could hold.

- **Improved:** `aw-skills doctor hooks` reports idle `claude`, `codex`, `cursor-agent`, `copilot`, `opencode` and `agy` processes (running over 2 hours and using over 150 MB). The notice is now `idle_worker_processes`, each process carries its `app`, and the JSON report field is `idleWorkerProcesses` (was `idleClaudeProcesses`). It reads the program name from the full command line, so CLIs that run under another name or behind a wrapper (`opencode-cli`, `antigravity`, `cursor-agent` on node, the terminal `codex` inside ChatGPT.app) are found. The desktop apps' own services (`codex app-server`, `opencode-cli serve`) are not counted. The check still only reports; it never stops a process.
- **Improved:** `aw-workspace-subagent-orchestration` sets the number of parallel implementers from the machine: at most 4, at most half the performance cores, and one per 512 MiB of available memory above 2 GiB (at least one). It also asks for 5 GiB of free disk before adding a worktree, and says to stop a headless worker that has been idle for 15 minutes.
- **How to use:** nothing to run. The health check names idle workers from any of the six apps, and orchestrating agents pick their own limit.

## 2026-12-15: Save reminders now work in Claude Code, Codex, Cursor and Antigravity

The reminder to save unrecorded work to project memory, at the end of a turn and when a subagent finishes, only ever fired in Copilot CLI. It depended on a hook that runs after every tool call, which only Copilot installs. It now reads the session transcript the stop hooks already receive, so it adds no cost to any tool call.

### Fixed

- At the end of a turn, edits and commits found in the transcript with no save to memory after them start the verified capture and the one-time save reminder, in Claude Code, Codex, Cursor and Antigravity. A later save in the transcript clears it.
- A subagent in Claude Code that changed files without saving anything is reminded once as it finishes, read from its own transcript.
- Look-alike commands no longer count as work (`git merge-base`, quoted `"git commit"`), and listing attempts no longer counts as a save.

### How to use

Nothing to run. After the next update, an agent that edits files and ends a turn without saving what it learned is asked once to save it; a session that saved sees nothing.

## 2026-12-15: Health notice in Cursor and Copilot, and a subagent record nudge (AW4b)

Two gaps closed between the apps: Cursor and Copilot never heard when AW's own hooks broke, and a subagent could finish after changing files without recording anything.

### Added

- The AW health notice (broken hooks, once a day at most) now runs in Cursor and Copilot at session start. Neither app has a user-only message at that point, so the short notice goes to the agent, which tells you.
- When a subagent changed files but recorded nothing to project memory, it is asked once, as it finishes, to record what it verified (mnema `subagent-stop`, via `SubagentStop` in Claude Code and Copilot CLI). It is asked at most once and never loops. Copilot also gets the memory card for new subagents (`SubagentStart`) and the pre-compaction capture (`PreCompact`).

### Not changed

- Skill tiering stays in Claude Code and Antigravity: Codex, Cursor and OpenCode have no per-skill listing setting, and Copilot's lives in the skill files every app shares.
- The routing nudge is not yet in Codex, Cursor or Copilot. Their memory hooks add no context after a tool call today, so whether these apps show such context to the model is checked live first.
- The health notice is not in OpenCode, which has no hook file for it.
- Antigravity subagents still count toward the main session's routing nudge: their hook input has no `agent_id`, and local transcripts show no reliable subagent marker, so detection waits for a live check.

### How to use

Nothing to run. After the next update, a broken AW hook shows up once in a new Cursor or Copilot session, and a Claude Code or Copilot subagent that edits files without recording is reminded once before it returns.

## 2026-12-15: Domain rules arrive with the file, and a smaller AGENTS.md (AW4a)

Codex, Cursor, Copilot and OpenCode read `AGENTS.md`, which used to carry every domain's rules (backend, frontend, data and the rest) in every session, about 6.9 KB. Those apps have no path-scoped rule files, so the rules were sent whether or not the session touched such a file.

### Improved

- `~/.codex/AGENTS.md` (and the copies Cursor, Copilot and OpenCode read) now holds only `global.md` and the Always, Never and Security rules, capped at 4,300 bytes like `CLAUDE.md` and `GEMINI.md`.

### Added

- In a project with AW memory, the memory `PreToolUse` hook adds a domain's rules (from `.agents/rules-compact.json`) the first time the agent reads or edits a matching file in a session, in Codex, Cursor, Copilot and OpenCode. Claude Code and Antigravity already load these rules by path, so their hooks do not repeat them. Each domain appears at most once per session. It never changes whether a tool call is allowed. `AW_MEMORY_PATH_RULES` points it at another file.
- Outside memory projects, `AGENTS.md` tells the agent to read `~/.claude/rules/aw-<domain>.md` before editing such files.

### How to use

Nothing to run. After the next update, open a memory project in Codex, Cursor, Copilot or OpenCode and edit a `.tsx` or SQL file: the first edit shows that domain's rules once, and later edits in the session do not repeat them.

## 2026-12-15: Native subagents in all six apps, Copilot path rules and compact rules (AW3)

Every app now gets `scout`, `runner`, `implementer` and `advisor` in its own format. A read-only role stays read-only in every app, and Codex roles no longer share a model across tiers.

- **Added:**
  - Cursor app subagents in `~/.cursor/agents/<name>.md` (`model: fast` for the cheapest tier, `readonly` for read-only roles).
  - Copilot `.agent.md` subagents in `~/.copilot/agents/` with Copilot tool aliases.
  - Copilot path rules in `~/.copilot/instructions/aw-<domain>.instructions.md` (`applyTo`), so VS Code Copilot and Copilot CLI apply domain rules only to matching files.
  - `.agents/rules-compact.json`: each path-scoped domain's rules in at most 700 characters, with brace-expanded globs. It is for on-demand rule hooks in a later release; nothing reads it yet.
- **Improved:**
  - Codex role tiers are distinct (`fable` `gpt-6.3-astra`, `opus` `gpt-6.2-sol`, `sonnet` `gpt-6.1-sol`, `haiku` `gpt-6-luna`, checked against `codex debug models --bundled`), so `implementer` no longer runs on the advisor's model.
  - OpenCode subagents use OpenCode's own format (`mode: subagent`, `edit`/`bash` denied for read-only roles) instead of Antigravity tool names.
  - `AGENTS.md` (read by Codex, Copilot and OpenCode) says "harness memory" instead of "Codex memory".
- **Fixed:** the read-only `scout` and `advisor` no longer get `run_command` and `manage_task` in Antigravity.
- **Changed:** outside Claude Code, `scout` and `advisor` cannot run shell commands in any app (no `execute` in Copilot, `readonly` in Cursor, `bash: deny` in OpenCode). Put a diff to review in the advisor's brief there.
- **How to use:** nothing to do. After the next update the new agents show up in each app's agent list. The installer replaces the old `~/.copilot/agents/<name>.md` and OpenCode links into the clone, and leaves your own agent files alone.

## 2026-12-15: Hook health no longer calls the VM guard broken

Since the fail-closed VM guard shipped, the hook health check (`aw-skills doctor hooks` and the session-start notice) reported `missing_interpreter "blk()"` for the guard in Claude Code, Codex, Cursor, Antigravity and Copilot. The guard worked; the checker misread its wrapper.

- **Fixed:** `parseHookCommand` in `scripts/lib/hook-health.mjs` skips shell functions the hook command defines (such as the guard's `blk()` helper) and calls to them, and keeps a variable's first value when a `||` fallback reassigns it. The guard is now checked as its Node runtime and `aw-vm-guard-hook.mjs`, so a missing runtime or script is still reported.
- **How to use:** nothing to do. After the update, the session-start health notice and `aw-skills doctor hooks` stop flagging the guard.

## 2026-12-15: Opt-in memory MCP clients and read-only AW tools over MCP (AW2)

Previously the installers never registered the memory MCP server, and it served only memory tools. This release bumps `packages/mnema` (`996fc7d`) and lets you register the server in chosen clients at install time, with five read-only AW tools beside the memory tools.

- **Added:**
  - `install-aw-unix.sh --mcp-clients <csv>` and `install-aw-windows.ps1 -McpClients a,b`: register the server in exactly the named clients (`claude-code`, `claude-desktop`, `codex`, `antigravity`, `vscode`, `cursor`, `opencode`, `copilot-cli`). Off by default.
  - `aw_skill_find`, `aw_skill_read`, `aw_rule_for_path`, `aw_advisor_consult` and `aw_health_status` in `scripts/aw-memory-mcp.mjs`, via `scripts/lib/aw-mcp-overlay.mjs`. All are read-only; the advisor tool returns role text and a decision-packet template and calls no model.
  - Uninstallers remove the user-level entries of the clients recorded in `~/.aw-memory/mcp-clients.json` (project-level entries stay with their project); the doctor gives an advisory notice for memory MCP entries it did not record.
  - `scripts/aw-mcp-overlay.test.mjs`.
- **Improved:**
  - Only a root given with `--root`, `AW_MEMORY_ROOT` or `MNEMA_ROOT` lets `mnema_boot` self-heal; a folder the client picked never does.
  - `aw_health_status` returns only the ok flag, issue codes and counts, never paths or hook commands, since an MCP client is not trusted with them.
  - A failed registration or removal warns, the run finishes, and the script exits non-zero.
  - `loadSearchDocs` moved to `scripts/lib/skill-docs.mjs` with no behaviour change.
- **How to use:** nothing changes unless you opt in. Without the flag no MCP entry is written. With it, the named clients list the memory server and the five AW tools after the install, and uninstall removes them again.

## 2026-12-15: One VM guard for all six apps, shared process supervisor, trusted-only background memory work (v3 M1 + AW1)

Previously each app had its own VM guard script (Claude Code and Codex only, with different matching rules), `model-split-hook.mjs` and `token-ab.mjs` each carried their own process-group and watchdog code, and the user-level memory hooks of Codex, Cursor, Copilot, OpenCode and Antigravity ran with a blanket off switch. This release bumps `packages/mnema` to `3adba2d` (mnema PR #25) and adds a single fail-closed guard and a shared supervisor.

- **Added:**
  - `scripts/aw-vm-guard-hook.mjs` and `scripts/lib/vm-guard.mjs`: one `PreToolUse` guard for Claude Code, Codex, Antigravity, Cursor, Copilot and OpenCode that resolves paths (cd chains, nested interpreters, symlinks, Windows paths), blocks VM lifecycle commands, and denies on unreadable input.
  - `scripts/lib/vm-guard-install.mjs`: installs the guard per app, backs up and replaces the earlier per-app guard entries in one write, and restores them on uninstall.
  - `scripts/lib/process-supervisor.mjs`: process-group spawn and kill (Windows `taskkill /T /F`), exit and signal cleanup, and a deadline watchdog, now used by `model-split-hook.mjs` and `token-ab.mjs`.
  - mnema: cache-stable `SessionStart` (UTC dates, ledger clock, one header for every source; volatile notes move to the first prompt, or into `SessionStart` on Cursor and Copilot CLI), session-verified capture of fixes, commits and new scripts at Stop and PreCompact, a `post-merge` git hook, Copilot and OpenCode context-usage readers, and process-tree kill for headless AI CLI runs.
- **Improved:**
  - Release Step 7 and the global instructions now ask for verified results, decisions and traps to be recorded alongside the stage.
  - mnema git hooks install only into untracked hook folders: a tracked `core.hooksPath` is left alone with a note.
- **Fixed:**
  - User-level hooks no longer start background work, accept captures directly, or run SSOT self-healing in a repository: `policy.yaml` can name commands that background work runs. Claude project hooks, MCP boot and nightly `upkeep --all` keep doing these.
- **How to use:** nothing to run. After the installer runs, every app shows the same guard (`aw-vm-guard`) in its hook list, the earlier guard entries are gone from `~/.claude/settings.json` and `~/.codex/hooks.json` (copies under `~/.cache/aw-vm-guard-backups/`), and Codex asks once in `/hooks` to review the changed hooks. Memory cards no longer change between session starts unless memory itself changed.

## 2026-12-14: Memory SSOT integration, direct agent acceptance, symmetric docs-access block, and cold-archive compaction (SSOT Phases 2–4)

Previously, agents were told to dual-write between project memory and internal prose docs, `aw-memory record` and `close-session` always wrote unreviewed candidates to `inbox.jsonl`, `context.docs_access` defaulted to `warn` on reads without protecting internal docs from unasked writes or distinguishing built documentation frameworks (`website/docs/**`, MkDocs, Sphinx, Storybook, OpenAPI), and bloated `doc_fact` records and oversized projections accumulated indefinitely in `events.jsonl`. This release bumps `packages/mnema` (`1c3d4ba`, Phases 2–3) and updates workspace rules, instructions, skills, references, tests, and documentation (Phase 4) so `.aw/memory/` is the sole operational source of truth for project context while built product/API documentation remains editable normally.

- **Added:**
  - Direct agent acceptance (`accepted_by: 'agent-direct'`) in `record`, `close-session`, `mnema_record`, and `mnema_session_close`: machine-verified `file`, `commit`, and `test` evidence writes `status: 'accepted'` directly to `events.jsonl` (failing closed on unverified machine evidence unless `--candidate` / `candidate: true` queues in `inbox.jsonl`).
  - Built Doc Surface Detector (`packages/mnema/lib/memory/doc-surfaces.mjs` `detectBuiltDocSurfaces`) and `context.product_docs` (`string[]`, default `[]`), auto-exempting Docusaurus, Astro Starlight, Fumadocs, Nextra, VitePress, MkDocs, Sphinx/Breathe, mdBook, Antora, DocFX, Sandcastle, Mintlify, Fern, TypeDoc, Doxygen, OpenAPI/Swagger/Redoc/Scalar, Storybook, Widgetbook, and inline source comments from `docs_access` while keeping internal `human_docs` guarded.
  - Top-level `doc_sync_mode` (`"explicit-only"` / `"auto"`; written as `"explicit-only"` by `ensureSsotMigration`, omitted in `defaultPolicy()`/`scaffold`) and `doc_import.upkeep` (`false` default in SSOT mode).
  - Cold-archive ledger compaction (`aw-memory compact --apply --purge-doc-facts [--background]`) moving unreferenced pure importer `doc_fact` records and old inactive records to `events.archive.jsonl` with `archived_supersedes` lineage, byte-offset `cache/archive-index.json` (`mnema.cold-archive-index.v1`), bounded Markdown projections (`<= 64 KiB` via `PROJECTION_MAX_BYTES`), and `search --historical` cold-archive lookup.
  - Automatic next-visit self-healing (`packages/mnema/lib/memory/ssot-migration.mjs` `ensureSsotMigration`, stamped in `cache/ssot-migration.json`) triggered across `SessionStart` on all 6 native-hook apps (with `safeCodexMemoryLayout` trust checks), first MCP `mnema_boot`/`mnema_status`, and `upkeep --all`, plus `aw-memory scaffold create-new --with-docs` (making placeholder `docs/state.md` and `docs/hazards.md` opt-in).
- **Improved:**
  - Promoted `context.docs_access` default to `"block"` with symmetric read+write enforcement across tool and shell reads/edits of internal `human_docs` unless the user explicitly asked in the current turn (`session.asked_at`), updated Cursor `preToolUse` matcher (`Shell|Write|Edit|StrReplace|MultiEdit|EditNotebook|Read|Grep|Glob|Delete|ApplyPatch|apply_patch`), and added dual `<!-- aw-memory:begin ... -->` / `<!-- mnema:begin ... -->` marker block support (`doc-blocks.mjs`).
  - Updated `website/docs/reference/memory-config.md`, `website/docs/project-memory/{index,memory-and-docs,hooks-and-guard,project-memory-adoption,project-memory-maintenance,project-memory-mcp}.md`, `website/docs/project-memory/quickstart.mdx`, `website/docs/guides/onboard-a-project.md`, `website/docs/reference/claude-code-reference.md`, and `website/docs/reference/scripts.md` (alongside rules, instructions, skills, and test suites) to reflect Memory SSOT, direct acceptance, `product_docs`, cold-archive compaction, and automatic self-healing.
- **Removed:**
  - Retired `Stop` `planDocUpdate` internal doc-update nags, `SessionStart` `0/N docs current` boot coverage nags (`doc-coverage.json` `retired_from_loop: true`), edit-intent self-authorization (`aw-memory docs intent` deprecated), and the dual-write `universal/docs-in-same-change` rule in favor of `universal/product-docs-not-internal-docs`.
- **How to use:** nothing to run by hand; on the next session visit (`SessionStart` across Claude Code, Codex, Antigravity, Cursor, Copilot, and OpenCode, first MCP `mnema_boot`/`mnema_status`, or `aw-memory upkeep --all`), `ensureSsotMigration` automatically upgrades `policy.yaml` (`doc_sync_mode: "explicit-only"`, `docs_access: "block"`, `doc_import.upkeep: false`, detected `product_docs`), freezes `doc-coverage.json`, refreshes `.git/hooks/post-commit`, upgrades legacy `AGENTS.md`/`CLAUDE.md` files (backing up originals to `cache/instructions-pre-ssot-<ts>/`), and spawns background compaction for bloated stores.

## 2026-12-14: Thin Mnema shims, upstream brand env defaults, and schedule/git-hook parity (SSOT Phase 1)

Six forked modules under `scripts/lib/memory/` previously duplicated ~245 KB of upstream `packages/mnema/lib/memory/` code and relied on a runtime `node:module` resolve redirect (`installModuleRedirect`) in `scripts/lib/mnema-bridge.mjs`, causing drift whenever upstream `mnema` shipped fixes. Upstream `packages/mnema` (`cdefe07`) now reads `MNEMA_CLI_NAME`, `MNEMA_DEFAULT_BIN`, and `MNEMA_DEFAULT_MCP_BIN` directly, adds `schedule prune`, `schedule status` `last_run` aggregation, portable `resolveChain` in git hooks, and `doctor` checks for stale `aw-stable` git hooks, allowing AW to replace the six copies with thin re-export shims.

- **Added:** `scripts/lib/aw-brand-env.mjs` (`AW_DEFAULT_BIN`, `AW_DEFAULT_MCP_BIN`, `applyAwBrandDefaults`), setting `MNEMA_CLI_NAME`, `MNEMA_DEFAULT_BIN`, and `MNEMA_DEFAULT_MCP_BIN` at module load; plus test coverage in `scripts/mnema-bridge.test.mjs`, `scripts/mnema-shim.test.mjs`, and `scripts/installer-setup.test.mjs` for the thin shims, `schedule status --global --json` `last_run`, `schedule prune [--dry-run] [--json]`, `upkeep.sh` `AW_HOME`/`MNEMA_HOME` omission when `AW_HOME === HOME`, portable `.git/hooks/post-commit` `resolveChain`, and `doctor --harness claude --json` stale `aw-stable` git-hook detection.
- **Improved:** Converted `scripts/lib/memory/{hook-install,schedule,ai-config,keychain,mcp-install,setup-detect}.mjs` into thin backward-compatible re-export shims that import `aw-brand-env.mjs` first and re-export `packages/mnema/lib/memory/*.mjs`; updated `scripts/lib/mnema-bridge.mjs` (`mapEnvironment` sets `MNEMA_DEFAULT_BIN` and `MNEMA_DEFAULT_MCP_BIN`, and `prepareMnema` verifies `packages/mnema/lib/memory` directly) and `scripts/lib/mnema-preload.mjs` (imports `aw-brand-env.mjs`); and updated `website/docs/reference/scripts.md`, `website/docs/project-memory/project-memory-maintenance.md`, `website/docs/reference/memory-config.md`, and `website/docs/reference/generated/memory-cli.md`.
- **Removed:** `AW_OWNED_MODULES`, `awOwnedUrl`, and `installModuleRedirect` from `scripts/lib/mnema-bridge.mjs`, along with the duplicated ~245 KB module copies in `scripts/lib/memory/`.
- **How to use:** nothing to configure by hand; `aw-memory` and its background child processes apply AW brand defaults automatically while delegating directly to `packages/mnema`, `aw-memory schedule prune` cleans dead directories and broken worktrees from `~/.aw-memory/projects.json`, and `aw-memory doctor --harness <app>` flags stale baked git hook paths automatically.

## 2026-12-14: Mandatory Project Memory & 6-App Native-Hook Parity verification and docs sync (P7/P8)

Following P0–P6 implementation across all six native-hook apps (`Claude Code`, `Codex`, `Antigravity`, `Grok Build / Cursor`, `VS Code Copilot / Copilot CLI`, and `OpenCode`), the workspace documentation, generated CLI/MCP references, and cross-app parity matrix needed full P7 contract and live CLI verification plus synchronization with the new mandatory Git auto-init, non-git `bootstrap-repo`, and zero auto-MCP behavior. This update records the P7 two-stage verification results and brings all guides, references, generated docs, and MCP tool names into sync.

- **Added:** **6-App Native-Hook Parity** overview table in `website/docs/project-memory/index.md` summarizing user hook/plugin paths, RTK wiring, `token-bench` transcript sources, `aw-memory doctor --harness <app>`, and zero auto-MCP across all six apps; plus Stage 2 live verification notes in `website/docs/project-memory/index.md` and `website/docs/project-memory/hooks-and-guard.md`.
- **Improved:** Regenerated `website/docs/reference/generated/memory-cli.md` and `website/docs/reference/generated/memory-mcp-tools.md` (reflecting the 14-tool MCP server including `mnema_status` and `mnema_bootstrap_repo`); updated `website/docs/guides/{claude-code,codex,antigravity,cursor,token-usage}.md`, `website/docs/getting-started/team-setup.md`, `website/docs/project-memory/{index,hooks-and-guard,project-memory-mcp,troubleshooting}.md`, and `website/docs/reference/claude-code-reference.md` to document always-on `SessionStart` Git auto-init, one-time non-git `bootstrap-repo` prompts, zero auto-MCP across all six apps, Codex `/hooks` trust approval, `token-bench` + RTK coverage across all six apps, and `Grok Build / Cursor` / `VS Code Copilot / CLI` naming; Stage 1 passed `1,452` Mnema tests and `402` AW script tests (`4` Windows-only `pwsh` skips on macOS), and Stage 2 passed live CLI smoke checks across `claude`, `agy`, `cursor-agent`, `copilot`, and `opencode` alongside Codex contract parity.
- **Fixed:** Replaced the 6 remaining `aw_memory_*` tool-name references with `mnema_*` across `website/docs/project-memory/federation.md`, `website/docs/project-memory/ai-providers.mdx`, `website/docs/project-memory/project-memory-maintenance.md`, and `website/docs/project-memory/project-memory-adoption.md`, and updated the stale `12-tool` count in `website/docs/reference/claude-code-reference.md` to `14-tool`.
- **How to use:** nothing to configure by hand; the workspace installer wires user-level hooks for all six apps with zero auto-MCP, eligible Git repositories auto-initialize `.aw/memory/` on first `SessionStart`, and Codex users approve new or modified user hooks once via `/hooks` when prompted by Codex's built-in hook trust check.

## 2026-12-14: Cross-app doctor (`--harness all`), installer/uninstaller hardening, and `token-bench` unification (P6)

Running diagnostics, installs/uninstalls, and token benchmarks across all six native-hook ecosystems previously required per-harness `aw-memory doctor --harness <app>` invocations, lacked `AW_HOME !== HOME` isolation in OpenCode doctor, Linux VS Code config lookup, and `token-bench` defaults, and left edge gaps in `hook-health` discovery, empty OpenCode plugin directories, and Windows `.agents/bin` directory cleanup. This update bumps `packages/mnema` (`a05206e`) and hardens all six apps end-to-end across `doctor`, installers/uninstallers, `hook-health`, and `token-bench`.

- **Added:** `aw-memory doctor --harness all [--json]` in `packages/mnema` (`a05206e`), aggregating all six `SUPPORTED_HARNESSES` (`claude`, `codex`, `cursor`, `copilot`, `antigravity`, `opencode`) with per-harness status, combined pass/fail counts, `{ harness, ...issue }` attribution, and rejection of single-harness `--claude-dir`/`--settings` flags alongside `--harness all`; plus full 6-app E2E install/re-run/uninstall, `hook-health`, `doctor --harness copilot|opencode|all`, and `token-bench --app all` matrix tests in `scripts/installer-setup.test.mjs`, `scripts/hook-health.test.mjs`, `scripts/token-bench.test.mjs`, and `scripts/mnema-bridge.test.mjs`.
- **Improved:** `scripts/install-aw-unix.sh` and `scripts/uninstall-aw-unix.sh` now `export AW_HOME` so child Node processes inherit sandbox homes consistently; `scripts/uninstall-aw-windows.ps1` removes an empty `.agents/bin` directory after deleting `.cmd` shims; `scripts/lib/hook-health.mjs` honors `MNEMA_*_USER_SETTINGS`/`AW_*_USER_SETTINGS` overrides across Claude, Codex, Cursor, and Antigravity and flags empty `plugins/aw-memory/` directories; and `scripts/token-bench.mjs` (`scripts/lib/token-bench/report.mjs`) honors `AW_HOME` for default transcript/output paths and includes `copilot` in `capSimulation`.
- **Fixed:** `runOpenCodeDoctor` and `defaultVscodeUserDir` in `packages/mnema` (`a05206e`) honor `AW_HOME !== HOME` isolation without leaking to `HOME` or `XDG_CONFIG_HOME` on Linux.
- **How to use:** nothing to configure by hand; `aw-memory doctor --harness all`, `aw-skills doctor hooks`, `token-bench report --app all`, and the installers/uninstallers now operate uniformly across all six supported apps and isolated `AW_HOME` sandboxes.

## 2026-12-14: OpenCode RTK rewrite exit-3 and config-dir parity fix

`rtk 0.51.0` prints the rewritten command to stdout and exits `3` (even though `rtk rewrite --help` documents exit `0`), causing the OpenCode `aw-memory` plugin helper `rewriteWithRtk` to skip rewriting in live `opencode run` sessions, while `opencodeUserConfigDir` also skipped `XDG_CONFIG_HOME` when `AW_HOME` differed from `HOME`. This update bumps `packages/mnema` (`b699623`) and keeps `scripts/lib/memory/hook-install.mjs` in parity.

- **Fixed:** `rewriteWithRtk` in `scripts/lib/memory/hook-install.mjs` and the `packages/mnema` (`b699623`) submodule now accept both exit `0` and exit `3` from `rtk rewrite`, restore `opencodeUserConfigDir` `AW_OPENCODE_CONFIG_DIR` -> `OPENCODE_CONFIG_DIR` -> `XDG_CONFIG_HOME` precedence, and add exit `3`/`0`/`1` coverage in `scripts/memory-opencode-hooks.test.mjs` alongside updated OpenCode docs (`website/docs/project-memory/hooks-and-guard.md`, `website/docs/project-memory/index.md`, and `website/docs/reference/scripts.md`).
- **How to use:** nothing to configure by hand; the next workspace install regenerates the OpenCode plugin helper (`~/.config/opencode/plugins/aw-memory/index.mjs`) with exit-`0`/exit-`3` `rtk rewrite` support automatically.

## 2026-12-14: OpenCode v2 native-plugin, RTK rewrite, token-bench, and doctor parity (P5)

OpenCode previously relied on manual `AGENTS.md`, skills, and stdio MCP setup with no installer-managed user links, native v2 lifecycle plugin, `compaction` capture, `rtk rewrite` filtering, `aw-memory doctor --harness opencode`, or default `token-bench` `--app all` coverage. This update bumps `packages/mnema` (`fccef98`) and brings OpenCode into parity with Claude Code, Codex, Antigravity, Cursor, and Copilot across user-level links, native v2 plugin hooks, SQLite transcript capture, RTK wiring, hook health, `doctor`, `token-bench`, and installers.

- **Added:** User-level and project-level OpenCode v2 native plugin (`~/.config/opencode/plugins/aw-memory/{package.json,index.mjs,rtk.json}` and `.opencode/plugins/aw-memory/`) and `~/.config/opencode/{AGENTS.md,references,skills,agents/<name>.md}` links in `scripts/install-aw-unix.sh`, `scripts/uninstall-aw-unix.sh`, `scripts/install-aw-windows.ps1`, and `scripts/uninstall-aw-windows.ps1`, wiring `session.hook("context")`, `session.hook("compaction")`, `tool.hook("execute.before")`, `shell.hook("create.before")`, and `session.idle` with SQLite `opencode.db` transcript capture, `--opencode` / `--opencode-user` flags, `stableNodePath` pinning, `opencode.jsonc` preservation, and zero auto-MCP; OpenCode `rtk rewrite` wiring (`aw-skills hooks install --user --rtk --target opencode` writing `rtk.json` while leaving external OpenCode RTK plugins untouched); `aw-memory doctor --harness opencode` (`--json` and text); `aw-skills doctor hooks` OpenCode plugin validation and `--fix-safe` Cellar Node repair; and `scripts/memory-opencode-hooks.test.mjs`.
- **Improved:** `scripts/mnema-bridge.test.mjs`, `scripts/hook-health.test.mjs`, `scripts/rtk-wiring.test.mjs`, `scripts/token-bench.test.mjs`, `scripts/installer-setup.test.mjs`, and `scripts/installer-team.test.mjs` verify OpenCode plugin hooks, RTK wiring, hook health, `opencode.db` metrics, installer/uninstaller round-trips, and the `vscode-jsonc.mjs` test sandbox; `README.md`, `website/docs/getting-started/install.mdx`, `website/docs/getting-started/uninstall.mdx`, `website/docs/project-memory/hooks-and-guard.md`, `website/docs/project-memory/index.md`, `website/docs/reference/claude-code-reference.md`, and `website/docs/reference/scripts.md` document OpenCode v2 plugin parity across hooks, `rtk rewrite`, `doctor`, and `token-bench`.
- **Fixed:** `scripts/token-bench.mjs` (`readOpenCodeTranscripts` in `scripts/lib/token-bench/readers.mjs`) now reads `~/.local/share/opencode/opencode.db` by default under `--app all` instead of requiring `--app opencode`, and `scripts/installer-team.test.mjs` stubs `scripts/lib/vscode-jsonc.mjs` in `installSandbox`.
- **How to use:** nothing to configure by hand; the installer and uninstaller manage `~/.config/opencode/` links and `~/.config/opencode/plugins/aw-memory/` memory and RTK plugin files automatically while keeping `opencode.jsonc` untouched, and `aw-memory doctor --harness opencode`, `aw-skills doctor hooks`, and `token-bench report` audit OpenCode configuration and session token usage out of the box.

## 2026-12-14: VS Code Copilot & GitHub Copilot CLI native-hook, RTK, token-bench, and doctor parity (P4)

GitHub Copilot CLI and VS Code Copilot previously relied on manual skills/instructions and MCP setup with no installer-managed user links, native lifecycle hooks, RTK filtering, `doctor --harness copilot`, or local session token telemetry. This update bumps `packages/mnema` (`db6b458`) and brings Copilot CLI and VS Code Copilot into parity with Claude Code, Codex, Antigravity, and Cursor across user-level links, native hooks, JSONC VS Code settings, RTK wiring, hook health, `doctor`, `token-bench`, and installers.

- **Added:** User-level and project-level Copilot memory hooks (`sessionStart`, `userPromptSubmitted`, `preToolUse`, `postToolUse`, `agentStop`, `sessionEnd` with `bash` and `powershell` commands in `~/.copilot/hooks/aw-hooks.json` and `.github/hooks/aw-hooks.json`) and `~/.copilot/{copilot-instructions.md,skills,agents/<name>.md}` links in `scripts/install-aw-unix.sh`, `scripts/uninstall-aw-unix.sh`, `scripts/install-aw-windows.ps1`, and `scripts/uninstall-aw-windows.ps1`; `scripts/lib/vscode-jsonc.mjs` (JSONC-safe `"chat.useAgentsMdFile": true` tracking via `aw-added-settings.json` with zero MCP); Copilot `preToolUse` RTK wiring (`aw-skills hooks install --user --rtk --target copilot`); `aw-memory doctor --harness copilot` (`--json` and text); `token-bench report --app copilot --copilot-dir <dir>` reading `~/.copilot/session-state/*/events.jsonl`; and `scripts/memory-copilot-hooks.test.mjs`.
- **Improved:** `scripts/mnema-bridge.test.mjs`, `scripts/project-memory-contract.test.mjs`, `scripts/hook-health.test.mjs`, `scripts/rtk-wiring.test.mjs`, `scripts/token-bench.test.mjs`, and `scripts/installer-setup.test.mjs` verify Copilot hooks, RTK wiring, VS Code JSONC settings, token-bench metrics, and installer/uninstaller round-trips; `README.md`, `website/docs/getting-started/install.mdx`, `website/docs/getting-started/uninstall.mdx`, `website/docs/project-memory/hooks-and-guard.md`, `website/docs/project-memory/index.md`, `website/docs/reference/claude-code-reference.md`, and `website/docs/reference/scripts.md` document Copilot parity across hooks, `doctor`, `vscode-jsonc.mjs`, and `token-bench`.
- **Fixed:** `scripts/token-bench.mjs` replaces the placeholder `copilot` `not_measurable` status with `events.jsonl` transcript parsing from `~/.copilot/session-state/`, and `scripts/lib/vscode-jsonc.mjs` leaves invalid JSONC or an explicit user `"chat.useAgentsMdFile": false` untouched instead of overwriting user VS Code settings.
- **How to use:** nothing to configure by hand; the installer and uninstaller manage `~/.copilot/` links, `~/.copilot/hooks/aw-hooks.json` memory and RTK hooks, and VS Code `"chat.useAgentsMdFile": true` automatically, while `aw-memory doctor --harness copilot`, `aw-skills doctor hooks`, and `token-bench report --app copilot` audit Copilot configuration and session token usage out of the box.

## 2026-12-14: Cursor user-level hooks, RTK wiring, and doctor parity (P3)

Cursor previously lacked user-level installer/uninstaller hook wiring, prompt-time `beforeSubmitPrompt` watchdog hooks, `preToolUse` RTK filtering, `hook-health` validation, and `aw-memory doctor --harness cursor`, while legacy `beforeShellExecution` memory hooks remained on older installs. This update brings Cursor into parity with Claude Code, Codex, and Antigravity across user-level hooks, RTK wiring, health checks, doctor diagnostics, and installers.

- **Added:** User-level Cursor memory hook installation and uninstallation (`sessionStart`, `beforeSubmitPrompt`, `preToolUse` with `Shell|Write|Edit|Read|Grep`, `preCompact`, `stop` targeting `~/.cursor/hooks.json`) and Cursor RTK `preToolUse` (`Shell` matcher) installation/uninstallation in `scripts/install-aw-unix.sh`, `scripts/uninstall-aw-unix.sh`, `scripts/install-aw-windows.ps1`, and `scripts/uninstall-aw-windows.ps1`, plus `aw-memory doctor --harness cursor` (`--json` and text), Cursor discovery/validation in `scripts/lib/hook-health.mjs` (`aw-skills doctor hooks`), and `cursor` (`not_measurable`) status in `scripts/token-bench.mjs`.
- **Improved:** `scripts/installer-setup.test.mjs` verifies Cursor user-level memory + RTK install, legacy `beforeShellExecution` migration with third-party hook preservation, byte-stable idempotency, absence of unwanted `~/.cursor/mcp.json`/`AGENTS.md`/`rules`, and clean uninstall; `README.md`, `website/docs/getting-started/install.mdx`, `website/docs/getting-started/uninstall.mdx`, `website/docs/project-memory/hooks-and-guard.md`, `website/docs/project-memory/index.md`, `website/docs/reference/claude-code-reference.md`, and `website/docs/reference/scripts.md` document Cursor user-level hooks, `doctor --harness cursor`, and `token-bench --app cursor`.
- **Fixed:** Re-running the installer or `aw-memory hooks install --user --targets cursor` cleanly removes legacy AW `beforeShellExecution` entries from `~/.cursor/hooks.json` while keeping third-party hooks untouched.
- **How to use:** nothing to configure by hand; the installer and uninstaller manage `~/.cursor/hooks.json` user-level memory and RTK hooks automatically alongside `~/.cursor/skills` and `~/.cursor/references`, and `aw-memory doctor --harness cursor` and `aw-skills doctor hooks` audit Cursor hook health out of the box.

## 2026-12-14: Codex & Antigravity doctor, stableNodePath hooks, and cross-harness contract parity (P2)

User-level Codex, Antigravity, and Cursor memory hooks previously baked `process.execPath` (which can resolve to a versioned Homebrew Cellar Node path that `brew upgrade` deletes), Antigravity lacked `source` normalization on `SessionStart` `resume` events, and `aw-memory doctor` only audited Claude Code while leaving Codex and Antigravity hooks, RTK wiring, roles/rules, and Cellar Node paths unchecked. This update bumps `packages/mnema` (`a87e586`) and brings the AW bridge, contract tests, health/installer tests, and reference docs into parity across Claude Code, Codex, and Antigravity.

- **Added:** `aw-memory doctor --harness codex` and `aw-memory doctor --harness antigravity` (`--json` and text via `packages/mnema` `a87e586`), checking user hooks, Cellar Node paths, RTK PreToolUse wiring, global scheduler + `.aw/memory`/`.mnema` store upkeep, harness files (`AGENTS.md`, Codex `agents/*.toml` roles, `~/.agents/{skills,references}`, Antigravity `agents/*.md`, `rules/aw-*.md`, `references`, `skills.json`), and recent `hook.log` errors; cross-harness hook contract tests in `scripts/project-memory-contract.test.mjs` and doctor/health/installer Cellar-migration E2E tests in `scripts/mnema-bridge.test.mjs`, `scripts/hook-health.test.mjs`, and `scripts/installer-setup.test.mjs`.
- **Improved:** `scripts/lib/memory/hook-install.mjs` mirrors `MNEMA_CODEX_USER_SETTINGS`/`AW_CODEX_USER_SETTINGS` and `MNEMA_ANTIGRAVITY_USER_SETTINGS`/`AW_ANTIGRAVITY_USER_SETTINGS` in `codexUserSettingsPath`/`antigravityUserSettingsPath` and passes `stableNodePath({ env, platform })` into `codexUserHookEntry`, `antigravityUserHookEntry`, and `cursorUserHookEntry` via `applyUserHooks`; `website/docs/reference/claude-code-reference.md`, `website/docs/reference/scripts.md`, and the generated Memory CLI reference (`aw-memory doctor --help`) document `aw-memory doctor --harness claude|codex|antigravity [--json]`, `PROMPT_CONTEXT_BUDGET=3000`, and `<= 450`-char non-git directives.
- **Fixed:** Antigravity hook normalization in `packages/mnema` (`a87e586`) preserves `source` on `SessionStart` (including `salvageHookInput`) so unchanged `resume` emits the `<= 120`-char delta line, and `cliName(env)` honors `AW_MEMORY_CLI_NAME`; re-running `install-aw-unix.sh` or `aw-skills doctor hooks --fix-safe` migrates broken Cellar Node paths in `~/.gemini/config/hooks.json` `aw-skill-nudge` to `stableNodePath()` while preserving sibling user keys.
- **How to use:** nothing to configure by hand; `aw-memory doctor --harness claude|codex|antigravity` works out of the box after updating, and user-level hooks installed or refreshed by the installer automatically pin the stable `node` symlink and keep prompt/startup budgets enforced across all three harnesses.

## 2026-12-14: Mandatory Git repo auto-init, non-git bootstrap-repo, and MCP status/bootstrap tools (P1)

Projects without `.aw/memory/` previously required a manual `aw-memory init` before hooks or MCP tools could record memory, and non-git directories offered no guided path to initialize Git and project memory. This update bumps `packages/mnema` (`07c141c`) and brings the AW bridge, shell gates, symlink hardening, tests, and docs into parity so eligible Git repositories auto-initialize on first use while non-git folders prompt once to bootstrap or decline.

- **Added:** `USER_NON_GIT_CHOICES_FILENAME` (`non-git-choices.json`) and `nonGitChoicesPath` in `scripts/lib/memory/ai-config.mjs`; `SESSION_START_USER_GATE` in `scripts/lib/memory/hook-install.mjs` (used by `hookCommand` for `gate && event === 'session-start'`, fast-exiting `0` in `$HOME`, `~/.cache`, `~/.npm`, `~/.cargo`, `node_modules`, `*.utm` bundles, off-limits VM paths, system directories, and temp roots unless `AW_MEMORY_AUTO_INIT_ALLOW_TMP=1`); `aw-memory status`, `aw-memory bootstrap-repo` (`--name` / `--decline`), and MCP tools `mnema_status` and `mnema_bootstrap_repo` via `packages/mnema` (`07c141c`); and `scripts/project-memory-auto-init.test.mjs` covering temp gates, multi-harness auto-init, legacy `.mnema/` respect, non-git directives, MCP parity, and path exclusions.
- **Improved:** `scripts/lib/mnema-bridge.mjs` updates `useClaudeProjectDir` to ignore `CLAUDE_PROJECT_DIR` for `--codex-user`, `--antigravity-user`, and `--cursor-user` user-level hooks; `scripts/lib/memory/hook-install.mjs` hardens `applyShim` (`unsafeWriteTarget` on both shim directory and target) and `gitCommonDir` (rejecting symlinks on `.git`, `gitDir`, `commondir`, and `resolvedCommon`) while keeping `ensureShim` scoped to `.aw/memory`; `website/docs/project-memory/hooks-and-guard.md`, `website/docs/project-memory/project-memory-mcp.md`, `website/docs/reference/scripts.md`, and generated `website/docs/reference/generated/memory-cli.md` / `memory-mcp-tools.md` reflect the canonical `mnema_*` tool names and auto-init workflow.
- **How to use:** nothing to configure by hand; opening a session in any eligible uninitialized Git repository automatically creates `.aw/memory/` at the main checkout (while preserving legacy `.mnema/` repos), and opening a session in an eligible non-git folder offers one-step `bootstrap-repo` initialization or `--decline`.

## 2026-12-14: Retire Gemini CLI and fix Antigravity Cellar Node hook path (P0)

Antigravity skill-nudge hooks previously baked `process.execPath`, which resolves to a versioned Homebrew Cellar `node` binary that `brew upgrade` and `brew cleanup` delete, while `gemini-cli` remained listed in AW's MCP client and setup app detection registries despite retiring standalone Gemini CLI support in favor of Antigravity. This update switches `antigravityNudgeCommand` to the stable `PATH` Node symlink and retires `gemini-cli` from AW's setup and MCP bridges.

- **Fixed:** `antigravityNudgeCommand` in `scripts/lib/skill-nudge-install.mjs` now defaults its `runtime` option to `stableNodePath({ platform })` from `scripts/lib/memory/hook-install.mjs`, keeping Antigravity `aw-skill-nudge` hook commands pinned to the stable `node` symlink (for example `/opt/homebrew/bin/node`) across `aw-skills hooks install --user --target antigravity` upgrades while preserving sibling bundles such as `aw-memory`.
- **Removed:** `gemini-cli` from `MCP_CLIENTS`, `LABELS`, `USER_CLI_CLIENTS`, and `mcpConfigPath` in `scripts/lib/memory/mcp-install.mjs` (which now throws an explicit retirement error pointing to `antigravity`), from `APP_IDS` and `APPS` in `scripts/lib/memory/setup-detect.mjs`, and from the per-app parity matrix in `website/docs/reference/claude-code-reference.md` and `website/docs/reference/index.md`, while keeping `antigravity` and `GEMINI_API_KEY` detection untouched; verified by `scripts/skill-nudge-install.test.mjs` and `scripts/mnema-bridge.test.mjs`.
- **How to use:** nothing to configure by hand; future `aw-skills` hook installs for Antigravity automatically write the stable `node` path and rewrite existing Cellar `node` nudge commands, and `aw-memory setup` / MCP helpers no longer offer `gemini-cli`.

## 2026-12-13: Claude Code reference contract, per-app parity checklist, and doctor --harness claude (Claude Reference C8)

The Claude Code baseline across hooks, settings, global links, upkeep, and health diagnostics had no single reference specification or automated user-level configuration audit, leaving parity across other harnesses and drift detection manual. This milestone publishes the canonical Claude Code reference contract and per-app parity matrix, updates `packages/mnema` (`5104c80`, PRs #10 and #11) with `doctor --harness claude`, and verifies the AW bridge end to end.

- **Added:** `website/docs/reference/claude-code-reference.md` (linked from `website/docs/reference/index.md`, `website/docs/reference/scripts.md`, and `website/sidebars.js`) documenting the Claude Code baseline contract and per-app parity checklist across Codex, Antigravity, Cursor, Gemini CLI, OpenCode, and VS Code Copilot; `runHarnessDoctor` / `runClaudeDoctor` / `renderHarnessDoctorText` in `packages/mnema/lib/memory/harness-doctor.mjs` (`5104c80`), exposing `aw-memory doctor --harness claude [--json]` across seven read-only checks (`hooks`, `auto_memory`, `auto_compact_window`, `scheduler`, `unmigrated_notes`, `global_files`, and `hook_errors`) while skipping off-limits paths and slugs.
- **Improved:** `scripts/mnema-bridge.test.mjs` verifies `aw-memory doctor --harness claude` (`--json` and text output) through the AW shim in isolated environments for both healthy setups (user hooks, disabled `autoMemoryEnabled`/`autoDreamEnabled`, `autoCompactWindow`, global symlinks, scheduler state, and `.aw/memory` store) and failure detection (settings drift, project-path leaks in `CLAUDE.md`, pending auto-memory notes, off-limits slug skipping, and recent `hook.log` errors); `website/docs/reference/generated/memory-cli.md` and `.aw_registry/quality/docs-impact-map.json` reflect the new flag.
- **How to use:** nothing to configure by hand; `aw-memory doctor --harness claude` works out of the box after updating and prints a pass/fail summary (or structured JSON with `--json`) of your live Claude Code integration without modifying any files.

## 2026-12-13: Read-only idle Claude worker process reporter in doctor hooks (Claude Reference C7)

Long-lived Claude Code sessions can leave idle `claude` worker processes holding memory in the background without an obvious signal during hook checks. `hook-health.mjs` (`doctor hooks` and the `SessionStart` health hook) now inspects running processes in read-only mode on macOS and Linux and surfaces an advisory `idle_claude_processes` notice when any `claude` worker has run longer than 2 hours and uses more than 150 MB RSS, without modifying configs or killing processes.

- **Added:** `parsePsElapsedSeconds` and `detectIdleClaudeProcesses` in `scripts/lib/hook-health.mjs`, wired into `runHookHealth` (`idle_claude_processes` notice, `summary.idleClaudeProcessCount`, and `idleClaudeProcesses` report list) and `formatHealthText` (per-process `PID`, `etime`, and MB details), skipping gracefully on Windows or when `ps` is unavailable and matching only the exact `claude` executable basename (excluding desktop/helper apps); verified by `scripts/hook-health.test.mjs` and documented in `website/docs/reference/scripts.md`.
- **How to use:** nothing to configure by hand; `SessionStart` surfaces the advisory notice at most once every 24 hours when matching processes are present, and running `node scripts/aw-skills.mjs doctor hooks` prints each matching process's `PID`, elapsed time, and RSS MB so you can inspect or stop unused sessions yourself.

## 2026-12-13: Prune installer backups to the 3 newest per target

Repeated installs and updates that run `aw-skills`, `aw-memory hooks`, `aw-model-split`, or path replacements previously accumulated unbounded `<path>.aw-backup-*` files and directories across `~/.claude`, `~/.codex`, `~/.gemini/config`, `~/.cursor`, and `~/.agents`. Both installers now automatically prune older `.aw-backup-*` entries so each target path keeps at most its 3 newest backups while custom backups stay untouched.

- **Added:** Embedded `PRUNE_BACKUPS_JS` / `$pruneBackupsJs` block shared identically between `scripts/install-aw-unix.sh` (`prune_backups`) and `scripts/install-aw-windows.ps1` (`Invoke-PruneBackups`), supporting `--target <path>` (invoked from `backup_path` / `Backup-ExistingPath`) and `--dirs <dir...>` (invoked at the end of install across the 9 managed user directories after hooks, `aw-skills`, `aw-model-split`, and `claude-auto` finish), verified by `scripts/installer-setup.test.mjs`.
- **Improved:** Backup ordering parses both ISO basic (`YYYYMMDDTHHmmssZ`) and ISO extended (`YYYY-MM-DDTHH-mm-ss-sssZ`) `.aw-backup-*` timestamps plus numeric collision counters (`-2` > `-1` > none) before falling back to `lstatSync().mtimeMs` and ASCII name so `mv` / `Move-Item`-preserved mtimes never misorder backups; symlink backups are unlinked without traversing their targets, each target prefix (such as `CLAUDE.md` vs `CLAUDE.md.local`) is pruned independently, and non-`.aw-backup-` files (such as `.bak` or `.backup`) and empty-prefix `.aw-backup-*` entries are never touched; documented in `README.md`, `website/docs/getting-started/install.mdx`, `website/docs/getting-started/update.md`, `website/docs/getting-started/uninstall.mdx`, and `website/docs/reference/scripts.md`.
- **How to use:** nothing to run by hand; every install or update automatically keeps at most the 3 newest `.aw-backup-*` backups per target path and prints `Pruned <N> old backup(s) (keeping at most 3 per target)` only when older backups are removed.

## 2026-12-13: Model-split advisor hardening, hook noise cleanup, and user-level status reporting (Claude Reference C5)

Interactive Sonnet sessions could wait up to 280 seconds on a stuck Opus advisor or trigger advisor calls on back-to-back prompts and `<task-notification` messages, `skill-nudge-hook.mjs` logged parse errors on empty stdin, `doctor hooks` gave no hint when an external `rtk` hook lacked a `PATH` guard, and `aw-memory` status commands reported user-level hooks as missing when no project-level hooks were installed. This milestone tightens `model-split-hook.mjs` timeouts, isolation, and per-session limits, eliminates spurious hook log noise, surfaces an advisory notice for unguarded external `rtk` hooks, and updates `packages/mnema` (PR #9 / `a92e09e`) plus the AW bridge to report user-level hooks and default `auto_review` policy status accurately.

- **Improved:** `scripts/lib/model-split.mjs` and `scripts/model-split-hook.mjs` lower the advisor inner timeout from `280` to `75` seconds under an `85`-second `UserPromptSubmit` hook timeout, isolate advisor `claude -p` invocations with `--no-session-persistence`, `--disable-slash-commands`, `--setting-sources user`, and `--settings '{"disableAllHooks":true}'`, skip `<task-notification` messages, and enforce a 1-per-3-prompts cooldown (`ADVISOR_COOLDOWN_PROMPTS = 3`) and max 8 calls/session cap (`ADVISOR_MAX_CALLS_PER_SESSION = 8`) stored per sanitized session ID in `sessions/<id>.json`; `scripts/lib/hook-health.mjs` (`runHookHealth`) emits an advisory `unguarded_external_rtk_hook` notice when a user-managed `rtk` hook has no `PATH`/binary guard without affecting `healthy` or `applySafeFixes`; `scripts/lib/memory/hook-install.mjs`, `scripts/lib/memory/setup-detect.mjs`, and `packages/mnema` (`a92e09e`) detect user-level hooks in `aw-memory hooks status` (`installed (user-level)`) and `aw-memory setup --status` (`connected (user-level)`) for `claude`, `codex`, `cursor`, and `antigravity`.
- **Fixed:** `scripts/skill-nudge-hook.mjs` exits `0` immediately on empty or whitespace-only stdin (`{}` with `--antigravity`) without attempting `JSON.parse` or writing errors to `hook.log`; `aw-memory ai status` reports `Policy: auto_review.ai.provider auto (using defaults; no auto_review section).` instead of warning that hooks do not trigger auto-review; verified by `scripts/model-split.test.mjs`, `scripts/skill-nudge.test.mjs`, `scripts/hook-health.test.mjs`, and `scripts/mnema-bridge.test.mjs`, and documented in `website/docs/guides/claude-code.md`, `website/docs/reference/scripts.md`, `website/docs/project-memory/hooks-and-guard.md`, and `website/docs/project-memory/ai-providers.mdx`.
- **How to use:** nothing to run by hand beyond pulling and running the installer once; Sonnet sessions automatically cap and isolate Opus advisor calls, empty-stdin nudge calls and default `ai status` output stay quiet, `aw-skills doctor hooks` surfaces unguarded external `rtk` hooks as notices, and `aw-memory hooks status` / `setup --status` show `installed (user-level)` / `connected (user-level)` when user-level hooks are active.

## 2026-12-13: Promoted policy defaults, global upkeep registry/scheduler, and Claude CLI semver discovery (Claude Reference C4)

Previously, projects needed `aw-memory scaffold` to turn on `docs_access: warn` and `catch_up_hours: 36`, dated Claude model IDs in policy defaults risked going stale, `discoverCli('claude')` could pick an older `PATH` binary over a newer install or macOS Desktop bundle, `aw-memory schedule` created separate per-repo launchd/systemd/cron entries with no Windows support or pin/hook repair, and empty stores printed a generic placeholder. This milestone updates `packages/mnema` (PR #8 / `37971fe`) alongside the AW bridge (`scripts/lib/memory/`) and installers/uninstallers to promote those defaults, introduce a machine-wide project registry and single global nightly scheduler, rank `claude` binaries by semver, and emit `memory empty` for empty stores.

- **Added:** `aw-memory policy upgrade [--root <dir>] [--dry-run] [--json]` (`upgradePolicy` in `packages/mnema/lib/memory/policy.mjs`) adds missing top-level `context` (`docs_access: "warn"`), `upkeep` (`catch_up_hours: 36`), and `freshness` (`enabled: true`) sections to existing `.aw/memory/policy.yaml` files without overwriting existing settings, and `SessionStart` runs it fail-open; machine-level project registry `~/.aw-memory/projects.json` (`packages/mnema/lib/memory/projects.mjs` and `projectsRegistryPath` in `scripts/lib/memory/ai-config.mjs`, honoring `AW_HOME` / `MNEMA_HOME`), populated fail-open by `init` and `SessionStart` and pruned when project directories disappear; `aw-memory upkeep --all` (`runScheduledUpkeepAll`) iterating non-empty registered stores, running `ensureProjectSetup` (repairing missing or dangling `.git/aw-memory-bin` pins with `overwrite: false`, `.aw/memory/.gitignore`, `.gitattributes` `merge=aw-ledger`, git merge driver, and `post-commit` hook), and running background upkeep per project; Windows Task Scheduler (`AW Memory Upkeep` via `schtasks`) support in `aw-memory schedule` (`--scheduler launchd|systemd|cron|schtasks`, `--global`); automatic `schedule install --global` in `scripts/install-aw-unix.sh` and `scripts/install-aw-windows.ps1` and `schedule uninstall --global` in `scripts/uninstall-aw-unix.sh` and `scripts/uninstall-aw-windows.ps1`.
- **Changed:** `defaultPolicy()` promotes `context.docs_access: "warn"`, `upkeep.catch_up_hours: 36`, and `freshness.enabled: true` as baseline defaults; default Claude reviewer models (`auto_review.ai.model` and `escalation_model`) switch from dated IDs to stable `"haiku"` and `"opus"` aliases (mapped to `claude-haiku-4-5-20251001` and `claude-opus-4-6` for direct `anthropic` Messages API calls); `discoverCli('claude')` probes `--version` (`stdio: ['ignore', 'pipe', 'pipe']`, 2s timeout) across `PATH`/standard install candidates and macOS Desktop bundles and selects the highest semver (`PATH` order breaks ties); `aw-memory schedule` manages one global nightly scheduler per machine (`com.aw-memory.upkeep` in macOS `launchd`, `aw-memory-upkeep` `systemd` user timer or `# aw-memory-upkeep` `crontab` line on Linux, and `AW Memory Upkeep` on Windows) running `aw-memory upkeep --all --background` via `~/.aw-memory/schedule/upkeep.sh` (or `upkeep.cmd`) and logging to `~/.aw-memory/schedule/upkeep.log`; `aw-memory boot`, `boot --lite`, and `SessionStart` cards emit `memory empty` when the ledger has no records and `inbox.jsonl` is 0 bytes (with no stage, handoff, traps, or decisions).
- **Fixed:** Installing or uninstalling the schedule migrates any legacy per-repo entries (`com.aw-memory.upkeep.<id>`, `aw-memory-upkeep-<id>`, `# aw-memory-upkeep:<id>`, and `~/.aw-memory/schedule/<id>.sh`) into `~/.aw-memory/projects.json` (registering valid roots) and removes the legacy entries; documented in `website/docs/reference/memory-config.md`, `website/docs/project-memory/project-memory-maintenance.md`, `website/docs/project-memory/hooks-and-guard.md`, `website/docs/project-memory/ai-providers.mdx`, `website/docs/project-memory/troubleshooting.md`, `website/docs/getting-started/install.mdx`, `website/docs/getting-started/uninstall.mdx`, and `website/docs/reference/scripts.md`.
- **How to use:** nothing to run by hand beyond pulling and running the installer once; the installer configures the single global nightly upkeep job and migrates any legacy per-repo schedules automatically, `SessionStart` upgrades existing policies fail-open and registers active projects in `~/.aw-memory/projects.json`, and nightly upkeep repairs hooks/pins and maintains every non-empty store automatically.

## 2026-12-13: Linked-worktree main-store routing and branch provenance (Claude Reference C3)

Sessions opened in linked git worktrees (such as `.claude/worktrees/*`) previously skipped `stop`, `session-end`, `pre-compact`, and `post-commit` capture, refused `close-session` and `instructions`, and could let a git-tracked store copy inside the worktree shadow the main checkout's live store. This milestone updates `packages/mnema` (PR #7 / `3115471`) and the AW bridge so linked worktrees route all reads and writes to the main checkout's store with branch/worktree provenance, shadow any worktree store copy with a one-time session notice, and keep evidence and freshness checks working across unmerged branches and removed worktrees.

- **Added:** `origin_branch` and `origin_worktree` optional provenance fields on records, attempts, stage/handoff updates, and hook captures written from linked worktrees (backward-compatible with `project-memory.event.v1` and preserved across `review accept`); unmerged branch `B` items display `[branch: B] (branch only)` in boot and attempts cards and render plain once `B` merges into `HEAD`; `SessionStart` and `boot` emit a one-time-per-session shadow notice recorded in `cache/hook-state.json` when a linked worktree contains a tracked or untracked store copy.
- **Changed:** `packages/mnema` (`3115471`) routes all linked-worktree CLI commands and hooks (`stop`, `session-end`, `pre-compact`, `post-commit`, `close-session`, `instructions`) to the main checkout's store while evaluating file paths, git trees, and freshness checks against the worktree checkout or branch `B` (keeping submodules read-only against their superproject); `resolveStoreDir` and `resolveGitBoundaryRoot` in `scripts/lib/mnema-bridge.mjs` inspect the main checkout's store layout first for linked worktrees while keeping submodule superproject fallback and `AW_MEMORY_STORE_DIR` / `MNEMA_STORE_DIR` overrides intact.
- **Fixed:** A stale or git-tracked `.mnema` or `.aw/memory` copy inside a linked worktree can no longer override the main checkout's store layout or silently diverge from main's live memory; verified by `scripts/mnema-bridge.test.mjs` and `scripts/mnema-shim.test.mjs`, and documented in `website/docs/project-memory/hooks-and-guard.md`, `website/docs/reference/memory-config.md`, and `website/docs/reference/scripts.md`.
- **How to use:** nothing to run by hand; sessions in linked worktrees automatically read and write the main checkout's `.aw/memory/` store, show `[branch: <name>] (branch only)` on unmerged-branch items in boot cards, and surface a one-time notice if a stale store exists inside the worktree.

## 2026-12-13: Store detection, aw-memory card naming, and SessionStart matcher fix (Claude Reference C2)

Projects running under AW hooks could still print bare `mnema` commands in boot cards and hook messages, skip legacy `.mnema`-only repositories in `USER_GATE`, fail to match Claude Code `SessionStart` without a matcher-less entry, or risk duplicate `post-commit` candidates on repeated runs. This milestone updates `packages/mnema` (`62fb1d5`) and the AW bridge so cards and hooks speak `aw-memory`, `.mnema`-only repositories work seamlessly while `.aw/memory` keeps priority, Claude `SessionStart` omits `matcher`, and `~/.agents/bin/mnema` (`mnema.cmd` on Windows) delegates to `scripts/aw-memory.mjs`.

- **Added:** `resolveStoreDir({ argv, env, cwd })` in `scripts/lib/mnema-bridge.mjs` detects `.aw/memory` first and falls back to `.mnema` up to the `.git` boundary (including linked worktrees and submodule superprojects, or stopping before `homedir()` outside git) whenever neither `AW_MEMORY_STORE_DIR` nor `MNEMA_STORE_DIR` is explicitly set; `scripts/install-aw-unix.sh` and `scripts/install-aw-windows.ps1` now also write `~/.agents/bin/mnema` (`mnema.cmd` on Windows) delegating to `scripts/aw-memory.mjs` (and both uninstallers remove it).
- **Changed:** `mapEnvironment` in `scripts/lib/mnema-bridge.mjs` defaults `MNEMA_CLI_NAME` to `'aw-memory'` and passes `{ argv }` from `prepareMnema`, so `SessionStart` cards, `PreCompact`, `UserPromptSubmit` watchdog, and `PreToolUse` guard emit `aw-memory` commands; `USER_GATE` in `scripts/lib/memory/hook-install.mjs` passes when either `.aw/memory` or `.mnema` exists at the session directory, git toplevel, or main checkout.
- **Fixed:** `CLAUDE_ENTRIES` in `scripts/lib/memory/hook-install.mjs` changes Claude Code `SessionStart` matcher to `null` (omitting `matcher` on fresh install and removing legacy `matcher` values on re-run without emitting `matcher: null`); `packages/mnema` (`62fb1d5`) honors `MNEMA_CLI_NAME` across cards and hooks and skips `.aw/memory/`-only commits and duplicate `post-commit` runs without creating `ledger.duplicate_id`; verified by `scripts/mnema-bridge.test.mjs`, `scripts/mnema-shim.test.mjs`, and `scripts/installer-setup.test.mjs`, and documented in `website/docs/project-memory/hooks-and-guard.md`, `website/docs/reference/scripts.md`, `website/docs/reference/memory-config.md`, `website/docs/getting-started/install.mdx`, and `website/docs/getting-started/uninstall.mdx`.
- **How to use:** nothing to run by hand beyond pulling and running the installer once; existing `.aw/memory` and `.mnema` repositories automatically use `aw-memory` CLI naming, `SessionStart` fires without a matcher filter, and any `mnema` call resolves through `~/.agents/bin/mnema` to `scripts/aw-memory.mjs`.

## 2026-12-13: Claude auto-memory migration and installer consent prompt (C1)

Claude Code's private auto-memory kept a separate per-app note store invisible to Codex and Antigravity. This milestone bumps the `packages/mnema` submodule to include `import claude-auto`, adds an owner-decided consent prompt and flags to the installers so existing Claude auto-memory notes can be migrated into shared `.aw/memory/` stores, and surfaces a daily user-only hook-health notice when Claude auto-memory remains active. Note on `AGENTS.md` "No Manual Steps For Users": while AW normally limits setup to a one-time install with no ongoing prompts, disabling another tool's built-in memory and moving its notes requires explicit user consent via a `[Y/n]` prompt per install/update when `~/.claude` has auto-memory enabled (or `--claude-auto-memory off|keep` / `-ClaudeAutoMemory off|keep` for non-interactive runs).

- **Added:** `aw-memory import claude-auto [--claude-dir <dir>] [--dry-run] [--json]` in `packages/mnema` decodes Claude project slugs via session `.jsonl` `cwd` entries and filesystem walk, resolves linked git worktrees to their main checkout, redacts secrets, creates candidate records (`created_by: agent`, tags `claude-auto-memory` and `imported`), deduplicates via SHA-256 hashes in `.aw/memory/cache/claude-auto-ledger.json`, skips non-git or missing directories, and archives migrated folders to `memory.migrated-to-aw-<YYYY-MM-DD>/`; `detectClaudeAutoMemoryNotice` in `scripts/lib/hook-health.mjs` emits `claude_auto_memory_enabled` when `~/.claude` exists and `autoMemoryEnabled !== false`.
- **Changed:** `scripts/install-aw-unix.sh` (`--claude-auto-memory off|keep`) and `scripts/install-aw-windows.ps1` (`-ClaudeAutoMemory off|keep`) prompt `[Y/n]` interactively when `~/.claude` exists and `autoMemoryEnabled` is not `false` (defaulting to `keep` with a one-line notice when non-interactive without the flag); answering `off` sets `autoMemoryEnabled: false` and `autoDreamEnabled: false` in `~/.claude/settings.json` (tracked under `claudeAutoMemory` in `~/.claude/aw-added-settings.json` and restored or removed by `scripts/uninstall-aw-unix.sh` and `scripts/uninstall-aw-windows.ps1`), runs `aw-memory import claude-auto`, and archives migrated folders.
- **Improved:** `scripts/aw-health-hook.mjs` delivers the `claude_auto_memory_enabled` reminder as a once-per-24h user-only `SessionStart` notice (0 model tokens) across Claude, Codex, and Antigravity; covered by `scripts/installer-setup.test.mjs` and `scripts/hook-health.test.mjs`, and documented in `website/docs/getting-started/install.mdx`, `website/docs/guides/claude-code.md`, `website/docs/reference/memory-config.md`, and `website/docs/reference/scripts.md`.
- **How to use:** pull and run the installer (`bash scripts/install-aw-unix.sh` or `powershell -ExecutionPolicy Bypass -File .\scripts\install-aw-windows.ps1`); answer `Y` at the prompt (or pass `--claude-auto-memory off` / `-ClaudeAutoMemory off`) to disable Claude Code private auto-memory and import existing notes into `.aw/memory/` candidates, or answer `n` (`keep`) to leave it on and see a daily reminder until migrated.

## 2026-12-13: Reduce Claude autoCompactWindow to 300K and track AW-owned entries (S10)

Long Claude sessions with a `400,000`-token auto-compact window paid unnecessary per-turn cache-read overhead before compacting, while unrecorded installer defaults could not be distinguished from user settings on update or uninstall. The Unix and Windows installers now target `300,000` tokens for Opus, Sonnet, and Fable (`200,000` for Haiku), migrate unrecorded `400,000` defaults once, and track AW-owned values in `~/.claude/aw-added-settings.json` so user edits stay untouched and uninstall cleans up only unchanged AW entries.

- **Changed:** `MODEL_SETTINGS_JS` in `scripts/install-aw-unix.sh` and `$modelSettingsJs` in `scripts/install-aw-windows.ps1` set `300000` for `claude-opus-5-5`, `claude-sonnet-5-5`, and `claude-fable-5-2` (`200000` for `claude-haiku-5-5`), perform a one-time migration of unrecorded `400000` defaults to `300000` (moving corrupt `aw-added-settings.json` aside first without migrating), record AW-owned values under `modelSettings` in `~/.claude/aw-added-settings.json`, preserve custom values and post-install user edits or deletions, and keep re-runs byte-identical.
- **Improved:** `UNINSTALL_MODEL_SETTINGS_JS` in `scripts/uninstall-aw-unix.sh` and `$uninstallModelSettingsJs` in `scripts/uninstall-aw-windows.ps1` remove `autoCompactWindow` only when it matches the value recorded in `aw-added-settings.json`, prune empty `modelSettings` objects, preserve symlinked `settings.json` modes and other `aw-added-settings.json` keys, and delete `aw-added-settings.json` when empty; `parseAddedSettingsDoc` in `scripts/lib/health-hook-install.mjs` accepts optional plain-object `modelSettings`; covered by `scripts/installer-team.test.mjs` and `scripts/installer-setup.test.mjs` and documented in `website/docs/guides/claude-code.md`, `website/docs/getting-started/install.mdx`, `website/docs/getting-started/update.md`, `website/docs/getting-started/uninstall.mdx`, `website/docs/getting-started/team-setup.md`, and `website/docs/reference/scripts.md`.
- **How to use:** nothing to run by hand; pulling and running the installer updates unrecorded `400,000` windows to `300,000` automatically (visible in `~/.claude/settings.json` under `modelSettings` and in Claude Code's compaction threshold), while leaving any value you customized untouched.

## 2026-12-13: Isolate HOME during token-ab deterministic slice checks

`token-ab compare` previously passed `--yes` to `mnema init` inside its temporary S1 probe without isolating `HOME`, which caused Mnema's default setup step to register `mnema` MCP entries in user configs. Deterministic slice probes now run `mnema init` without `--yes` and isolate `HOME`, `USERPROFILE`, and `XDG_CONFIG_HOME` inside the temporary probe directory.

- **Fixed:** `runMnemaProbe` and deterministic slice probe environments in `scripts/token-ab.mjs` drop `--yes` on `mnema init` and isolate `HOME`/`USERPROFILE`/`XDG_CONFIG_HOME` in `tmpRoot`, preventing any writes to user-level `~/.codex/config.toml` or `~/.gemini/settings.json`; added a 12th test in `scripts/token-ab.test.mjs` (documented in `website/docs/reference/scripts.md`) verifying outer `HOME` stays untouched.
- **How to use:** nothing to run by hand; `token-ab compare` keeps user configs untouched automatically.

## 2026-12-13: Token optimization A/B harness and empirical verification (S9)

Token-optimization hooks across memory startup, guard deduplication, model-split routing, health caching, RTK filtering, 50 MB tail reading, and subagent wrap-up needed end-to-end empirical verification without leaking prompt text, mutating live repositories, leaving orphaned processes, or invoking `claude -p`. The new `scripts/token-ab.mjs` harness provides isolated headless A/B evaluation (`run`) and deterministic S1–S8 slice verification (`compare`), confirming `-16.72%` total tokens (`-33.3%` command calls) with zero counter-intuitive regressions.

- **Added:** `scripts/token-ab.mjs`, `scripts/fixtures/token-ab/tasks.json` (5 generic read-only tasks), and `scripts/token-ab.test.mjs` (11 tests), implementing `--driver stub|codex|agy`, hard policy rejection of `--driver claude` / `--judge claude` (exit code `2`), git-worktree output/runs-dir refusal, isolated scratch workdirs, `-pid` process-group teardown on pass/fail/timeout, seeded blind-judge scoring (`candidate-a`/`candidate-b`), `--max-budget-tokens` caps, and zero raw prompt or transcript output.
- **Verified:** `codex exec` headless A/B (`n=5`, `856,989` vs `1,029,010` total tokens, `4/5` pass rate in both arms) and deterministic `compare` probes across S1–S8 (`passed: true`, `counterIntuitiveFindings: []`), recorded in `website/docs/project-memory/design/token-optimization-ab-report.md` and linked from `website/sidebars.js`, `website/docs/reference/scripts.md`, and `website/docs/guides/token-usage.md`.
- **How to use:** nothing to run by hand; the workspace's installed hooks and limits are unchanged and verified by the suite, and contributors can inspect `website/docs/guides/token-usage.md` when re-running A/B or slice checks after future token changes.

## 2026-12-13: Subagent 80K wrap-up nudge in skill-nudge hook

Subagents that keep exploring past `80,000` tokens risk hitting turn limits without leaving a checkpoint. `skill-nudge-hook.mjs` now checks subagent transcript context usage when `agent_id` is present and injects a one-time `<=200`-character wrap-up reminder at `80,000` tokens, while keeping main-session routing behavior untouched.

- **Added:** `SUBAGENT_WRAPUP_THRESHOLD` (`80_000`), `SUBAGENT_WRAPUP_MAX_CHARS` (`200`), `SUBAGENT_WRAPUP_NUDGE`, `agentIdOf`, `subagentKey`, `subagentWrapupNudgeFor`, `resolveSubagentTranscriptPath`, and `readSubagentContextUsage` in `scripts/lib/skill-nudge.mjs`, reusing `packages/mnema/lib/memory/context-usage.mjs` (`CONTEXT_TAIL_BYTES`, `parseContextUsageTail`) with single-read `isSidechain: true` Claude subagent fallback and parent-transcript isolation.
- **Improved:** `scripts/skill-nudge-hook.mjs` makes `main()` async with fail-open exit `0`, stores per-subagent state in `subagent-*.json` (written only when triggered and before stdout), and emits the one-time wrap-up nudge on Claude `PostToolBatch` and Antigravity `PostInvocation` when `agent_id` is supplied; live Antigravity subagents omit `agent_id` on `PostToolUse`/`PostInvocation` (and `PreInvocation` skips wrapper-only subagent prompts), so they continue using the S7 `80K` brief ceiling fallback unless `agent_id` is supplied.
- **Improved:** `scripts/skill-nudge.test.mjs` adds 8 tests covering `<80K` silence, `>=80K` one-time wrap-up (`isSidechain: true` and sibling subagent paths), `agent_id` isolation, parent-transcript isolation, Claude payload routing with Antigravity field names, fail-open handling on missing/directory/corrupt transcripts and unwritable state dirs, and Antigravity `PostInvocation`/`PostToolUse`; docs updated in `website/docs/reference/scripts.md`, `website/docs/guides/claude-code.md`, `website/docs/concepts/skills-and-naming.md`, and `website/docs/contributing/validation-and-ci.md`.
- **How to use:** nothing to run by hand; after pulling and running the installer, Claude subagents (and Antigravity subagents when `agent_id` is present) automatically receive the one-time wrap-up checkpoint reminder at `80,000` tokens.

## 2026-12-13: Subagent orchestration v2, brief template, and S0-grounded agent maxTurns

Spawning a subagent costs ~13K input tokens on its first turn, and unbudgeted subagent runs risk reading too broadly, running past useful context, or hitting runaway turn loops. The `workspace:subagent-orchestration` skill (`aw-workspace-subagent-orchestration`) is tightened to stay compact, gains a copy-pasteable brief template sibling file, and adds explicit `maxTurns` caps to all four canonical subagents while keeping `CLAUDE.md` loaded for `implementer` and `advisor`.

- **Added:** `.aw_registry/workspace/skills/subagent-orchestration/references/brief-template.md` (mirrored byte-for-byte into `.agents/skills/aw-workspace-subagent-orchestration/references/brief-template.md` by `scripts/sync-skills.mjs`) covering goal and disjoint slice ownership, read budgets, the `80K` subagent context ceiling with early checkpoints, parallel tool-call batching, done-when commands, `<= 250`-word structured reports, and `aw-memory handoff --check`.
- **Improved:** `.aw_registry/workspace/skills/subagent-orchestration/SKILL.md` drops from `8,001` to `6,197` characters while adding the `~40K` direct-work threshold, read budgets, `80K` ceiling, parallel tool-call guidance, structured report contract, and S6 `200K` handoff rule.
- **Improved:** `.aw_registry/workspace/agents/{scout,runner,implementer,advisor}.md` declare `maxTurns` (`scout: 30`, `runner: 20`, `implementer: 150`, `advisor: 50`) while preserving full `CLAUDE.md` loading on `implementer` and `advisor`, verified by `scripts/global-instructions.test.mjs`, `scripts/generic-workspace.test.mjs`, and `scripts/aw-skills.test.mjs` and documented in `website/docs/contributing/edit-instructions.md` and `website/docs/guides/find-and-use-skills.md`.
- **How to use:** nothing to run by hand; after pulling and running the installer, Claude subagents automatically pick up their `maxTurns` limits and agents using `aw-workspace-subagent-orchestration` follow the ~40K threshold and `references/brief-template.md` automatically.

## 2026-12-13: Context-window watchdog (150K/200K), checked handoffs, and Antigravity PreInvocation turn-0 gating

Long sessions that grow past the practical context window risk losing in-flight state to compaction or truncation before a handoff is written, while Antigravity's `PreInvocation` hook fires on every model step inside a turn. The `packages/mnema` submodule moves to `bf796ff` to add a tail-only `UserPromptSubmit` context watchdog (`150K` warn / `200K` handoff prompt / completeness check), a standalone `aw-memory handoff --check` command, and turn-0 gating for Antigravity `PreInvocation`.

- **Added:** `aw-memory handoff --check` to verify without writing that the latest handoff includes all five required fields (`stage`, `open tasks`, `files touched`, `failing tests`, `next command`), exiting `0` when complete and `2` when missing or incomplete.
- **Added:** `context.watchdog` policy settings (`watchdog.enabled: true`, `watchdog.warn: 150000`, `watchdog.handoff: 200000`) and tail-only transcript token reading (`Claude`, `Codex`, and Antigravity `PLANNER_RESPONSE`), emitting one-time `<= 250`-character notices within a 3,000-character `composePromptContext` budget even when `context.docs_access` is `off`.
- **Improved:** `user-prompt-submit` gates Antigravity `PreInvocation` on `invocationNum === 0` (returning `{}` on `invocationNum > 0` mid-turn), covered by `scripts/mnema-shim.test.mjs` and documented in `website/docs/project-memory/hooks-and-guard.md`, `website/docs/project-memory/troubleshooting.md`, and `website/docs/reference/memory-config.md`.
- **How to use:** nothing to run by hand; after pulling and running the installer, `UserPromptSubmit` (and Antigravity `PreInvocation` on turn 0) automatically watches transcript context growth, warns at `150K` tokens, prompts for a 5-field handoff at `200K`, and checks completeness afterward.

## 2026-12-13: Conditional RTK PreToolUse wiring across Antigravity and Codex

Verbose shell command outputs bloat context across turns unless filtered before entering the transcript. When `rtk` is already installed on `PATH`, the workspace installers now wire fail-open `PreToolUse` command-rewrite hooks for Antigravity and Codex (and Claude only if no user `rtk` hook exists), while leaving existing user `rtk` hooks untouched and skipping a separate Claude `PostToolUse` `Bash` trimmer because `token-bench` showed `Bash` `tool_result` p95 at 9,259 chars (68,257 samples, well below the 20,000-char threshold).

- **Added:** `scripts/lib/rtk-wiring.mjs` and `scripts/rtk-wiring.test.mjs`, implementing `PATH` detection (`findRtkOnPath`), fail-open `PreToolUse` hook wrappers for Claude (`Bash`), Codex (`Bash`), and Antigravity (`run_command`, returning `{"decision":"allow"}` if `rtk` is unavailable), preservation of existing user `rtk` hooks (including `~/.gemini/config/plugins/rtk/hooks.json`), and clean `aw-added-settings.json` tracking (`aw-rtk`).
- **Improved:** `scripts/aw-skills.mjs` (`hooks install|uninstall|status --user --rtk`), `scripts/lib/hook-health.mjs` (`isAwOwnedCommand` awareness for `AW_RTK_HOOK`), `scripts/install-aw-unix.sh`, `scripts/uninstall-aw-unix.sh`, `scripts/install-aw-windows.ps1`, `scripts/uninstall-aw-windows.ps1`, `.github/workflows/validate.yml`, and `scripts/installer-setup.test.mjs`. OpenCode and Copilot remain untouched pending cross-app adapter support.
- **How to use:** nothing to run by hand; when `rtk` is on `PATH`, pulling and running the installer automatically adds `aw-rtk` to Antigravity and Codex `hooks.json` while leaving your existing Claude `rtk` setup untouched (Codex reviews the new hook in `/hooks`).

## 2026-12-13: Hook health doctor and zero-token SessionStart check

Silently broken hooks (missing scripts, outdated Python/Node interpreters, invalid JSON, or unknown event names) previously went unnoticed or surfaced only as scattered transcript errors. The workspace now includes `aw-skills doctor hooks` and a cached `SessionStart` health check that notifies the user once per day without adding any model input tokens.

- **Added:** `scripts/lib/hook-health.mjs` and `aw-skills doctor hooks [--project <dir>] [--json] [--fix-safe]` in `scripts/aw-skills.mjs` to check Claude Code, Codex, and Antigravity hook configs (plus Copilot and OpenCode JSON presence when present) and aggregate recent Claude `hook_non_blocking_error` counts without exposing prompt or stderr text; `--fix-safe` updates or disables only AW-owned entries and leaves user hooks untouched.
- **Added:** `scripts/aw-health-hook.mjs` and `scripts/lib/health-hook-install.mjs`, installed across Claude Code, Codex, and Antigravity via `aw-skills hooks install|uninstall|status --user --target <claude|codex|antigravity> --health` and tracked in `aw-added-settings.json`. Healthy warm cache checks (<24h) emit nothing (`{}` on Antigravity) and unhealthy runs emit a user-only notice (`<=300` chars, at most once per 24 hours) via `systemMessage` or Antigravity `metadata.user_markdown` with zero model tokens.
- **Improved:** `scripts/install-aw-unix.sh`, `scripts/uninstall-aw-unix.sh`, `scripts/install-aw-windows.ps1`, and `scripts/uninstall-aw-windows.ps1` install and cleanly remove the `--health` hook across all three harnesses, covered by `scripts/hook-health.test.mjs` (wired into `.github/workflows/validate.yml`), `scripts/installer-setup.test.mjs`, and updated docs (`website/docs/reference/scripts.md`, `website/docs/guides/{claude-code,codex,antigravity}.md`, `website/docs/project-memory/troubleshooting.md`, and `website/docs/contributing/validation-and-ci.md`).
- **How to use:** nothing to run by hand; after pulling and running the installer, `SessionStart` reads the 24-hour health cache silently when healthy and surfaces a short user-only notice once per day if a hook is broken (Codex reviews the new hook in `/hooks`). Run `aw-skills doctor hooks` anytime to inspect or `--fix-safe` to repair AW-owned entries.

## 2026-12-13: Peer-debated swarm orchestration skill (aw-workspace-swarm-orchestration)

Running a multi-agent swarm as an isolated hub-and-spoke ticket queue lets flawed constants, survivorship or truncation biases, and missing transitive dependencies pass unchallenged even when burning high quota. The new `workspace:swarm-orchestration` skill (`aw-workspace-swarm-orchestration`) establishes empirical-first measurement waves, a mandatory adversarial `red-team-critic`, peer-to-peer board debate before sign-off, worktree isolation, and pre-kill integration checks. [PR #30](https://github.com/AlphaArtrem/agentic-workspace/pull/30)

- **Added:** canonical skill `.aw_registry/workspace/skills/swarm-orchestration/SKILL.md` (`workspace:swarm-orchestration`, status `stable`), registry entry in `.aw_registry/registry.json`, and deterministic eval fixture/expected files in `.aw_registry/evals/fixtures/swarm-orchestration.json` and `.aw_registry/evals/expected/swarm-orchestration.json`.
- **How to use:** nothing to run by hand after updating; agents automatically match `aw-workspace-swarm-orchestration` when coordinating shared-board multi-agent swarms (alongside `aw-workspace-subagent-orchestration` for independent parallel slices), and it appears in the catalog under `plan`, `build`, and `review` phases.

## 2026-12-13: Skip model-split routing guide on resumed Claude Code sessions

Resuming an interactive Sonnet session already keeps the initial `SONNET_GUIDE` in conversation history, so re-injecting it on `SessionStart` with `source: 'resume'` duplicated 1,593 characters of context unnecessarily. The model-split hook now skips emitting the guide on `resume` while still injecting it on `startup`, `clear`, `compact`, or missing `source`.

- **Improved:** `scripts/model-split-hook.mjs` checks `input.source !== 'resume'` before emitting `SONNET_GUIDE` on `SessionStart`, preserving fail-open behavior on malformed stdin and all non-resume sources, with unit coverage in `scripts/model-split.test.mjs` and updated docs in `website/docs/guides/claude-code.md` and `website/docs/reference/scripts.md`.
- **How to use:** nothing to run; after pulling and running the installer, resumed interactive Sonnet sessions no longer receive a duplicate routing guide.

## 2026-12-13: SessionStart resume delta, 4,000-character memory budget, and one-time advisory guard notice

The `packages/mnema` submodule advances to `f38c73c` (Mnema PR #2) so resumed sessions avoid re-injecting unchanged memory cards, `SessionStart` memory context stays capped at 4,000 characters across all harnesses, and advisory `PreToolUse` warnings omit repeated cited-data notice boilerplate within a session.

- **Improved:** `sessionStartHook` hashes source-independent card inputs (`card_hash` in `.aw/memory/cache/hook-state.json`); on `resume` with an unchanged hash it emits an 89-character pointer line instead of repeating the card, while `startup`, `clear`, `compact`, or any memory change emits the full card.
- **Improved:** `MEMORY_CONTEXT_BUDGET` (`4000` chars) is enforced across Claude Code, Codex, Antigravity, and Cursor (`lite` and `full` boot modes, including any notice or post-compaction note), keeping at least 5,900 characters free under the 10,000-character harness limit.
- **Improved:** Advisory `preToolUseHook` outputs (Codex, Antigravity, Cursor) record `notice_shown` in hook-state and include the cited-data notice only on the first advisory output of a session.
- **Fixed:** Hook-state reads and writes in `SessionStart` and `PreToolUse` fail open on missing, corrupt, locked, or unwritable state files, and `clip()` accounts for the full truncation marker length.
- **How to use:** nothing to run; after pulling and running the installer, resumed sessions with unchanged project memory automatically receive the short pointer line and repeated advisory guard warnings omit the notice header.

## 2026-12-13: Token benchmark harness (token-bench)

To measure input-token, cache, hook, skill-listing, and compaction behaviour across coding agents without leaking prompt or message text, the workspace now includes a privacy-safe local benchmark CLI (`token-bench`) wired into the user shims.

- **Added:** `scripts/token-bench.mjs` (`report` and `--help`/`-h`) with modular readers and report builders for `claude`, `codex`, `antigravity` (probing `antigravity`, `antigravity-cli`, and `antigravity-ide` under `~/.gemini`), opt-in read-only `opencode` (`--app opencode`), and `copilot` (`not_measurable`), plus `restart_cap` compaction simulation (`150000`, `200000`, `300000`, `400000`, and `cap300kVs400k`), strict zero-text output, and git-repo `--out` refusal.
- **Added:** [Measure token usage](./guides/token-usage.md) guide, `website/docs/reference/scripts.md` documentation for `token-bench.mjs`, and fixture-backed unit tests in `scripts/token-bench.test.mjs`.
- **Improved:** `scripts/install-aw-unix.sh`, `scripts/install-aw-windows.ps1`, `scripts/uninstall-aw-unix.sh`, and `scripts/uninstall-aw-windows.ps1` now install and remove the `token-bench` command shim in `~/.agents/bin` alongside `aw-memory` and `aw-skills`, verified by `scripts/installer-setup.test.mjs`.
- **How to use:** nothing to run by hand; after pulling and running the installer, `token-bench` is installed in `~/.agents/bin` alongside `aw-memory` and `aw-skills`, and `token-bench report` prints a summary table and updates `~/.cache/aw-token-bench/latest.json` automatically.

## 2026-12-13: Bump Mnema engine and update AW bridge parity

The `packages/mnema` submodule moves to `a5bc92f` (from Mnema PR #1), adding native Cursor integration, expanded Codex hook events, local AI provider support, and MCP launch helpers. AW's bridge modules (`scripts/lib/mnema-bridge.mjs` and the six `AW_OWNED_MODULES` under `scripts/lib/memory/`: `hook-install.mjs`, `schedule.mjs`, `ai-config.mjs`, `keychain.mjs`, `mcp-install.mjs`, and `setup-detect.mjs`) export every symbol Mnema imports while keeping all `.aw/memory/` and `aw-memory` names.

- **Added:** `scripts/lib/memory/mcp-install.mjs` and `scripts/lib/memory/setup-detect.mjs` in `AW_OWNED_MODULES`, so `aw-memory setup` detects `.aw/memory/events.jsonl` and `mcpServers['aw-memory']` and writes MCP server entries (`aw-memory`), Copilot instructions, and `.aw-memory-backup` copies with zero `mnema` names.
- **Added:** Cursor target parity in `scripts/lib/memory/hook-install.mjs` (`HOOK_TARGETS` includes `cursor`, `CURSOR_HOOKS_PATH`, `CURSOR_MCP_PATH`, `CURSOR_RULE_PATH` = `.cursor/rules/aw-memory.mdc`, `cursorProjectCommand`, `cursorUserSettingsPath`, `mergeCursorSettings`, `removeCursorSettings`, `applyCursorExtras` using the `'aw-memory'` server key, `DEFAULT_MCP_BIN`, `mcpLaunchCommand`, `stableNodePath`, and `isMnemaHookCommand = isAwHookCommand`).
- **Added:** `updateUserConfig` (writing `~/.aw-memory/config.json` atomically with `.aw-memory-backup`), `agy-cli`, `lmstudio`, and `ollama` in `USER_AI_PROVIDERS`, and `ai.model` / `ai.agy_model` fields in `scripts/lib/memory/ai-config.mjs`.
- **Improved:** `scripts/lib/memory/hook-install.mjs` updates Codex project and user hooks (`PreCompact`, `SubagentStart`, `fork` startup matcher, and `Read|Grep|Glob|exec_command|shell|local_shell` guarding) and adds `extraArgs` on `hookCommand`. `scripts/mnema-bridge.test.mjs` expands from 10 to 17 tests covering the import contract, `setup cursor --dry-run`, `setup --status`/`--yes` isolation, scratch-store `boot --lite`/`search`/`doctor`, broken checkouts, `updateUserConfig`, `stableNodePath`/`mcpLaunchCommand`, and Cursor helpers. `website/docs/reference/memory-config.md` updates default policy values to match Mnema (`retrieval.adapters.embeddings.enabled: true`, `provider: "auto"`, `auto_review.trigger: ["session-end", "post-commit"]`, `auto_review.ai.provider: "auto"`).
- **Fixed:** broken-checkout handling in `scripts/lib/mnema-bridge.mjs`: `installModuleRedirect()` guards `realpathSync` in a `try/catch` and returns a boolean, so a checkout missing `packages/mnema/lib/memory` fails safely in `prepareMnema()` with the fix notice and hook-safe stdout instead of throwing.
- **How to use:** nothing to run; after pulling and running the installer, `aw-memory` uses the bumped Mnema engine automatically while keeping `.aw/memory/` stores, hooks, schedules, and `~/.aw-memory/config.json` unchanged.

## 2026-12-12: Frontend rule: themed dropdowns, not native select popups

A dark dashboard built with a native `<select>` showed a plain white list when opened. The browser and operating system draw that popup themselves, so `color-scheme` and option colours cannot fully restyle it (on macOS the open list stayed white). Agents now get a rule against it, and the design skill says how to build the replacement.

- **Added:** frontend rule `frontend/themed-select-popups` (MUST): "In themed web UIs, use token listboxes, not native `<select>` popups." Claude Code, Cursor and Antigravity load it with the other frontend rules for frontend files; Codex has it in its global `AGENTS.md`, so it is there in every session. The statement is one short line because the Codex global `AGENTS.md` is near its 7,000-byte cap (6,993 bytes with this rule).
- **Improved:** `platform-design:component-implementation-patterns` gains a guardrail with the full pattern: prefer the project's headless select primitive, keep the native control on touch or mobile layouts, and otherwise follow the WAI-ARIA select-only combobox (labelled trigger with `aria-expanded` and `aria-controls`, `role="listbox"` popup, `role="option"` items with `aria-selected` and a selection mark, arrow, Home/End, Enter/Space and type-ahead keys, close on Escape, Tab, selection or an outside click with focus back on the trigger).
- **How to use:** nothing to run. After the usual pull and installer run, the rule appears in the frontend rules agents load for matching files, and the design skill carries the how-to.

## 2026-12-11: AW memory on Mnema keeps AW's hooks, schedule, and user config

Running project memory through the Mnema submodule left four gaps for `.aw/memory` projects: `aw-memory setup` and `hooks install` wrote Mnema's hooks (gated on `.mnema`, so they never fired), Mnema's `.gitattributes` line, merge driver, pin, and shim; Mnema's runtime wrote the same files on every SessionStart and store write; `schedule` looked for `~/.mnema/schedule` and `com.mnema.upkeep.*` instead of the existing jobs; and an empty `packages/mnema` after a plain `git pull` turned memory off with no message. [PR #25](https://github.com/AlphaArtrem/agentic-workspace/pull/25)

- **Added:** `scripts/lib/mnema-bridge.mjs`, used by both shims. It maps `AW_MEMORY_*`, `AW_HOME`, and `AW_USER_SETTINGS` to Mnema's variables, keeps the store in `.aw/memory` and the shared lesson store in `<clone>/.aw/shared-memory`, and makes Mnema load AW's own `hook-install`, `schedule`, `ai-config`, and `keychain` modules (restored from before the extraction into `scripts/lib/memory/`). A `NODE_OPTIONS` preload carries the same redirect into Mnema's detached upkeep, freshness, and auto-review runs. Mnema's files are unchanged.
- **Added:** `scripts/mnema-bridge.test.mjs` (10 tests) and two installer tests.
- **Fixed:** `setup`, `hooks install`, and `schedule` through `aw-memory` write and find exactly what they did before: hooks gated on `.aw/memory`, `.aw/memory/*.jsonl merge=aw-ledger`, `.git/aw-memory-bin`, `.aw/bin/aw-memory`, `~/.aw-memory/schedule/<id>.sh`, `com.aw-memory.upkeep.<id>`, `~/.aw-memory/config.json`, and the `aw-memory` keychain service. Re-running updates in place and leaves other hooks alone.
- **Fixed:** with `packages/mnema` missing, `aw-memory` prints `git -C <clone> submodule update --init packages/mnema` instead of failing silently; hook calls still exit 0 and SessionStart tells the agent.
- **Improved:** both installers run `git submodule update --init packages/mnema` first, so pulling and re-running the installer also updates memory.
- **How to use:** nothing to do after the usual pull and installer run. Existing hooks and nightly jobs keep working; `aw-memory hooks status` names `.git/aw-memory-bin`, and `aw-memory schedule status` lists the existing `com.aw-memory.upkeep.*` jobs.

## 2026-12-09: Project memory extracted into standalone Mnema repository with native Cursor and Codex parity

The project memory engine previously embedded under `scripts/lib/memory/` is now extracted into a standalone package (`mnema`, `packages/mnema` submodule) so any repository can adopt it via `npx mnema init` without cloning this workspace, while existing `.aw/memory/` projects and workspace installers continue working unchanged through thin compatibility shims.

- **Added:** standalone `mnema` engine (`packages/mnema/`) with zero runtime dependencies, `package.json` (`mnema` and `mnema-mcp` binaries), interactive HTML walkthrough (`docs/walkthrough.html`), concise `mnema --help` front door (`--help --all` for full reference), and `mnema setup <claude|codex|cursor|antigravity|git|all>` command.
- **Added:** native Cursor support (`mnema setup cursor` / `--targets cursor`) wiring `.cursor/hooks.json` (`sessionStart`, `beforeShellExecution`, `preCompact`, `stop`), `.cursor/mcp.json`, and `.cursor/rules/mnema.mdc`, plus `~/.cursor/hooks.json` user-level hooks.
- **Improved:** project-level Codex parity in `.codex/hooks.json` (adding `PreCompact`, `SubagentStart`, `fork` startup matcher, and `exec_command`/`apply_patch` guarding), `MNEMA_STORE_DIR` store auto-discovery for `.aw/memory/` projects without `--root`, and retrieval currency multipliers (`open_question` and archived file/command inventory demotion plus `ai` reranker `top_n: 40`).
- **How to use:** nothing changes for `agentic-workspace` users — `scripts/aw-memory.mjs`, `scripts/aw-memory-mcp.mjs`, the installers, and existing `.aw/memory/` stores keep working transparently. Notice `packages/mnema/` as the submodule holding the standalone memory engine.

## 2026-12-07: Antigravity gets full workspace parity for skills, rules, subagents, and hooks

Google Antigravity (desktop app, `agy` CLI, IDE, and IDE extensions) previously saw workspace skills only inside this clone and lacked user-level instructions, path-scoped domain rules, custom subagent roles, project-memory hooks, and the orchestration routing nudge. Worse, `.agents/agents/*.md` held Claude Code frontmatter (`tools: Read, Grep...`, `model: haiku`), which Antigravity discovers at workspace priority ahead of `~/.gemini/config/agents/` and skips or hangs on because tool and model names differ. Both installers now wire Antigravity end to end while leaving Claude Code, Codex, and Cursor byte-identical. [PR #24](https://github.com/AlphaArtrem/agentic-workspace/pull/24)

- **Added:** [Antigravity setup guide](./guides/antigravity.md). `scripts/sync-instructions.mjs` now generates `.agents/global/GEMINI.md` (plain Markdown, capped at 4,300 bytes), brace-expanded glob rules in `.agents/antigravity-rules/aw-<domain>.md` (`trigger: glob`), and Antigravity-native custom subagents (`scout`, `runner`, `implementer`, `advisor`) in `.agents/agents/<name>.md` (`read_file`, `edit_file`, `write_file`, `run_command`, `manage_task`, `search_web`, `send_message`, mapped to `flash`/`inherit`/`pro`). Claude Code's verbatim subagent mirrors move to `.agents/claude-agents/<name>.md`.
- **Added:** [Antigravity memory hooks](./project-memory/hooks-and-guard.md#antigravity-hooks) (`aw-memory hooks install [--user] --targets antigravity`) for `~/.gemini/config/hooks.json` and `.agents/hooks.json` across `SessionStart`, `PreInvocation`, `PreToolUse`, `PostInvocation`, and `Stop`, including Antigravity `transcript.jsonl` capture, >64 MiB stream salvage, `<USER_REQUEST>` unwrapping, paired user+project startup deduplication, and untrusted-project user-hook isolation.
- **Added:** `aw-skills apply --user --target antigravity` (registers `<clone>/.agents/skills` in `~/.gemini/config/skills.json` without replacing `~/.gemini/config/skills/`), `aw-skills hooks install --user --target antigravity` (`PostToolUse` + `PostInvocation` orchestration nudge under `"aw-skill-nudge"`), and a committed `.agents/hooks.json` `docs-impact` Stop hook for this repository.
- **Improved:** cross-agent skill portability in `aw-workspace-skill-find`, `aw-workspace-subagent-orchestration`, `aw-workspace-project-memory-boot`, `aw-workspace-project-memory-scaffold`, and `aw-core-skills-developer` (removing the `${CLAUDE_SKILL_DIR}`-only assumption and conversation-private subagent scratch paths).
- **Fixed:** workspace subagent shadowing inside `agentic-workspace` (`.agents/agents/*.md` now carries valid Antigravity frontmatter while `~/.claude/agents/*.md` upgrades cleanly to `.agents/claude-agents/*.md` without `.aw-backup-` clutter).
- **How to use:** after pulling and running the installer, every Antigravity session loads the compact global instructions, path-scoped domain rules, all `aw-*` skills, the `scout`/`runner`/`implementer`/`advisor` subagents, project-memory hooks in memory repositories, and the big-task orchestration nudge automatically. Notice them in `/skills`, `/agents`, and `/hooks` in `agy` or **Customizations** in the Antigravity app.

## 2026-12-04: AW memory: quieter guard, smaller context cards, a store that stops growing, team sharing

A review of 10 recent real sessions across four projects found that most guard stops were false (3 of 4 hard stops in one 12-day session were prose inside a heredoc or a read-only search), that session cards were cut mid-word and mostly attempts text, and that one project's memory had grown to 244 MB. This release fixes those, and makes a cloned memory project work for a teammate with no extra steps.

- **Guard replay, measured:** 2,081 recorded Bash, Edit and Write calls from five sessions of one project, replayed through the hook against a copy of its store. Before: 12 stops and 212 warnings. After: 9 stops and 112 warnings; the median call went from 165 to 116 ms. The real live-action stop is kept, and 6 stops on text that was never executed are gone. 3 new stops are commands that write a test file and run it, where the test really calls `bash <deploy script> --send`; the guard stops them because it cannot know the script refuses the flag. The 5 that remain are the project's own policy.
- **Added:** [guard precision](./project-memory/hooks-and-guard.md#what-the-guard-reads-as-a-command): heredoc bodies and the data arguments of `grep`, `rg`, `pgrep`, `echo`, `printf` are no longer read as commands unless a shell runs them, written-then-run scripts are checked, stricter path tokens (`pump.fun`, `A/B` are not paths), and imported doc facts warn only on an exact path. Accepted trade-off: code inside `python` or `node` heredocs is not checked.
- **Added:** a [guard index](./project-memory/hooks-and-guard.md#the-guard-index) cache. A cold guard call on a 20,000-record synthetic store went from 642 ms to 279 ms.
- **Added:** [retention](./project-memory/project-memory-maintenance.md#retention): append-only supersession, a cold archive `events.archive.jsonl` for rejected and superseded records older than 30 days (never a record still linked), freshness compaction, pruning of backups and unused embeddings older than 14 days, a daily `retention` upkeep step, and `aw-memory retention [--dry-run]`. On a copy of a 12-day-old store, events plus freshness went from 41 MB to 23.5 MB with identical search and boot output.
- **Added:** [Set up a teammate](./getting-started/team-setup.md). A project's memory now carries a committed `.aw/memory/.gitignore` and a `.gitattributes` `merge=aw-ledger` line with a repo-local merge driver (`aw-memory merge-driver`) that merges ledgers record by record, set up on the next memory write and at session start. Hook commands find the CLI through `AW_MEMORY_BIN`, then the per-clone pin in the git directory, then `aw-memory` on `PATH`, then `~/.agents/bin/aw-memory`, so committed settings hold no machine path, and a missing CLI prints a visible notice at session start.
- **Added:** the installer sets a per-model `autoCompactWindow` (400,000 for Opus, Sonnet, Fable; 200,000 for Haiku) only when none is set.
- **Added:** per-command `--help`, one-line usage errors, tag normalisation to lowercase, and attempt fields shortened at a word boundary with a warning.
- **Improved:** [context cards](./project-memory/hooks-and-guard.md#what-runs-automatically): the startup context on this repository's store went from 7,923 to about 3,100 characters. Attempts get 1,500 characters (600 for subagents), focused on the current branch or task; cuts fall on word boundaries; a handoff older than the stage is marked; dates use local time; a one-line write syntax is added; resume and compact cards say they replace the earlier copy; a worktree session says capture is off; redaction no longer replaces file names and now also masks passphrase-like runs and AWS-style secret keys.
- **Improved:** hooks. Oversized input keeps the guard working, a guard failure is announced once per session, warnings are tracked per subagent, and the Stop hook reads only new transcript lines (later Stop hooks about 0.11 s instead of 1 to 2 s).
- **Added:** `aw-skills apply` lists seven bundled Claude Code skills name-only (`claude-api`, `dataviz`, `loop`, `plugin-authoring`, `run`, `schedule`, `workflow-authoring`), only where you have no entry for them; the skill listing went from 8,655 to 4,402 characters, about 1.3k tokens per session. It records what it added in `~/.claude/aw-added-settings.json`, and `apply --remove` (run by the uninstallers) deletes only entries still holding AW's value. `skillListingBudgetFraction` is not set: no single value protects the AW skills on both 200k and 1M windows. See [Skill tiers](./concepts/skills-and-naming.md#skill-tiers).
- **Improved:** the ledger merge driver leaves git's own conflict markers when it cannot merge, hooks and the driver run only the pinned CLI in the git directory and never a working-tree file, and redaction no longer masks file paths that merely look like AWS keys. Upgrade every teammate's clone together: an older CLI cannot read the new records.
- **Fixed:** Guard: very long commands are checked in full and in bounded time. Before, a 256 KiB single word took 34 s and a 1 MiB command timed out, so the call went through unchecked. Now a 1 MiB command takes about 0.15 s through the hook. Crafted inputs such as 5,000 chained `env` wrappers or deeply nested `bash -c` take about 0.1 s. A command too large or too nested to parse is checked against the policy patterns as raw text and asks for a human, so it never runs unchecked. Interpreter calls through an alias (`import subprocess as sp`, `x = os.system`) and Ruby `Open3` are now caught.
- **Fixed:** team-file setup never writes through a symlink or a hard-linked file. `.gitattributes`, `.aw/memory/.gitignore`, the pin and the git config are skipped with a `hook.log` warning, so a cloned project cannot redirect the write outside itself. Codex user hooks, which may run in a project you have not trusted, write no pin, team files or merge driver at all.
- **Fixed:** the Install, Update, and Uninstall pages no longer give a fixed count of installer links. The Claude Code guide said the installer never registers memory hooks and showed the wrong `CLAUDE.md` target.
- **How to use:** nothing to run. After the usual pull and installer run, sessions show the smaller card and list the seven bundled skills by name only (they still run when called or triggered), the guard stops less, and the store archives old records once a day. A teammate who clones a memory project gets the team files on the next memory write; notice them as `.aw/memory/.gitignore` and `.gitattributes` and commit them.

## 2026-12-04: Codex keeps AW project facts in AW memory

Codex's installed instructions now name Codex memory explicitly, so project facts and decisions have one home when that feature is enabled. [PR #21](https://github.com/AlphaArtrem/agentic-workspace/pull/21)

- **Improved** the project-memory guidance in Codex's global instructions and generated project instructions.
- **How to use** AW instructs Codex to keep project facts in AW. The installer respects your existing Codex memory settings.

## 2026-12-04: Codex captures AW memory before compaction

Codex now captures transcript evidence before it shrinks the conversation. Its compact lifecycle then reloads the memory card and recorded attempts. [PR #20](https://github.com/AlphaArtrem/agentic-workspace/pull/20)

- **Added** a gated Codex `PreCompact` hook for manual and automatic compaction.
- **How to use** after the new hook definition is reviewed in `/hooks`, AW captures before compaction and reloads recorded project context for the next model request. Keep recording significant results and decisions as the work happens. See [Codex Hooks](./project-memory/hooks-and-guard.md#codex-hooks).

## 2026-12-04: Codex memory hooks install once per user

Both workspace installers now register AW memory hooks for Codex sessions across memory projects. [PR #19](https://github.com/AlphaArtrem/agentic-workspace/pull/19)

- **Added** user-level boot, prompt, advisory guard, capture, and subagent hooks. The installers preserve other hooks, and the uninstallers remove the AW entries.
- **Improved** handling of `CODEX_HOME`. Codex hooks, instructions, and roles now land in the same configured directory.
- **Fixed** duplicate startup cards when the user hook and an existing AW project hook both run. Together they emit one card.
- **How to use** Codex asks you to review the AW definitions in `/hooks` when they are new or changed. After that, memory projects need no per-project setup. Supported installer authorization remains open work. See [Codex Hooks](./project-memory/hooks-and-guard.md#codex-hooks).

## 2026-12-04: Orchestration instructions work across agent harnesses

The workspace orchestration skill now describes how to assign work, wait, and follow up in Claude Code and Codex. [PR #17](https://github.com/AlphaArtrem/agentic-workspace/pull/17)

- **Improved** role selection and follow-up guidance for `scout`, `runner`, and `implementer`.
- **How to use** when the orchestration skill loads, agents use the delegation controls their harness provides. Automatic Codex skill loading and role selection still need headless measurements.

## 2026-12-04: Sonnet runs the main session, Opus advises on decisions

Easy turns (questions, status, summaries) no longer spend Opus tokens. Five rounds of blind A/B tests settled the setup: Sonnet runs the session, a hook asks Opus first on review and decision messages, and agents check memory facts in the code. Against an all-Opus session (35 sessions each over 7 scripted conversations, two blind judge passes) it scored −0.17 on easy turns and −0.15 on hard turns on a 5-point scale (both inside the −0.3 bar), fixed every planted bug, found every planted flaw, and cost 65% as much. The pre-registered target was 60%, so the saving is a third rather than two-fifths.

- **Added:** the `advisor` subagent (Opus, reads files and runs commands, never edits) returns a short decision packet: verdict, why, next steps, what would change it, and confidence.
- **Added:** `model-split-hook.mjs` and `aw-model-split.mjs`. In an interactive Sonnet session the hook adds a short routing guide at session start. On a message about a review, merge, patch, design, trade-offs, a recommendation or "should we", it runs Opus with read-and-search tools only and gives Sonnet its packet before Sonnet answers. Opus sessions, `claude -p` and Agent SDK runs, and the advisor's own run are skipped; cancelling a message stops its Opus run. The advisor runs with the same `claude` that started the session, so machines with only the desktop app get it too. See [Sonnet runs the session, Opus advises](./guides/claude-code.md#sonnet-runs-the-session-opus-advises).
- **Improved:** the global memory rule. Memory is checked first, then the fact is confirmed in the file memory names; code wins over memory and docs. Without the code check, Sonnet trailed Opus by 0.45 on easy turns. With it the gap was 0.17, and on a new held-out conversation (one memory fact deliberately stale) Sonnet matched Opus exactly. The tested rule did not say "code, not docs"; that wording was added after 3 of 5 answers on one turn took a stale value from a docs page. It is untested. New project scaffolds (`aw-memory scaffold`) write the same rule into a project's instruction file; projects scaffolded before keep their wording, and the global rule applies to them.
- **How to use:** after the update, `claude` starts on Sonnet unless you set a model yourself; in the desktop app pick Sonnet in the model menu. A review or decision message then takes about a minute longer and about $0.15 more while Opus is consulted; runs are logged in `~/.cache/aw-model-split/runs.jsonl`. `AW_MODEL_SPLIT=off` turns it off for a session, and choosing Opus as your model leaves everything as before. If you delete the `sonnet` model the installer set, updates leave it deleted. Words like "merge", "patch" and "diff" also trigger the advisor on routine requests such as fixing a merge conflict; this is the trigger set that was tested.

## 2026-12-04: Codex can spawn the installed workspace roles

Codex 0.173 could list symlinked roles and still report that the agent type was unavailable when spawning one. The installers now put regular role files where Codex loads them. [PR #16](https://github.com/AlphaArtrem/agentic-workspace/pull/16)

- **Fixed** — Updates replace the workspace's old role links with regular copies. The installer backs up custom files with matching names. Uninstall removes the workspace's generated copies and old links.
- **How to use** — After the update, a new Codex session can spawn `scout`, `runner`, and `implementer`.

## 2026-12-04: Codex gets the same scout, runner and implementer as Claude Code

The installer now gives Codex the three subagent roles Claude Code already had, on the Codex models that match their Claude tiers, so delegation works the same way in both without any setup.

- **Added:** `sync-instructions.mjs` writes `.agents/codex-agents/<name>.toml` from each canonical agent: same name, description, effort, and instructions, with the model mapped from the Claude tier (`haiku` to `gpt-6-luna`, `sonnet` and `opus` to `gpt-6.2-sol`, `fable` to `gpt-6.2-astra`). Both installers link each file into `~/.codex/agents/`, where Codex discovers roles; your own role files stay, and one with the same name is moved aside, not deleted. The uninstallers remove only these links. See [Subagents](./contributing/edit-instructions.md#subagents).
- **Added:** an optional `codexSandbox` frontmatter key sets a role's Codex sandbox; `scout` is `read-only`, while `runner` and `implementer` may write in the workspace, as they can in Claude Code.
- **Fixed:** the Windows installer now stops when a sync script fails instead of linking files that were never generated, and the generator reads agent files with Windows line endings. Both uninstallers now list backups they kept in `~/.claude/agents` and `~/.codex/agents` with the command to restore each.
- **Fixed:** the Scripts reference and the Install page gave the user-level `CLAUDE.md` cap as 4,000 bytes; it is 4,300.
- **How to use:** nothing; after the update a Codex session lists `scout`, `runner`, and `implementer` among its subagent roles. Codex spawns a role only when it decides to delegate; whether it does so unprompted is not yet measured.

## 2026-12-03: Users never have to run anything to get a change

The workspace now has a rule for every change, fix, update, and optimisation: a user who installed it once gets the benefit without running anything or editing settings. Recent releases still said "re-run `aw-memory hooks install --user`" or "run `aw-skills apply --user`"; those steps now belong in the installer.

- **Added:** a `## No Manual Steps For Users` section in this repository's agent instructions and in [Release procedure](./contributing/release-procedure.md#no-manual-steps-for-users). A change that needs something set up on a user's machine makes the installer do it, idempotently, with a test. **How to use** in a changelog entry now says what happens on its own, not a command.
- **Added:** [What goes where](./contributing/edit-instructions.md#what-goes-where) now covers guidance too long for the user-level file and facts about one project.
- **Improved:** the release procedure updates a branch with the latest `main` and reruns CI before merging. Earlier today two pull requests that each passed alone broke the installer together.
- **Improved:** [Update](./getting-started/update.md) no longer offers running the sync scripts alone, which skipped the skill listing and hooks that releases now rely on the installer to set up.
- **How to use:** nothing; agents working on this repository follow the rule from their next session. Still manual, and open work: updating itself (pull, then the installer), and Codex hooks, which install per project.

## 2026-12-03: A hook tells agents when a task has grown big enough to orchestrate

Agents now hear about `aw-workspace-subagent-orchestration` when a task is research-heavy or concentrated in a few files, not only when it is wide. The instruction rule alone missed these: in headless trials, research and deep prompts never loaded the skill (0 of 5), even after edits to 5 or 6 files.

- **Added:** a Claude Code `PostToolBatch` hook, installed by the installers and managed with `node scripts/aw-skills.mjs hooks install|uninstall|status --user`. Per prompt in the main session, it counts reads and searches before the first edit, files edited and lines changed. The first time a task reaches 12 reads and searches before its first edit, 6 edited files, or about 200 changed lines, it adds one line (about 45 tokens) telling the agent to load the skill and run its fit check, or to say why the task does not need it. See [Routing nudge for big tasks](./concepts/skills-and-naming.md#routing-nudge-for-big-tasks).
- **Improved:** the skill's fit check and the global Skills line now name three triggers: research first, more than five files, or about 200+ lines even in one file. Questions, summaries and small edits are still done directly.
- **Cost, measured:** on every batch where it does not fire, the hook prints nothing, so it adds no tokens. It stayed silent in all 3 question, summary and small-edit trials; those cost $0.12 to $0.13 each, the same as earlier runs without the hook ($0.12 to $0.13). When it fires it adds the one line once per prompt. Each batch takes 25 ms (p50, 26 ms p95, n=100), so about half a second for a 20-batch prompt.
- **Effect, measured** (headless Opus, one run each, 7 runs, $1.87): the injected line reaches the agent; a canary test confirmed it. In one research run the hook fired at the first edit, and the agent ran the fit check and declined in one line: "the change is a one-line filter plus a test", which was correct for a 43-line change. In a deep run it fired near the end, at 211 lines and 6 files. Wide and deep can only fire once work is under way. One research run made 9 reads and searches before editing, so nothing fired. An earlier version counted only Read calls and missed a run that researched with 13 greps and reads; searches now count too.
- **How to use:** pull and rerun the installer, or run `node scripts/aw-skills.mjs hooks install --user`. Set `AW_SKILLS_NUDGE=off` to silence it.

## 2026-12-03: Fix: the installer failed after two instruction changes merged together

Pull requests #10 and #11 each kept the user-level `CLAUDE.md` under its 4,300-byte limit, but together they made it 4,345 bytes, so `sync-instructions.mjs`, the installer and CI on `main` failed.

- **Fixed:** the Skills line in `global.md` drops filler ("before acting", and a clause saying how the skill list is shown, which the list itself shows). The routing rule and its exclusions are unchanged. The file is 4,293 bytes.
- **How to use:** nothing; the next update installs cleanly.

## 2026-12-03: A standard release procedure, and a clear split between the two agent memories

Every tested change now follows one written procedure: it reaches GitHub through a reviewed pull request, is installed on the maintainer's machine, and gets a changelog entry in a fixed format. This was being asked for by hand on every change.

- **Added:** [Release procedure](./contributing/release-procedure.md), and a matching `## Releasing A Change` section in this repository's agent instructions, so agents follow it unasked: worktree branch, tests and docs, validation, pull request, independent review, merge on green checks, `git pull --ff-only` and the installer in the main checkout, then `aw-memory stage`. A project pinned to its own checkout moves only on its owner's yes.
- **Added:** a changelog entry format with **Added**, **Improved**, **Fixed**, **Removed**, and **How to use** labels.
- **Improved:** the user-level instructions now say where project facts belong: in AW project memory, not in Claude Code's auto memory, which keeps only how the user wants agents to work. Two stores holding the same fact can drift apart; on the maintainer's machine 5 of 11 auto-memory notes were project facts and have moved.
- **How to use:** pull, then run `bash scripts/install-aw-unix.sh` (or the Windows installer) and start a new session. If your Claude Code auto memory holds project facts for a project with AW memory, record them with `aw-memory record` and remove them from the auto-memory folder.

## 2026-12-03: CI fails when skill search stops finding the right skill

- **CI now runs `node --test scripts/aw-skills.test.mjs scripts/global-instructions.test.mjs`.** Before, neither file ran in **Validate Workspace**, so when two new skills pushed the routing eval's top-3 recall from 21/26 to 19/26 (below its 0.8 bar) nothing failed and nobody noticed until a later commit restored it. The routing eval checks that natural prompts in `scripts/fixtures/skill-routing.json` find their expected skill in the top 3 of `aw-skills find`. The two files take about 2 seconds and need the generated mirror, which CI builds earlier in the job. Every other `scripts/*.test.mjs` file already ran in CI.
- **The validation lists name the new step**: the workspace instructions, [Validation and CI](./contributing/validation-and-ci.md), step 8 of [Add a skill](./contributing/add-a-skill.md), [Edit instructions](./contributing/edit-instructions.md), and the Validate step of `aw-core-skills-developer`. Search behaviour is unchanged.

## 2026-12-03: Agents pick subagent orchestration on their own for multi-slice work

- **`aw-workspace-subagent-orchestration` is now a `core` skill with a concrete routing rule.** Before, Claude Code listed it by name only and nothing said when to use it, so agents never chose it. Its description and `global.md` now say to load it before editing more than five files, or when work splits into independent slices, and not for questions, summaries, or small edits. The skill opens with the same fit check, so a small task it is loaded for is done directly. A vaguer rule ("work that splits into independent slices") changed nothing: the agent explored, decided to do the work itself, and edited about 10 files.
- **Measured in headless Claude Code runs on a scratch copy of this repo** (Opus, read-only shell commands allowed, 10 to 20 turns): a change to about 10 scripts loaded the skill in 2 of 2 runs, before its first edit; a new export command with tests, docs, and changelog did not (0 of 2), and in the run that finished it edited 6 files directly; three questions and summaries never loaded it (0 of 3 per round, in every round). Before the change, no prompt loaded it. Small sample: borderline tasks near five files can go either way.
- **Skill search finds the right skill again.** The routing eval in `scripts/aw-skills.test.mjs` had dropped from 21/26 to 19/26 (below its 0.8 bar) as the two newest skills started winning an end-to-end test query and a docs-folder query. `aw-sdet-testing-e2e` and `aw-workspace-project-docs-scaffold` now name those situations in their descriptions, and recall is back to 21/26.
- **To pick it up, run `node scripts/aw-skills.mjs apply --user`** after pulling, so your Claude Code listing shows the skill in full; new sessions read the updated global instructions.

## 2026-12-03: Background runs have a hard stop, and tests must not leave processes behind

- **A detached `--background` run can no longer run forever.** Upkeep, auto-review and freshness runs check their time box between steps, so a step waiting on a child that never exits (a hung `git` that ignores SIGTERM, for example) kept the run and the child alive with nothing left to stop them. A hard stop now kills the run and every process it started after `AW_MEMORY_BACKGROUND_MAX_S` seconds (default 7200, above any policy budget) and writes an `error` line to `hook.log`. A healthy run never reaches it.
- **New rule `qa/no-orphan-processes` (MUST).** Tests and harnesses stop every process they start on every exit path, make detached children exit on their own, and match working directories by resolved path before deleting them. It comes from 240 orphaned processes left by an A/B test harness whose cleanup ran only when its test passed, and from trial cleanup that looked under `/tmp` while macOS reports `/private/tmp`.

## 2026-12-03: The session card teaches two more compaction habits

- **After a compaction the card asks the agent to check the summary's record ids.** The summariser can cite an id that does not exist, so the agent runs `aw-memory show <id>` on one or two and records again any item whose id is missing. Before this, a session had to be told this in a pasted prompt.
- **Every card's record line now says to save before a manual `/compact`.** The pre-compact hook still captures what the transcript shows; saving first lets the summary's "Not yet in memory" list honestly say none.

## 2026-12-02: Memory is saved before Claude Code compacts the conversation

- **A new `pre-compact` hook captures the session and briefs the summariser.** Claude Code runs it as `PreCompact` (manual and auto). It does what `session-end` does (transcript candidates, background auto-review), then prints instructions that Claude Code adds to the compaction prompt: keep every test result with its numbers and verdict, decisions and why, and running work, and end with a "Not yet in memory" section. The hook always exits 0, since exit 2 would block compaction, and prints the instructions even when capture is skipped or fails. `aw-memory hooks install` (project and `--user`) adds the entry; Codex has no such event and is unchanged. Reinstall to pick it up.
- **User-level hooks now run in linked worktrees of a memory project.** The shell check also looks at the main checkout's `.aw/memory`, so subagent and desktop-app worktree sessions get the session card and the summariser instructions. Re-run `aw-memory hooks install --user`.
- **The session card nudges recording.** A project with no attempts yet now ends its card with the `aw-memory attempt` command (it used to show the longer "Trial and error" hint), and after a compaction the card tells the agent to record the summary's "Not yet in memory" items first.

## 2026-12-02: The attempts card narrows lines before it drops attempts

- **Review fixes.** Full boot mode now fits the attempts card in what is left of the 10,000-character hook limit; redaction judges long tokens per segment, so `--ref` paths, git SHAs and model names survive while secrets stay masked; an untracked store in a linked worktree no longer hides the main checkout's memory (a warning names it); `handoff --stdin` and `--file` count as writes for the bare-repository refusal.
- **The card is 6,500 characters and clipped lines keep their results.** A second probe recorded 25-27 attempts in one thread: at 3,000 characters even 130-character lines overflowed, and each line was only the start of the idea, so no result numbers survived. A clipped line now keeps at most 45% of its width (40 characters minimum) for the idea and gives the rest to the result. The boot card (1,800) plus the attempts card stays under the 10,000-character hook limit, pinned by a test. The overflow line now reads `+N older not shown — run aw-memory attempt --thread <t> before re-testing any idea`.

- **After compaction an agent no longer loses the oldest attempts behind a `+N more` line.** In a probe, 18 attempts with 300-500 character results showed only the newest 6 in full, the agent never ran the listed command, and it called the oldest ideas "never tested". The 3,000-character card now clips lines at the widest of 400, 240, 170 or 130 characters at which every active attempt fits, and drops attempts (lowest priority first) only when 130 is still too wide.

## 2026-11-23: Review only recent candidates (review auto --since)

- `aw-memory review auto --since <iso|24h|7d>` puts only candidates created at or after that time in the run's queue, so after a baseline cut the AI review budget goes to recent work. Older candidates (and ones with no readable `created_at`) stay in the inbox untouched: not decided, not marked.

## 2026-11-23: Baseline cut for an old review backlog

- `aw-memory review triage --before <iso>` rejects unreviewed and auto-escalated candidates created before the cut as superseded by the reviewed baseline, with a `--dry-run` preview. It keeps trap, invariant, decision and operator-action candidates with no accepted near-duplicate (`--keep-types` changes the list); accepted records are never touched.
- The near-duplicate check is the embeddings check auto-review uses, with no model calls and a lexical fallback. There is no un-reject: back up `.aw/memory` before a real run.

## 2026-11-22: A change row dates only the fields it changes (Phase 41.1d)

- A change row that named a section entity used to date every value naming that entity ("Anglio target 30% → 40%" dated the still-true "Anglio ticket 0.20 SOL"). Now the section's table columns (header words and words in each column's cells) name fields; when both the row and the value's statement name fields and share none, the entity alone no longer touches the value.
- When either side names no field, or the row retires, removes, renames, replaces, drains, pauses, swaps or drops the entity, the old entity-level touch applies. Label, identifier and config-key rules are unchanged. Rules version 45. Values the old rule already dated stay dated until re-proposed.

## 2026-11-22: Search caches stay small and a slow model check no longer delays ranking

- The lexical store drops rows for text no record has any more once they outnumber the rows in use (and there are at least 1,000). Every live record is marked in use first, so a narrow search never evicts rows a broader one needs.
- Ranking waits at most 50 ms for adapter prefetches, including the embeddings provider check. A slow or unreachable provider no longer holds back lexical scoring; its adapter starts its own search once its prefetch settles.

## 2026-11-21: Cheaper lexical scoring per candidate (Phase 42.10)

- Lexical scoring counts only the query's terms and looks up only the query's adjacent pairs while scanning each candidate's tokens, instead of building a count Map and a pair Set for every statement part; stored documents compare token ids rather than rebuilding strings. Scores and ranking are bit-identical, guarded by golden tests. On a copy of a live store `search` went from 0.59 s to 0.53 s (median of 27, warm caches) with identical top-10 results on 133 rankings; golden tests hold every score to the last bit.

## 2026-11-21: Loaded records are cached between runs (Phase 42.9)

- An unchanged store now loads its annotated records from `cache/corpus-records.bin` and `cache/ledger-records.bin` instead of re-reading and re-annotating the JSONL; the cache is keyed by the ledger-file fingerprint and the memory source code, ignored when corrupt, and switched off with `AW_MEMORY_RECORDS_SNAPSHOT=off`. On a copy of a live store `search` went from 0.86 s to 0.68 s and `tool find` from 0.59 s to 0.38 s (medians, machine under load), with identical top-10 results on 133 rankings; the cache costs 38 MB of disk.

## 2026-11-21: Embeddings request starts before lexical scoring (Phase 42.8)

- Retrieval adapters may define `prefetch(query, context)`; the embeddings adapter uses it to start the query embedding and the vector store read before the lexical ranking blocks the event loop, and the store is read once per process even when two callers ask at the same time. Results are unchanged. On a copy of a live store `search` went from 0.73 s to 0.67 s (median of 21) with identical top-10 results on 133 rankings.

## 2026-11-21: Persistent lexical document store (Phase 42.7)

- **A disposable on-disk cache of tokenized documents** (`lexical-store.mjs`, `cache/lexical-store.bin`): token-id sequences and ranges per document, keyed by a hash of its text, invalidated by a caller version and sequence count, written under a cache lock and skipped when another process wrote first. Nothing reads it yet; the next slice wires search to it.
- **Search, boot `--task`, and `tool find` now load documents from it** with identical answers (same ids, order, and scores): stored documents are served as a view the scorer cannot tell from a built one, corpus statistics come from token ids, new documents are persisted after ranking, and `AW_MEMORY_LEXICAL_STORE=off` turns it off. On a copy of a live store (6,353 documents, a 5.4 MB store) `search` went from 1.46 s to 0.87 s and `boot --task` from 1.56 s to 0.97 s (medians, store off vs on, machine under heavy load), with identical top-10 results on 133 rankings.

## 2026-11-21: Search does less work per call (Phase 42.6)

- **`search`, `boot --task` and `tool find` return the same answers with less work.** Each distinct word is tokenized once per process, phrase pairs and statement parts are built only for records that hold a query term, the corpus-only lexical ranking is skipped when the FTS5 index is off, the built-in lexical and embeddings adapters read the records without a copy and run concurrently, embedding rows are decoded on first use, and sort keys are built once per record. On a copy of a live store `search` went from 1.75 s to 1.10 s (median of 21, machine under load) and `boot --task` from 1.81 s to 1.21 s, with identical top-10 results on 133 rankings.

## 2026-11-21: Subagent orchestration hands test runs to cheaper models

- **The orchestrator designs and judges tests; cheaper runners execute them.** `aw-workspace-subagent-orchestration` gained a "Test roles" table: the smallest model runs the test suite, a mid-tier model walks web or mobile apps and runs proofs of concept against external services, and the orchestrator decides whether a dependency is good enough and diagnoses unexplained failures. Before any run, the plan states measurable pass criteria; runners return evidence (logs, screenshots, raw data, commands) rather than a verdict, stop when a result falls outside the criteria, and never see hidden ground truth.

## 2026-11-21: The installability smoke test leaves the desktop app's synced skills out

- **`installability-smoke-test.mjs` no longer copies `.agents/skills/synced/`.** When a home skills folder links to this clone's mirror, the Claude desktop app syncs its own skills into `synced/`, and the smoke test copied and link-checked them, failing with broken links in files the workspace does not own. Folders listed as owned by another tool are now left out of the copied install, as `sync-skills` and its `--check` already did. New tests cover both: the smoke test ignores a broken link under `synced/`, and `sync-skills` keeps a synced skill when it regenerates the mirror.

## 2026-11-21: Subagent orchestration skill

- **New skill `workspace:subagent-orchestration`** (`aw-workspace-subagent-orchestration`, experimental). It runs large changes as rounds:
  - the strongest model plans;
  - about three parallel subagents implement slices that own disjoint files;
  - each landing slice is gated on its diff and tests;
  - an independent reviewer's findings are reproduced, then fixed by the same agents;
  - the orchestrator runs an A/B test on scratch copies.
- **Limits it sets.** It caps concurrent agents and checks free disk and memory before each launch. Slices are sized so they are worth an agent but don't compact its context. A plan file with a resume point survives session restarts.

## 2026-11-21: Skills Developer covers adding a skill end to end

- **`aw-core-skills-developer` now runs the whole add-a-skill path.** It covers search, write, register, eval, regenerate, a discovery check with `aw-skills find`, the local install, docs and changelog, validation, and publishing, and it has its own eval. Its description now uses the words people type, so `aw-skills find "add a new skill to the workspace"` ranks it first (it was fourth).
- **[Add a skill](./contributing/add-a-skill.md) gained the matching steps.** New sections cover making a skill discoverable, updating your local install (`node scripts/aw-skills.mjs apply --user`, then a new session), and docs, changelog, and publishing; the validation list now matches the workspace's required checks.

## 2026-11-21: Attempts survive context compaction

- **`aw-memory attempt` records each idea tested and its verdict** (`running`, `disproved`, `confirmed`, `inconclusive`) in a named thread. A record is accepted at once and is latest-wins per thread and idea. In a live speed-tuning project, 26 compactions over 30 days produced summaries of about 15,000 characters each, organized around files changed and deploys. Across six successive summaries of one session, at most one line recorded a negative result, so later turns suggested re-testing ideas that were already disproved.
- **The session-start hook adds an attempts card** after the session card, on startup, resume, `/clear` and `/compact`, rebuilt from the records each time and capped at 3,000 characters. It is headed as agent-recorded and unreviewed, and ordered fresh running, ruled out, stale running (no update for 12 hours), confirmed, inconclusive, so a forgotten `running` record cannot hide ruled-out ideas. Dates carry the year, lines hold 400 characters, and threads idle past 30 days keep a one-line summary. With no recent attempts, a single line names the command. It sits outside the session card's 1,800-character cap. Under the cap, whole threads collapse to one-line summaries (five at most, then `+N more threads`). Subagents get a 700-character version listing ruled-out ideas, and a warning when the ledger is unreadable.
- **Records are safer to trust.** Idea identity is hashed before redaction, so two ideas that differ only in a redacted value (two wallet addresses) stay separate and show as `[redacted:<hash>]` (only opaque 24+ character tokens; pattern secrets are plain `[redacted]`). Re-recording keeps the earlier `--result` and `--ref` while the verdict is unchanged, a changed verdict needs a new `--result` and the statement keeps the three most recent earlier entries (`+N older`), findings require `--result`, and records are `medium` confidence tagged `agent-recorded`. Writes warn on stderr about similar attempts, a new thread name and an existing result record.
- **Attempts stay out of the boot briefing and the generated projections** (a disproved "fee is set to 0" no longer shows as current state) but remain in `search`, labelled `agent-recorded`.
- **The CLI no longer starts a second memory store.** The CLI and the hooks share one resolver. Without `--root` the nearest store (`.aw/memory` with `events.jsonl` or `policy.yaml`) wins up to the git toplevel, with a stderr notice when the toplevel also has memory. Otherwise a submodule uses its superproject's store and a linked worktree its main checkout's; outside git it walks up to the nearest store, stopping before `$HOME`. In a worktree or submodule without its own store only `close-session` and `instructions` are refused, since they capture changes the main checkout does not have yet; everything else runs against the main store with a notice. Writes in a bare-repo worktree are refused with a message naming `--root`. A session whose ledger fails validation now says so instead of starting with no memory.
- **Seed phrases and key bytes are redacted in new text** at every entry point (record, append, import, close-session, hook captures, review accept/edit/merge/supersede, amend, share propose), with a stderr warning, and masked in text sent to AI providers and embedding services. A phrase is 12 or more BIP39 words in plain lowercase, or exactly 12, 15, 18, 21 or 24 in separated, numbered, comma, hyphen, dot, underscore, JSON-array or Title Case forms; key bytes are exactly 32 or 64 values 0-255 in brackets or after a key label. They are never rejected and never make an already stored record fail validation.
- Stage, handoff and attempt writes now share one latest-wins write path (`latest-wins.mjs`).

## 2026-11-14: Older records citing a stale section are dated when a later change touches them (Phase 41.1c)

- **A record that cites a stale trusted section without a trusted mark now gets the carry-forward test.** Records accepted before the section was trusted kept no date, so a value a later change row replaced was still served as current. On a live project the AI-judged switch test found one: "roster — 11 wallets since 2026-10-02 … the kept 7 were funded", answered as current after a 10-09 row retired two of them. Such records are now dated by the stamp when a later applied row names their label, a config key, or a section entity they mention; untouched ones stay current. Rules version 44.

## 2026-11-14: Embeddings stored at half precision (Phase 42.5)

- **The embeddings cache keeps vectors as 16-bit floats, half the size.** Scores stay within 1e-3 of 32-bit floats and rankings were unchanged; existing caches are read as before and converted by the next `aw-memory embeddings warm` or rewrite. On a copy of a live store after the full upgrade the cache went from 46 MB to 24 MB and the whole store from 81 MB to 59 MB (207 MB at the start of this work), with identical search answers.

## 2026-11-14: A change log's kind column decides what took effect

- **In a change table, the short cell after the date is the row's status.** An `OPS | Weekly live read started` row no longer counts as an applied change because its prose says "live"; `APPLIED, then CRASHED` and `APPLIED (recovery)` still do. Found on a live project, where a read-only `OPS` row had been treated as a change, making its trusted section stale and marking unrelated values as touched.

## 2026-11-14: Bold-led sentences are their own facts (Phase 41.4)

- **A sentence that opens with a bold label inside a paragraph (`**Label**: …`, `**Label.** …`, `**Label** — …`) is now read on its own.** Before, sentence splitting did not break after a period followed by `**`, so a bold-led rule was merged into the sentence before it and cited the wrong lines. The fact is typed by the existing wording rules; a sentence they do not type still yields no fact. Rules version 43: docs are re-read once by rules only.

## 2026-11-14: The SQLite search index is off by default (Phase 42.4)

- **Search no longer builds or queries `cache/memory.sqlite` unless `retrieval.lexical_index` is true.** The index was a cross-check that never changed an answer: search always returned its in-memory ranking. On a copy of a live store the file was 38 MB (most of it the full JSON of every record), and dropping the rebuild check and second ranking took search from 1.8 s to 1.4 s with identical answers. Upkeep and `aw-memory maintenance` delete an unused index file once; `aw-memory index rebuild` still builds it on demand.

## 2026-11-14: Backlog triage and quieter background review (Phase 43.4)

- **`aw-memory review triage` makes every machine decision over the whole inbox, with no AI and no limit.** It rejects candidates that cite only `archive` or `transient` docs (those are never reviewed as facts), rejects those whose quote is gone, and merges exact duplicates of accepted memory. Upkeep runs it first. On a copy of a live store it closed 631 of 3,925 candidates (583 cited archive reports).
- **Hooks stop starting background reviews that cannot decide anything.** A post-commit or session-end trigger is skipped, with the reason in `hook.log`, when nothing changed since the last run, when the AI provider is still down and nothing else changed, or within `auto_review.min_interval_minutes` (default 10) of the last run. Before, a live project started a two-minute run after every commit and session end for a day while its AI provider was failing, and each decided nothing. A run during an outage makes only machine decisions and does not re-warm embeddings when it changed nothing.

## 2026-11-14: A smaller session card and one-line search results (Phase 43.1, 43.2)

- **The session card is about half the size.** It names the `aw-memory` command once, keeps the stage, the handoff's first three next steps, one line of commands, any stale live-state warning, and a single status line (doc coverage with archive and transient docs counted apart, candidates, items that need you, possibly stale). On a copy of a live project: 3,311 → 1,752 characters (about 830 → 440 tokens), injected at every session start.
- **Search prints one line per result**, with its labels (as-of date, archive, possibly stale, disputed) and a `details: aw-memory show <id>` footer; the coverage-gap note is one line. 5 results on the same project: 3,405 → 1,322 characters. `--full` (CLI) and `full: true` (MCP `aw_memory_search`) print the previous format; `--json` is unchanged.
- **Archive and transient docs no longer count as "not imported"** in coverage; they are reported as searchable dated chunks or skipped.

## 2026-11-13: Hooks and search stop re-validating unchanged memory (Phase 42.3)

- **A validated snapshot lets every process skip checks the last one already made.** After a clean load, `cache/validated-snapshot.json` records the ledger files' fingerprint and the validator version; while both match, a load skips schema, redaction, freshness-event and dispute checks. Any change to the files or the validation code is a full check again, and a failed check is reported every time. On a copy of a live store: the hook before a Bash command 1.14 s → 0.35 s, session start 0.80 s → 0.58 s, search 2.5 s → 1.8 s, with the same answers.
- **The pre-tool-use hook remembers the query vectors of the last 64 commands**, so a repeated command makes no embeddings call.
- **Records sort by code point instead of locale collation**, the same order for timestamps and ids and a visible saving on every hook.

## 2026-11-13: A compact embeddings store (Phase 42.2)

- **The embeddings cache is a binary store instead of one JSON file rewritten on every write.** Vectors are Float32 rows appended to `<provider>.vec`, with a small `<provider>.idx.json` index; an existing JSON cache is converted once, and a failed conversion keeps it. On a copy of a live store the cache went from 136 MB to 24 MB and the whole store from 207 MB to 94 MB, with identical search answers.
- **A review run embeds its candidates in batches and writes the cache a few times, not once per candidate.** A no-AI review of 50 items went from 230 s to 170 s, and to 99 s once its vectors are cached.
- **Only `embeddings warm` prunes the cache, and the cap is 20,000 vectors.** Other writes only add, so a search or a review run can no longer evict vectors it did not use. `warm` and upkeep also delete another provider's cache left untouched for 14 days.

## 2026-11-13: Auto-review stops re-reading the whole corpus per candidate (Phase 42.1)

- **The duplicate check is about five times faster on a large store, and a review run finishes again.** Tokenized records, the prepared corpus and the accepted list are cached for the run, lexical ranking scores only records that hold a query term, keeps the best matches without sorting all of them, and auto-review looks up related records by the candidate's 12 rarest terms. On a copy of a live store (about 5,000 records, 4,400 candidates) a no-AI review of 50 items had not finished after 12 minutes; it now finishes in under 4 minutes, with the duplicate stage down from 166 s to 30 s. Search answers are unchanged. Most of the remaining time is the embeddings cache, which is rewritten whole for each new vector.

## 2026-11-13: Unchanged values of a stale section stay current (Phase 41.1b)

- **A stale live-state section no longer turns every value into history.** A value that no applied change row after the stamp touches is carried forward as current (`trusted.carried`, tags `live` and `carried`), accepted without an AI call, and demoted on the next import once a newer row touches it. A row touches a value when it names the value's label, an id-like part of it, one of its config keys, or a section entity the value also names (a row retiring one table entry touches every value that lists it). Matching errs towards "touched": a touched value is still served, dated by the stamp.
- **Rules version 42.** Docs imported earlier are read again once, by rules only, so existing stores pick this up.
- **Measured on a copy of a live store (35-question switch test, top 3):** 25 → 25 correct, 0 harmful; 20 values carried, 21 touched, every carried value checked by hand against the later rows. One question that a stale line had answered now misses, because that line also listed an entry a later row retired.

## 2026-11-13: Archived code ranks as inventory, and the top results stop repeating (Phase 41.3)

- **Archive chunks of code files are inventory.** A report folder's scripts kept as text (`run.sh.txt`, `eval.py`) now take the `inventory` multiplier, like imported scripts, unless the question names a file or asks to run a script. On a live store they had filled the top 8 for "where does check F4 stand?"; the results section moved from rank 32 to rank 7.
- **A diversity pass runs just before the limit** (`retrieval.diversity`): a record citing lines that overlap a higher result's moves below the cut, and at most `per_source` results (default 3) come from one file. Nothing is removed. `--explain` and `rank_reasons` name each demotion.
- **Measured on a copy of a live store (35-question switch test, top 3):** 25 → 25, 0 harmful. A cap of 2 per file gained one question and lost another (a results doc that needs its third chunk), so the default is 3; it changes nothing at the top 3 and keeps one doc from filling a longer list.

## 2026-11-13: A plan yields to its own results (Phase 41.2)

- **Search steps a plan back when its results are also a candidate.** A record whose doc title reads as a plan (pre-registration, proposal, plan) is multiplied by `retrieval.currency.plan` (default 0.5) when a record from another doc whose title reads as a result (results, verdict, findings, PASS, FAIL) on the same topic is in the pool. Same topic means a shared identifier such as `F5` or two shared longer words. It applies in full to every question, because it is not a judgement about time, and not at all when the question asks for the plan. `--explain` names it (`plan_superseded_by_result`) and the results doc it yielded to.
- **Measured on a copy of a live store (35-question switch test, top 3):** 23 → 25 correct, 0 harmful. Two result questions that were answered by a plan's chunks now get the results doc. A result whose doc never reaches the 25-record pool still misses.

## 2026-11-13: Change rows after a stale stamp are the current word (Phase 41.1)

- **When a trusted live-state section goes stale, memory now serves the newer change rows as current facts.** Each applied change row dated after the stamp becomes its own live fact (date, kind, lead sentence, and short value-change sentences such as `Workers 11 → 9`), accepted without an AI call while the row stands and retired with the old stamp's group on a re-stamp. The session card says which section is stale and asks for a re-verify. Before, the section's values were only dated history and the newer rows were in no fact, so "what is X now?" got the old snapshot or nothing.
- **A row's first status word decides it.** An `APPLIED` row whose prose mentions a staged follow-up now counts as applied; before, the word "staged" anywhere in the row hid it.
- **Search serves these rows as the present.** A change-row fact has no era (its dated quote is where it was read, not when it applied) and no dated-row penalty, so it keeps the ×1.3 trusted boost.
- **Measured on a copy of a live store (35-question switch test, top 3):** 22 → 23 correct, 0 harmful; the question about a setting changed by a row after the stamp is now answered first. Values that no later row changed (a ticket, a bid) and a count that only a row's prose states still miss: memory does not yet carry unchanged values forward as current.
- **Docs are read again once after a rules change.** `doc-coverage.json` records the rules version; a doc read at an older one is re-read by rules only on the next `import docs`, with no AI section sent twice.

## 2026-11-13: Memory docs describe the current system

- **The project-memory pages now describe Phases 34 to 40 as one adoption path.** The overview lists the lifecycle (plan, import, review, search and boot, upkeep) with links to doc classes, trusted live-state sections, parallel review and provider health, era-aware search and rerank, the quiet guard, `amend`, and `migrate`. The adoption page gives the recommended end-to-end path with the measured cost, the design plan's status covers Phases 34 to 40, and the benchmark report adds the live-store results after upgrade (22 of 35, 0 harmful; the bar of 34 is not met).

## 2026-11-13: Migration keeps old subjects unless asked (Phase 40)

- **`aw-memory migrate` now runs only `as_of` and `links` by default; the `subjects` step runs only with `--only subjects`.** On a real store, the full migration lowered a 35-question retrieval benchmark (21 to 19 correct, decision questions 5 to 3), measured twice, while `as_of` and `links` alone gave the best result: the heading words in old subjects help search. The dry run still lists `subjects` as "not run (opt-in)" with its count, and backup, validation, and rollback are unchanged.

## 2026-10-13: Subagents ship with the workspace

- **`scout`, `runner`, and `implementer` are now canonical** in `.aw_registry/workspace/agents/`: a cheap read-only searcher, a test and build runner that reports only failures, and an executor for planned slices. `sync-instructions.mjs` mirrors them to `.agents/agents/` (checked by `--check`), and the installers link each file into `~/.claude/agents`, backing up a same-named file and leaving your other agents alone. The uninstallers remove only links into the clone.
- **The global `CLAUDE.md` says when to delegate.** "Skill Usage" is now "Skills And Agents", with one sentence pointing broad searches at `scout`, noisy commands at `runner`, and planned slices at `implementer`.

## 2026-10-13: Project-memory hooks installed once, at user level

- **`aw-memory hooks install --user` puts the Claude Code hooks in `~/.claude/settings.json`, and the installer runs it.** Every project gets them, including sessions started in a subfolder. Each command first checks for `.aw/memory` in the git root and exits otherwise, so other projects never start `node`. `hooks uninstall --user` removes them; a backup is written first.
- **Memory starts on the first write.** `aw-memory stage` or `handoff` in a git project creates `.aw/memory/`, the `.aw/bin/aw-memory` shim, and `.gitignore` files (`*`) inside `cache/` and `bin/`, so nothing generated needs committing or a project `.gitignore` edit. The global instructions now tell agents to record the stage and a handoff.
- **No double firing.** Project-level `hooks install` skips the claude target when user-level hooks exist; `hooks uninstall --targets claude` removes a project's entries and deletes `.claude/settings.json` if it is left empty.
- **Command wrappers.** The installer writes `aw-memory` and `aw-skills` to `~/.agents/bin` (`.cmd` on Windows) and prints a PATH line if needed; the uninstallers remove them.
- **The global `CLAUDE.md` cap is now 4,300 bytes (about 1.07k tokens).** The new "start memory" line used the last of the 4,000-byte room; the extra 300 bytes leave space for one more short global line without trimming the memory-first wording.
- **Agents fall back to `~/.agents/bin/aw-memory` when `aw-memory` is not on PATH.** A live check showed a Claude Code session started from a shell without the PATH line could not run `aw-memory stage`; the global instructions now name the full path.

## 2026-10-12: A small global instruction file

- **`~/.claude/CLAUDE.md` is now under 4,000 bytes (about 1k tokens), down from about 10 KB.** It holds only the cross-project guidance (`global.md`: Project Context, Answer Shape, Skill Usage) and the Always, Never, and Security rules. Workspace-only sections such as Validation stay in this repository's own files.
- **Domain rules load by file path.** Backend, API design, frontend, mobile, data, infrastructure, and QA rules are written to `.agents/rules/aw-<domain>.md` with `paths:` globs from the manifest's new `domainPaths` map, and the installer links `~/.claude/rules` to them. Codex gets one `~/.codex/AGENTS.md` with every rule, capped at 7,000 bytes.
- **To update an existing install, re-run the installer.** The old `~/.claude/CLAUDE.md` and `~/.codex/AGENTS.md` links are moved aside as `.aw-backup-*`, as for any link to somewhere else. `sync-instructions.mjs --check` now reports stale generated files.

## 2026-10-12: A small session card

- **`SessionStart` now injects a card of at most 3,200 characters (about 800 tokens).** It leads with the stage and handoff, then up to 5 traps and 5 recent decisions, then how to fetch more. Set the new policy key `context.boot: full` for the old boot text; `aw-memory boot --lite` prints the card.
- **New `subagent-start` hook (Claude Code only).** Subagents get an 800-character card: stage, up to 3 traps, and the search command. `aw-memory hooks install` adds it for the `claude` target; Codex has no such event.

## 2026-10-12: Stage and handoff records in project memory

- **New `aw-memory stage` and `aw-memory handoff` commands, and `state` and `handoff` record types.** A stage is one line (500 characters) and a handoff is up to 6,000 characters and 80 lines; both are accepted at once, never queued for review, and latest-wins through the usual supersession links. Bare, each prints the current one; `--json` works for both. Text is redacted before it is stored, and an identical re-write is a no-op. The boot card and subagent hooks do not read them yet. See [Stage And Handoff](./project-memory/project-memory-maintenance.md#stage-and-handoff).

## 2026-10-12: Find a skill by keyword

- **New `aw-skills find "<query>"` and an always-listed `aw-workspace-skill-find` core skill.** A local BM25 search over every skill and reference returns the top hits with the path to read, so agents can pick among the name-only skills cheaply. A routing eval of 26 task phrasings checks the top three hits (21 of 26 land an acceptable skill).
- **Skills can ship sibling files.** `sync-skills` copies files next to a canonical `SKILL.md` into its mirror dir, and `--check` flags missing, extra, or changed ones. The new skill uses this for its `find.mjs` launcher.

## 2026-10-12: Claude Code lists only the core skills in full

Claude Code lists every skill's name and description in every session and subagent, about 4,400 tokens for the 105 registry skills. Skills now have tiers, and the installer asks Claude Code to list only the core ones in full.

- **New `tier` and `stacks` registry fields, a generated `.agents/skill-overrides.json`, and an `aw-skills` command (`report`, `apply`, `use`).** Eight skills are `core` (listed in full); the rest list name-only, and deprecated ones are hidden. The installers run `aw-skills apply --user` to merge these `skillOverrides` into `~/.claude/settings.json` (with a backup, touching only `aw-*` keys) and the uninstallers remove them. `aw-skills use <stack>` turns a stack fully on for one project. See [Skill tiers](./concepts/skills-and-naming.md#skill-tiers).

## 2026-10-12: A skill for narrated screenshot videos

- **New `aw-workspace-video-guides` skill and `narrated-video-contract` reference teach agents to make role training videos and stakeholder pitch videos with a project's own video CLI.** The skill tells an agent to find the tool through the project's instruction file, read the tool's own `AGENTS.md`, and run `doctor` before writing anything. Narration is written to be heard. The user reviews the cheapest output first (a silent or local preview, then one paid-voice language sample), and every paid run goes through `check`, `count` and a `--max-chars` cap. The reference describes the tool contract (commands, exit codes 0 to 4, storyboard, narration override, roles and pitch board inputs) and the voice, visual and claims lessons. The tool stays private to each project: a consuming project adds a short "Videos" note to its own `AGENTS.md` or `CLAUDE.md` that names it. An eval fixture checks that the skill covers the spend cap, the one-language sample, the claims ledger, neutral product naming and key handling.

## 2026-10-12: Search can ask the project's AI to re-sort unclear results, sparingly (Phase 39)

The search rerank (Phase 36) needed a local model or an endpoint, and every enabled search paid a model call even when fusion was already sure of its answer. This phase lets the owner use their Claude Code CLI as the reranker and spends calls only where they change something.

- **`retrieval.rerank.provider: "ai"` reranks through the project's AI reviewer, and `when`, `cache_days` and `max_calls_per_day` keep it to a few calls a day.** The `ai` provider calls `createAiReviewer(auto_review.ai)` with `rerank.model` (for example `opus`) as the model for that call, so it shares the reviewer's provider choice, health gate, quota cooldown and `auto` fallback; a provider recorded as unavailable is not called and the search says so. Its prompt is smaller: `top_n` 15, item text cut at 220 characters, the best 5 item numbers asked for, in a `<review_data>` block with a strict `{ranking: integer[]}` schema. For every provider: `when` (`ambiguous`, the default, skips fewer than 4 candidates, a question naming a `mem_...` id or a file path, a fused #1 at 1.5 times the #2, or every adapter agreeing on #1 with at least two returning results; `always` never skips) with the reason in `--explain`; a persistent cache (`.aw/memory/cache/rerank-cache.json`, keyed by provider, model, normalized query and the candidates' ids with a hash of their subject and statement, `cache_days` 30, at most 2000 rankings, atomic under the cache lock, a damaged file rebuilt) so the same question is not asked twice; and a cap of `max_calls_per_day` (40, 0 to 1000) real provider calls per UTC day, noted as `rerank: daily cap reached (N)`. `retrieval.rerank.timeout_ms` is now unset by default and resolves to 120000 for `ai` (a CLI session is slow and a timed-out call still spends credit) and 20000 for the other providers; the maximum is 300000. A rerank never runs inside a headless reviewer. `aw-memory ai status` gains a Rerank section (provider and model, `when`, today's calls against the cap, cache hits, skipped as confident, cache size). New `rerank-gate.mjs`, `rerank-cache.mjs`, `rerank-guarded.mjs`; `ai-reviewer.mjs` `review` takes a `model` override. Existing 36.7 tests that repeat one question now set `cache_days: 0`. Tests are in `memory-phase36-rerank.test.mjs`. See [Optional rerank](./project-memory/memory-and-docs.md#how-search-orders-answers).

## 2026-10-12: Older stores catch up with one command (Phase 38)

A store imported before Phases 34 to 36 kept its old shape: heading-prefixed subjects with no `section`, dated doc facts and commit records with no `as_of` (so a commit read as the day it was imported), and the odd supersession link written on one side only. Re-importing does not rewrite records that already exist, so these stayed. This phase adds a command that fixes them safely and reversibly.

- **`aw-memory migrate` repairs an older store's metadata in one backed-up, journaled step, after a dry run that writes nothing.** `--apply` rewrites `subject`/`section` (heading prefix to the statement's lead plus the heading path), `as_of` (the day a record's cited lines state, or a commit's author day from batched `git log`), and missing supersession back-links (only where the older record is `superseded` and the newer one accepted or superseded; anything else is listed with both ids, and no link is deleted) in `events.jsonl` and `inbox.jsonl` under the memory lock, never touching an id, statement, status, review, or evidence. It validates the result first and aborts with no change if it would add a diagnostic, copies both files to `.aw/memory/cache/migrate-backup-<timestamp>/` and prints the rollback command, appends a summary to `recovery.jsonl`, and a second run prints "nothing to migrate". `--only subjects|as_of|links` limits the steps. New `migrate.mjs`; tests are in `memory-phase38-migrate.test.mjs`. See [Migrating An Existing Store](./project-memory/project-memory-maintenance.md#migrating-an-existing-store).
- **The adoption benchmark is written up: 18/35 correct and 0 harmful from scratch, 70 AI calls, 62 minutes.** On the pilot's 35-question switch test, a fresh adoption with the new code matched the old hand-curated store (21/35) without curation. It made no harmful answer, used 70 review calls instead of thousands, and took 62 minutes plus 5 to warm embeddings. The 34/35 bar was not reached: most misses are answers memory holds but ranks 4th to 42nd. See [Adoption Benchmark Report](./project-memory/design/adoption-benchmark-report.md).

## 2026-10-11: Memory stays quiet unless it has something specific to say (Phase 37)

A pilot's PreToolUse guard printed thousands of tokens on almost every shell command, matching generic tokens (`outputs`, `scripts`, `2>/dev/null`, a key path) to unrelated records and repeating the same warnings on every call, so the useful ones were lost in the noise. This phase makes memory speak only when a match is specific, once per session, and briefly.

- **The guard hook now speaks only for a specific match, shows each warning once per session, and prints at most 3 findings in 600 characters.** Redirections and `/dev/*`, bare directory names (`scripts`, `outputs`, `.`, `~`), option flags, glob-only tokens and bare extensions are no longer path targets, on the command or in a record's statement, and a match by file name or by a containing directory needs a shared path of two or more segments or a non-generic file name (`index.js`, `README.md`, `package.json` and similar are generic); policy patterns are unchanged. The hook records the shown record ids per session (`guard_seen`, 500 at most) in the hook-state cache under its lock, next to the existing fields, and does not repeat a `warn` or `needs_review` finding for them, while `block` and `needs_human` are always shown. Output lists the most severe three findings and counts the rest as "+N more", which show on a later call; in `warn-only` mode a semantic-only match is shown only when its cosine is at least `semantic.guard_threshold` + 0.05. `aw-memory guard` and the MCP tool keep full output. New `hook-guard.mjs`; tests are in `memory-guard.test.mjs`, `memory-hooks.test.mjs` and `memory-semantic.test.mjs`. See [Pre-Action Guard](./project-memory/hooks-and-guard.md#what-counts-as-a-specific-match).
- **A failed command becomes a candidate only when it recurs, so a `grep` with no match, a polled `pgrep` or a blocked `sleep` no longer files "command failed during an agent session and was" candidates.** In a pilot every `mem_session_*` failure candidate came from a benign non-zero exit and shared the subject made of the template's first eight words. Exit 1 from a search or probe tool (`grep`, `rg`, `ag`, `egrep`, `fgrep`, `pgrep`, `pidof`, `test`, `[`, `diff`, `cmp`, `which`, `command -v`, `git diff --quiet`, `git grep`) is never a failure, after `env`, `sudo`, `timeout` and `bash -c` are unwrapped the way the guard reads them; neither is a command the harness refused ("not allowed", "blocked", "requires approval", "denied by", "sandbox") or a wait loop it cut off. A real failure is tracked by its normalized command (first two words, three for `npm run <script>`, plus script and file paths) and becomes a candidate when it failed twice in the session, or in the session and one of the last five sessions that saw it. The project-wide `command_failures` map in the hook-state cache keeps at most 200 commands, five sessions each, least recently failed dropped first, next to `in_session_offers` and `guard_seen`. The candidate states the error (redacted, 200 characters at most): subject `command failure: <command>`, statement "Command `<command>` failed N time(s) across M session(s): <error>", and its id derives from the command and the error class, so repeated Stops and growing counts add nothing. Marking a failure with `aw-memory record` is unchanged. New `session-failures.mjs` and `commandLeaves` in `guard.mjs`; `closeSession` takes caller-built `extraItems`. Tests are in `memory-hooks.test.mjs` and `memory-session-close.test.mjs`. See [Hooks](./project-memory/hooks-and-guard.md#failures-worth-remembering).
- **Freshness now checks the section a record cites, not the whole file, and rechecks the stale records of a doc in batches.** In a pilot any edit to a doc marked every record citing it without a line range as changed, and every stale record cost one reviewer call. A Markdown ref with no range on a record that has a `section` is compared by that section's text against the section at the commit its anchor was taken at (`anchor_heads` in the folded freshness state, next to `head`, read with git), so an edit to another section changes nothing; a section the doc no longer has is `changed` with the reason "section not found", and without a git baseline the whole-file result stands. Ranged refs already compared only their lines. The incremental post-commit check reads the commit's hunks (`headChangedHunks`, `git diff-tree --unified=0`) and skips a record whose cited lines or section they miss; a hunk above the cited lines that adds or removes lines counts, because it shifts the ref, and a path without hunks (added, deleted, renamed, diff unavailable) counts as changed throughout. `recheckFreshness` prepares every record without the reviewer first, then groups the ones that need it by cited doc and reviews them with `reviewBatch` (`ai.batch_size`, `ai.batch_max_chars`, `ai.concurrency`, one budget unit per call), applying the decisions in the old order; a record with no doc to show, a missing or malformed verdict falls back to a single review, and an unavailable provider defers the rest. The output reports "recheck: N record(s) in M batch call(s)". Tests are in `memory-freshness.test.mjs`. See [Evidence Freshness](./project-memory/project-memory-maintenance.md#evidence-freshness).

## 2026-10-08: Memory answers what is true now (Phase 36)

A pilot's accepted fact for the current strategy (v15) did not make the top 5 even for "strategy v15 exit B": fourteen records about v9 to v14 shared more of the query's words and filled the limit before any currency rule ran, so present-tense questions were answered with older eras. Accepting more records made it worse, because every extra old count was one more candidate to be shown as current. This phase makes search order answers by what is true now, then cut.

- **Search reads the question's intent and reorders a pool by trust, era and supersede chains before the limit.** `queryIntent` (`query-intent.mjs`) calls a query present ("current", "now", "still", or a present-tense question), past (an explicit date, "was", "before", "history"), or neutral. Search and a task-boot fuse a pool of `limit x 5` (25 to 200), drop or order superseded records behind their heads (`--historical` shows both, head first), multiply the fused score by `retrieval.currency` (`trusted` 1.3, `era` 0.6, `dated_row_only` 0.7, `archive` 0.5, each 0.1 to 3; full strength for a present question, half for a neutral one, none for a past one), run the pairwise currency swap on the pool, and only then cut. The archive handicap from Phase 35 is now the `archive` multiplier, so a question about the past no longer demotes archive chunks. A past question skips the swap, since it asked for the older fact. `--explain` shows the intent and each multiplier, and adds `rank_reasons` to `--json` records; without it the result shape is unchanged. The stamped-value acceptance test in `memory-onboarding.test.mjs` now passes, and `memory-phase36-ranking.test.mjs` covers the intent table, a v9 to v14 version chain, a pool deeper than the limit, and the config. The large-corpus eval is unchanged (recall and MRR 1). See [How Search Orders Answers](./project-memory/memory-and-docs.md#how-search-orders-answers).
- **A long record that bundles many facts no longer loses a short query to a short record that mentions one of the words.** In a pilot, accepted records holding a whole table as one line or a multi-sentence summary lost to tangential short records, because BM25 divides a term's frequency by the statement's length. The lexical statement score is now the better of the whole field and its best part: the statement split at sentence ends, `;` clauses and `|` table cells (parts of at least three words, at most 40 per record), each scored with the same formula and the statement's average length but its own length, and weighted 0.9 (an internal constant, not a policy key). Parts reuse the statement's own tokens and are counted only for a record whose statement holds a query term, so scoring stays bounded (ranking one query over the 324-record eval corpus moves from about 16.3 to 17.9 ms). Other fields, IDF, the phrase bonus formula and fusion are unchanged; the phrase bonus follows the winning part. `memory-phase36-ranking.test.mjs` covers a 30-clause record beating a tangential short one, a short full match still beating a long weak one, pipe segments, and a 500-clause cap; the large-corpus, retrieval and paraphrase evals are unchanged (recall@3 and MRR 1, and 0 for lexical paraphrase). See [How Search Orders Answers](./project-memory/memory-and-docs.md#how-search-orders-answers).
- **A record is current because it carries a stamp or is the newest statement; a commit message is dated history.** On a pilot "Roster — 29 wallets since 2026-09-23" kept answering after the doc said "11 wallets since 2026-10-02", and imported commit records ("Cohort ... LIVE 2026-09-23: the first pooled book (24 wallets)") ranked first for "how many wallets are on the live roster now?". A record whose only evidence is a commit is now an era fact on its commit day (`recordEra`; the git importer stores the author's day as `as_of` on new candidates, older ones read the evidence's `observed_at`). A "since" or "as of" record is read as an era fact on its own date when another record about the same thing (`sharedFocus`) states a newer day: a newer "since", a newer trusted `verified_at`, a newer era or dated row, or a ledger-dated commit (`since-currency.mjs` `supersededSince`, applied in `applyCurrency` and `preferCurrentAnswers`, also for disputed pairs). The judgement is made on the ranked pool at search time and never stored; a standalone "since" record is untouched, and era.mjs still never makes a bare "since" an era by itself. `--explain` adds `commit-era <day>` and `since-superseded by <id> (<date>)` to `rank_reasons`. `memory-phase36-ranking.test.mjs` covers the commit and 29-vs-11 roster shapes, a standalone record, a newer and an older trusted stamp, and the importer's `as_of`; `memory-phase33-eras.test.mjs` covers `recordEra` for commit-only records; the large-corpus eval is unchanged. See [How Search Orders Answers](./project-memory/memory-and-docs.md#how-search-orders-answers).
- **Two accepted records are called a dispute only when they are two current claims about one thing; history, dated reads and two halves of one rule never are.** A pilot's nine detected disputes were all false (two dated reads of one metric, a crash-loop rule against bucket values, two lines of one rule), because records with no stored era, records dated only by a quote, and records from adjacent lines still paired up. `findDisputedFacts` now needs a shared setting key, or the same `section` and subject focus, or (with no section on either side) three shared subject words, and never reports a pair with an era fact (now including commit-only records and dated quoted rows), an archive chunk, a "since" statement a newer one replaced, two dated reads (each statement or quote names a day or a measurement time, with or without an `as_of`), records citing the same doc and section at lines up to two apart, or a trusted record beside one that is no longer current. Two current undated records with one setting key, or one section and subject, still dispute. The new `dispute-gate.mjs` holds the focus and adjacency rules, and `findDisputedFacts(records, stats)` fills `stats.skipped` with per-reason counts (`era`, `since`, `archive`, `trusted`, `dated_reads`, `adjacent`, `no_focus`) for debugging without changing the result. `memory-phase36-disputes.test.mjs` covers the pilot's three shapes, each rule with a control, and the kept disputes. Two existing fixtures gained a third subject word because a pair of records with no section and two shared subject words is no longer a dispute (`memory-phase28-retrieval.test.mjs` collector alpha allocation, `memory-phase30-reconcile.test.mjs` zeta queue). See [Two Accepted Records That Disagree](./project-memory/project-memory-maintenance.md#two-accepted-records-that-disagree).
- **Adopting a project takes far fewer review calls, and a trusted section's headings and common stamp wordings are read.** A benchmark adoption (about 20 default docs, 1,602 rule candidates) showed four gaps: batches were grouped by leaf section, so a traps doc with one heading per item averaged about four candidates a call; 1,047 candidates were low-risk `result` facts whose statement was the cited text, which a model call cannot improve on; the stamped sub-heading "Roster — 11 workers since 2026-02-02T06:50Z: …" held the roster count in no fact because headings are metadata; and a real stamp "verified 2026-10-06T02:21Z against the box config (`a9fca731`)" had its id read as `box`. Review now packs each doc's candidates in line order into batches of up to `auto_review.ai.batch_size` whose text (the cited ranges plus context, merged, each range led by its `[section: …]` heading path) stays within the new `auto_review.ai.batch_max_chars` (default 24000, 2000 to 100000), so 40 candidates in 40 one-item sections are two calls, not forty; `import docs --plan` counts with the same packing. The new `auto_review.verbatim_without_ai` (default true) accepts a low-risk fact the doc importer's rules read, with every evidence entry verified and a statement equal to or contained in the cited lines (Markdown markers, bullets, table pipes, whitespace and case ignored), with reason `verbatim_rule_fact`, no reviewer call and no budget; high-risk types, guard-gating facts, supersessions and AI-extracted facts never qualify, and the plan reports them as decided without AI (`ai.deterministic.verbatim`). In a current trusted section a sub-heading with a digit and a word besides its date is now a live fact, so "how many workers are on the roster now" is answered. The default stamp reads the id from a backticked token, else a parenthesised one, else a hex token of six or more characters, else the last word. On the onboarding fixture's scaffold plan the review step falls from 4 candidates and 3 calls to 2 candidates and 1 call.
- **Report sections are found by meaning as well as by words, imported script and commit records no longer bury the accepted answer, and "did", "does" and the other question words no longer count as terms.** A benchmark on a real adopted store (about 2,700 accepted records, 1,569 archive chunks) missed the top 3 on 18 of 35 questions, 15 of them with the answer at ranks 4 to 42. Archive chunks never had embeddings, so under reciprocal-rank fusion a chunk that was lexical #1 lost to a record that appeared in both lists even at lexical #30. `aw-memory embeddings warm` (and `upkeep`) now also embeds every archive chunk into the same vector cache, reports "N record(s), M archive chunk(s), E embedded" and prunes the vectors of chunks that left the index (the cache file keeps a chunk-id to entry-key map for that), and the embeddings adapter scores a chunk from its cached vector only, never embedding at query time, so an unwarmed chunk is ranked lexically as before; `retrieval.adapters.embeddings.archive` (default true) turns it off. Script records from the scripts importer and commit records from the git importer, one per script or commit, crowded natural-language questions ("Which RPC do analysis and backfill scripts use?" listed six script records before the invariant that answers it), so the new `retrieval.currency.inventory` (default 0.6, 0.1 to 3) multiplies them in full for present and neutral questions, not for past ones, and not when the question names a path or file, starts with "run" and a script-like name, or (commits) says "commit"; hand-recorded and retired scripts are untouched, and `--explain` shows `imported script inventory` or `imported commit`. The stopword list gains `did`, `doing`, `done`, `had`, `could`, `would`, `where`, `whom`, `whose` and `whether` next to the ones it had, and query terms are checked against the stems too, because the stemmer made "does" into "doe", "this" into "thi" and "whose" into "whos"; the `local` embeddings provider is now `local-v2` (it shares the list), so its cached vectors are recomputed once. `queryIntent` reads the raw query and is unchanged. `memory-phase36-retrieval2.test.mjs` covers a warmed chunk leading weak records (and the same chunk trailing them before the warm), the warm report, pruning and `archive: false`, the inventory demotion and each exemption, the config, and the question words; the large-corpus, retrieval and paraphrase evals are unchanged (recall and MRR 1, and 0 for lexical paraphrase). See [How Search Orders Answers](./project-memory/memory-and-docs.md#how-search-orders-answers).
- **An embeddings warm no longer times out silently into the local provider: requests are sized by characters and a failed warm stops with the error.** A benchmark `embeddings warm` over 2,694 records and 1,569 archive chunks (up to 1,200 characters each) sent 64-text requests to a local LM Studio model; every request timed out at 10 s, and warm quietly re-embedded everything with the `local` hashing provider and reported "local: ... 4239 embedded", so search quality dropped with no sign why (batch_size 16 and a 60 s timeout worked, in 2 m 40 s). Requests now stop at `retrieval.adapters.embeddings.batch_size` texts or the new `batch_max_chars` characters together (default 16000, 1000 to 200000), whichever comes first, and a single larger text is sent alone. `timeout_ms` is unset by default and resolves to 60000 for a local server (`lmstudio`, `ollama`, `openai` on loopback) and 10000 for a remote provider and `command`. `embeddings warm` (and the `upkeep` embeddings step) never falls back to `local`: when the configured or `auto`-resolved provider fails, or cannot be set up, it returns `ok: false`, `status: failed`, exits 1 from the CLI, and reports the provider's error with the hint "lower retrieval.adapters.embeddings.batch_size / batch_max_chars or raise timeout_ms"; a provider that dies part way keeps the vectors of the requests that finished (counted in `embedded`) and leaves the rest of the cache untouched, so a re-run continues. Search keeps its query-time fallback to `local`, now with a line in the answer (`embeddings: <provider> failed (<reason>); used local`) instead of only under `--explain`. `memory-semantic.test.mjs`, `memory-retrieval.test.mjs` and `memory-upkeep.test.mjs` cover it; see [Troubleshooting](./project-memory/troubleshooting.md).
- **An optional model rerank of the top search candidates can lift an answer that fusion left at rank 4 to 42.** On the benchmark store 15 of 18 missed questions had their answer in memory after lexical and embedding fusion, so the missing step was a relevance judgement. `retrieval.rerank` (off by default; `provider` `auto-local`, `openai-compatible` or `command`, `top_n` 20, `timeout_ms` 20000, `weight` 2) sends one chat completion with the top candidates of `aw-memory search` and `boot --task` (`retrieval-adapters/rerank.mjs`), numbered one line each and framed as data, and adds `weight / (rrf_k + position)` to their fused score before the currency multipliers, so an era record a model prefers still loses to the current one for a present question. `auto-local` finds a loopback LM Studio or Ollama and picks its first non-embedding chat model, never a remote host; `openai-compatible` sends a key only under the existing trust rule and never logs it. A timeout, HTTP error or unparseable answer leaves the order unchanged with a note, and two failures in a row skip the rerank for 60 seconds. Hooks, the guard, reconcile, review and every cache-only path never call it; `--no-rerank` (CLI) and `no_rerank` (MCP) turn it off per call; `--explain` shows the provider, model, latency and each record's rerank position. Tests are in `memory-phase36-rerank.test.mjs`.
- **Batch review calls now run up to three at a time, so a 97-minute adoption review should take about a third of the time.** A benchmark adoption made 93 batch review calls one after another, each 25-candidate call taking 60 to 115 s on the default CLI model. `auto_review.ai.concurrency` (default 3, 1 to 8; `1` is the old behaviour) lets that many provider calls (batches and the one-by-one fallbacks a batch triggers) be in flight at once, through `ordered-pool.mjs` (`runOrdered`, `createLimiter`). Only the calls overlap: each takes its place in `max_reviews_per_run` before it starts, none starts when the time box is too short or after any call found the provider out of quota (the answers that arrived are still applied, the rest wait for the next run), and results are applied one at a time in queue order under the same apply-time check, so decisions match a sequential run (a duplicate merges into the candidate queued first whichever call answered first). In `ai-reviewer.mjs` a late failure from a provider already left by the one `auto` fallback no longer marks the provider now in use, and a call reports whether it reached the provider through an `onCall` hook instead of a shared counter. The run summary reads `N batch call(s), up to C at a time` and the `--plan` time estimate divides the review calls by `concurrency`. Tests: `memory-phase36-concurrency.test.mjs` (4 calls of 300 ms span 1.2 s or more at 1 and under 0.8 s at 4, identical ledgers, budget, quota, human accept mid-flight, plan estimate) and a fallback race test in `memory-ai-providers.test.mjs`.

## 2026-10-08: Adopting a running project costs less and reviews what matters (Phase 35)

A pilot adopted memory on a project that was already running, with about 60 human docs. The first import produced 6,610 candidates, mostly table rows and session handoff notes, and review went oldest-first with one AI call per candidate, which used up a small plan's quota before the facts that mattered were reached. This phase classifies docs, trusts verified live-state sections, reviews in priority order and in batches, and ranks present-tense answers first.

- **An onboarding fixture tests adoption end to end.** `scripts/fixtures/memory-onboarding/` is a small generic project (a stamped live-state doc with a change log, an era doc, a table-heavy benchmark report, a transient handoff, and a traps doc), and `memory-onboarding.test.mjs` adopts it with no model: init, doc import, auto-review, search. One test passes now; the acceptance tests for the report table, the handoff, the trusted section, and present-tense ranking are marked `todo` with the slice that enables each. Test only; no behavior change.
- **A project can mark docs as archive or transient so they are never reviewed.** `doc_import.classes` takes `archive` and `transient` path globs (empty by default, so existing policies import exactly as before). A `transient` doc such as a handoff note is skipped and reported `skipped: transient`; an `archive` doc such as a dated report is selected even outside `context.human_docs` or under `archive/` or `outputs/`, reported `archive (indexed, not reviewed)`, and yields no candidates (the searchable archive index is the next slice). The import report counts `skipped_transient` and `archive_docs`, a dry run shows each doc's class, and the scaffold writes the example as a comment only. The handoff acceptance test in `memory-onboarding.test.mjs` now passes; `memory-phase35-classes.test.mjs` covers the rest.
- **Archive docs are searchable as dated chunks and never reviewed.** An `archive`-class doc is indexed section by section into `.aw/memory/cache/archive-index.jsonl` (derived and rebuildable, never in the ledger or inbox), each chunk dated by its own lines, its heading, or the doc's `Measured <date>` line. `search` and a boot with a task return chunks as `kind: "archive"` results labelled `AS OF <date> (archive)`, ranked at half the fused score of a record so a record of similar relevance wins, and `--no-archive` (MCP `no_archive`) leaves them out; `show mem_archive_<id>` prints one. Chunks are never candidates, reviewed, reconciled, disputed, or guard findings. The import report says how many docs were indexed as how many chunks, and `memory-phase35-archive.test.mjs` covers it; the benchmark-report acceptance test now passes, and its table-hygiene half for default docs is a separate `35.3` todo.
- **A table is one record, near-identical facts merge, and a cut-off doc says so.** In the default class, a data table imports as one fact that cites the whole table and starts with its lead-in sentence or column headers (a command table keeps one `script` per row), so the onboarding fixture's benchmark report goes from 27 candidates to 4 (the whole fixture, 30 to 7). Within one section of one doc, facts of the same type with 85% word overlap become one candidate citing all their lines (up to three), counted as `near_duplicates_merged`. The fact cap now scales to `min(500, max(max_facts_per_doc, ceil(lines / 25)))`, and a doc cut off by it is reported as `truncated at line L (cap C)` (`truncated_docs` in the totals), left incomplete so the next import revisits it, and never re-appended. The extraction eval's two batch-timing rows in `expected.json` become one table entry. `memory-phase35-hygiene.test.mjs` covers it, and the report-table acceptance test in `memory-onboarding.test.mjs` now passes.
- **A verified live-state section is accepted without an AI call and retired as a group when it is re-stamped.** `doc_import.trusted_sections` (up to 50 `{doc, heading?, stamp?}`, regexes validated at the policy boundary) names docs whose headings carry a stamp such as `verified 2026-01-10T08:00Z against cfg a1b2c3d`. Under a stamp, every `Key: value` list item, line, and table row becomes a `result` fact tagged `live` even when it is three words long, with no table collapse. While the section is current (its stamp is not older than any APPLIED, DEPLOYED, DEPLOY, CHANGED, SET, or LIVE row of the doc; PENDING, STAGED, and PLANNED rows and same-day rows never count) the facts carry the new optional `trusted` field and no era, and auto-review accepts them with reason `trusted_section` on the free path at any risk tier after re-checking the doc on disk; a stale section's facts are dated by the stamp and reviewed as before, and a section that goes stale after its facts were accepted (a newer applied row, no re-stamp) has them demoted in place on the next import (`trusted` and the `live` tag removed, `as_of` set to the stamp day, reported as `trusted_demoted`, never promoted back without a re-stamp). When a stamp changes, the old stamp's accepted facts are retired as one journaled group and its candidates rejected (`trusted_retired` in the report), and the new stamp's facts import as new candidates. The trusted-section acceptance test in `memory-onboarding.test.mjs` now passes (the present-tense ranking test still waits for 36.1), and `memory-phase35-trusted.test.mjs` covers the rest.
- **Review is prioritised, never oldest-first, and the machine-decidable candidates are cleared outside the per-run limit.** The queue is corrections, then trusted and live-state facts (a `trusted` stamp or the tag `live`), then traps, invariants and operator actions, then decisions, then failures and the rest, with the newest source doc first inside a tier (its last git commit from one `git log` per run, the file mtime when it is not in git, `created_at` when it cites no file); the default `priority.types` tiers split to match, and a project's own tiers are kept as written. A scan now finds every candidate whose quote is gone (reject), that exactly duplicates accepted memory (merge), or that is a current trusted fact (accept), and decides them before the reviewed path, outside `limit` and the AI budget, capped by the new `auto_review.free_limit` (default 500, 1 to 5000) and the run's time box. The run summary reports how many candidates were decided deterministically, by the AI reviewer, and deferred. With no AI reviewer, `--limit` still caps everything except these three kinds. `memory-phase35-queue.test.mjs` covers the order, the small-limit run, the free path, and the config.
- **One reviewer call reviews up to 25 candidates of the same doc section, so a small plan covers a few hundred.** Candidates that reach the AI stage are grouped by (source doc, `section`), or by doc alone when they have none, in queue order; a group of two or more goes out as one `batch_review` request (`doc`, `section`, `section_text` sent once with the cited lines of the group plus three either side and capped at `max_evidence_chars`, and each candidate's `id`, `type`, `subject`, `statement`, `quote`, `lines`), answered as `{verdicts: [{id, verdict, confidence, reason}]}` and parsed strictly (unknown ids ignored, the first entry for an id wins, invalid entries dropped). `auto_review.ai.batch_size` (default 25, 1 to 50; `1` is the old one-candidate-per-call behaviour) caps a call, a group whose lines do not fit the text cap splits, and a candidate alone in its section keeps the per-candidate path. Each verdict is judged with its own tier's threshold, so a weak high-risk verdict escalates beside accepted low-risk ones, and each candidate keeps the apply-time check (`skipped_changed`) and is merged if it duplicates one accepted earlier in the run. An id the answer misses, an invalid entry, or a malformed answer is reviewed alone in the same run from the same budget (deferred when it is spent); `max_reviews_per_run` counts calls, so a batch is one; a provider that runs out during a batch defers it and every later group without escalating anything, and `auto` fallback applies to the batch call. The summary reports `batched: {calls, candidates}` and prints `N candidates reviewed in M batch call(s)`. `reviewBatch` and `splitIntoBatches` in `scripts/lib/memory/batch-review.mjs` are reusable by other callers, and `memory-phase35-batch.test.mjs` covers it. Provider tests that count one call per candidate now set `batch_size: 1`.
- **`import docs --plan` and `scaffold adopt-existing --plan` show what adopting will cost before anything is spent.** A pilot started an import with no idea it would produce 6,610 candidates and need thousands of AI calls, and ran out of quota half way. The plan writes nothing (not even `.aw/`), calls no model, and uses no network: docs and expected candidates per class (default, archive with its dated chunks, transient skipped, trusted-section facts), every doc cut off by the fact cap with its line and cap, AI extraction calls (the chunks a run would send, skipping sections `doc-coverage.json` has done), AI review calls (candidates that need a reviewer, minus trusted-current facts and exact duplicates of accepted memory, counted as the real batching would: `ceil(n / batch_size)` per doc section, a lone candidate one), the runs that is at `doc_import.max_ai_calls_per_run` and `auto_review.ai.max_reviews_per_run`, the provider `auto_review.ai` resolves to with any cooldown from `ai-health.json`, and an estimated time (calls times a typical 20 s, and calls times the configured timeouts as an upper bound). `--json` returns `{docs, candidates, archive_chunks, truncated, ai, estimate, ...}`; the text is about 15 lines and ends with the one action. Candidates that AI extraction would add are not counted, and the live-state pass that ends an AI import run is shown as a separate per-run maximum. A doc set over `doc_import.max_new_docs` is a warning in the plan, not an error. The plan is its own read-only path (`doc-import-plan.mjs`) over the importer's rule pass and the review batching code; a real import and review of the fixture make exactly the calls the plan predicted. `memory-phase35-plan.test.mjs` covers it, including a hash of the whole project tree before and after.

See [Adoption And Ranking Design](./project-memory/design/adoption-and-ranking.md).

## 2026-10-08: Memory adopts a running project fast and stays trustworthy (Phase 34)

A pilot adopting memory on a running project hit correctness bugs: a valid record file was rejected with usage text, and a proposed record could not be checked against the ledger it would join. This phase fixes what the pilot hit.

- **`aw-memory validate --file` and stdin accept JSONL.** Input is one JSON object, a JSON array, or JSONL (blank lines skipped), through one parser shared with `append`. A multi-line JSONL file used to fail with "Unexpected non-whitespace character" and the usage text; a bad line is now reported by line number (`ledger.malformed_jsonl records.jsonl:3`) with a non-zero exit and no usage text. `validate --stdin` checks piped records the same way.
- **A record file can supersede records already in the ledger.** `validate --file` resolves `supersedes` and `superseded_by` against the file plus the project ledger (read-only, never written) and does not ask the existing record to link back, since the file is not applied yet. A link to an id that exists nowhere still fails with `ledger.supersession_missing`. A file record with the id of a ledger record replaces it, so an edited copy of `events.jsonl` still validates as before; ids repeated inside the file and links between records of the same file must still be consistent.
- **Memory finds the Claude Code the desktop app installed.** The desktop app keeps Claude Code at `claude-code/<version>/<build-hash>/claude.app/...`, one directory deeper than discovery looked, so `aw-memory ai status` reported Claude as not found and Codex was the only reviewer. Discovery now walks the build-hash level: newest version first, within a version a `.verified` hash before an unverified one, then the newest binary. The older `<version>/claude.app` layout is still tried, and unreadable directories are skipped.
- **A provider that runs out stops being called.** A Codex plan hit its usage limit and four later `import docs` runs each made 60 failing calls, recorded nothing, and burned the next window's quota; one `review auto` round waited 48 minutes on 25 CLI timeouts. A failed call is now classified (`quota`, `auth`, `timeout`, `failing`, `other`) from the error and the CLI's error output. A provider that is out of quota or signed out, or whose CLI exits non-zero twice in a row, is recorded in `.aw/memory/cache/ai-health.json` until its stated reset time ("try again in 2 hours", a timestamp, "resets 3pm"), else for `auto_review.ai.cooldown_minutes` (new, default 60; 15 minutes for a CLI that only fails). While it lasts, no AI caller (auto-review, doc extraction, freshness recheck, reconcile, the semantic check) makes a call: an exhausted provider costs one call per run, two when it only fails. They defer instead of deciding, so nothing is escalated, retired, or marked done for want of an answer, and work that needs no AI carries on. `aw-memory ai status` shows `unavailable until <time> (<cause>)`, `aw-memory ai reset [<provider>]` clears the note so the next run asks again, run summaries carry `ai_calls`, `ai_failures`, and `ai_unavailable`, and `import docs` says "AI extraction stopped: ... unavailable until ..." with the number of chunks skipped. An old "AI reviewer failed" escalation is reviewed once more on the next run with a working provider, without `--retry-escalated`. Falling back to another provider is not part of this change.
- **`auto` moves on to another provider when one runs out.** The pilot's only reachable reviewer was a small Codex plan while a Claude CLI sat installed, and when Codex ran out everything stopped. Under `auto`, a provider recorded as unavailable is skipped when the reviewer is chosen (every one unavailable still resolves to the first, so callers defer), and a provider that runs out mid-run is left once for the next available one, which retries the same request on its own model. Run summaries add `ai_providers` and `ai_switch` and print `AI: codex-cli unavailable until <time>; continued on claude-cli`; `ai status` shows `auto → claude-cli (codex-cli unavailable until <time> (quota))`. A provider pinned in the policy, `AW_MEMORY_AI_PROVIDER`, or the user config never falls back.
- **An agent's "leave it for a human" now sticks.** In the pilot, one session left two candidates for a human, then a second session was offered the same two and accepted them as `agent`. In-session review offers are now project-wide: a candidate is offered to one session only, and when that session stops again whatever it did not review becomes `left` (one `hook.log` line names them), which agents can no longer review (`review.left_for_human`) and the MCP queue listing omits and counts; a person uses `--reviewer human`. The CLI no longer assumes an `agent` reviewer: `review accept|reject|supersede|merge` without `--reviewer` is human at an interactive terminal and refused otherwise (`review.reviewer_required`, nothing written). Headless AI reviewers run with `AW_MEMORY_HEADLESS_REVIEWER=1`, and the CLI writes (`review` decisions, `append`, `record`, `close-session`) and MCP write tools refuse there (`review.headless_refused`); Codex has no flag to turn off its MCP servers, so this variable is the guard.
- **A background review and a person reviewing by hand no longer collide.** In the pilot a post-commit auto-review held `auto-review.lock` while a human ran `review accept` and `review reject`, and the run counted the human's candidates as failures. There is now one lock for data, the memory lock; `auto-review.lock` and `upkeep.lock` use the same heartbeat lock module (a long run keeps its lock, a dead run's lock is taken over, release never deletes another run's lock) and only keep runs from overlapping. Auto-review and the freshness recheck read the ledger, inbox, and policy after taking their run lock, and apply each decision only if the candidate is still in the inbox, not reviewed by a human or agent, and unedited since the run read it; otherwise it is skipped and shown as `skipped_changed` in the run summary instead of `failed`.
- **An old problem in the ledger no longer blocks an unrelated review, and a review of an already-decided id says so.** `review accept|reject|supersede` re-validated the whole ledger, so one hand-edited one-sided supersession link made every later review fail with `ledger.supersession_link`. A review now refuses only for problems on the records it writes or changes and the records they link to; any other existing problem is printed as `warning: <code> ...` after the outcome (and returned as `warnings` over MCP), and `validate` still reports it. Reviewing an id that is already in `events.jsonl` (a retired record, an auto-superseded replacement) now fails with `review.not_in_inbox`, naming its state and what replaced it and pointing at `review supersede`, instead of "candidate was not found in inbox". Two candidates that supersede one record chain (`superseded_by` lists both) and accept-then-reject leaves one clean link; both were already correct and are now pinned by `memory-phase34-supersession.test.mjs`.
- **A wrong accepted record is corrected with `aw-memory amend`, not by editing `events.jsonl`.** In the pilot `review edit` and `review supersede` only worked on inbox candidates and `append` wrote straight to the accepted ledger, so fixing an accepted record meant a hand edit, which left the one-sided links the previous change stopped blocking reviews. `aw-memory amend <id> [--statement ...] [--evidence kind:ref]... [--reason ...] --reviewer agent|human` appends an accepted successor that supersedes the record and marks the old one superseded in one locked, journaled step (the old evidence is kept unless replaced; the reviewer is explicit as for review actions; refused inside a headless reviewer; MCP `aw_memory_review` takes `action: "amend"`). A candidate, a superseded, retired, or rejected record, or an unknown id is refused (`amend.not_accepted`, `amend.not_current` naming the current head, `amend.missing`) and nothing is written. The reason is stored as the new optional `review.reason` field. `aw-memory append --candidate` routes records to the inbox as unreviewed candidates instead of the accepted ledger, and the `review.not_in_inbox` message now points at `amend`.
- **A section heading is metadata now, never a fact's subject.** The doc importer used to prefix the nearest heading to each rule-extracted fact's subject, so after a doc's heading changed from "Roster — 29 wallets since 2026-09-23" to "Roster — 11 wallets since 2026-10-02" the still-true quote kept a record titled with the old number, which ranked highly and looked current; ids come from type and statement, so a re-import never replaced the subject. A fact's subject is now the first words of its own statement, the heading path is the new optional `section` record field (`Operations > Service limits`, one line of at most 200 characters, outermost headings dropped first), and AI-extracted facts store it too. Statements stop borrowing the heading as well: a command-table row with no description falls back to its column header, and a command block or numbered procedure with no lead-in sentence is described by its commands alone. Search indexes `section` at the lowest field weight (retrieval eval unchanged at recall 1.0, MRR 1.0). A doc re-import re-locates every candidate and accepted record that cites the doc by its quote: a renamed heading, or a record with no `section`, is updated in place under the memory lock (metadata only, `sections_reanchored` in the report), while a heading whose date or stamp changed is left alone and listed as `sections_restamped` ("N fact(s) cite an older version of <doc> § <heading>"); retiring those facts is not part of this change, and existing stores keep their old subjects until a later migration. New `memory-phase34-sections` tests.

See [Adopting Project Memory](./project-memory/project-memory-adoption.md), [AI Providers](./project-memory/ai-providers.mdx), [Troubleshooting](./project-memory/troubleshooting.md), [Hooks And The Guard](./project-memory/hooks-and-guard.md), [Maintenance](./project-memory/project-memory-maintenance.md), [Memory configuration](./reference/memory-config.md).

## 2026-10-08: The skill mirror leaves the desktop app's synced skills alone

The Claude desktop app syncs organization skills into `.agents/skills/synced/`. `sync-skills --check`, the generic-workspace test and the pre-commit hook all counted those files as mirror drift, so every commit in a checkout opened by the desktop app failed. `sync-skills` would also have deleted the folder when it regenerated the mirror.

- **`synced/` is outside the mirror.** The check and the test skip it, and regenerating the mirror keeps it.

See [generated outputs](./reference/generated-outputs.md).

## 2026-09-28: The instruction patch leaves cited rules alone and replaces a passage whole

Run against a real project's `AGENTS.md`, `aw-memory instructions propose` produced a patch that would have silently deleted a method rule and kept the very sentence it existed to replace.

- **A rule that cites a doc is not a context instruction.** "**Pre-register before reading.** … read once at the count (`docs/analysis-guide.md` §5)" matched because the passage had a read verb, a doc path, and "first" somewhere in it. A passage now matches only when one sentence names the doc *and* asks to read it (or follows it with "Read it."), and a doc cited in parentheses or after "see" never counts. `instructions status` stops reporting such rules as passages still to replace.
- **The replacement covers the whole passage.** A start-of-session paragraph ending "Also load memory (see Project Memory Protocol); memory is seeded from these docs and the docs remain authoritative until the owner says otherwise" kept that sentence beside the new "load project context from memory". A later sentence in the passage that restates where context comes from now goes with the doc clauses.
- **A bold rule title is its own sentence**, so "**Check limits first.** The pool is described in `docs/venues.md`" no longer pairs the title's verb with the body's reference.

See [the scaffold template](./catalog/references/workspace/project-memory-scaffold-template.md).

## 2026-09-28: A correction can be rejected, and memory knows which day a fact is about (Phase 33)

The pilot's owner checked their live memory against the box config and found the corrections themselves were the problem. `review reject` failed on every one of the nine filed candidates, so a false correction could not be cleared — including one labelling a record that was right. All nine were false: each paired two statements that are both true about different subjects or different days. And a value lifted out of a dated analysis section was being answered as the live value, fifteen times off, because the documents mark eras and memory did not.

- **A correction can now be rejected.** A reconciliation candidate names the record it corrects in `supersedes`, and that link is what labels the record `PENDING CORRECTION` everywhere. Rejecting it used to append the rejected record to the ledger with the link still on it, which the ledger refuses: it requires both directions, and the record it named must never link back to a rejected claim. A rejection now drops the claim, the label goes with it, and the record stays current and unlabelled. `review accept` on such a candidate writes the links instead of failing (only `review supersede` worked before), and both merge paths were fixed with it.
- **A dispute needs the same subject, not the same numbers.** Two records are disputed only when they write the same configuration key as code, or the words their subjects share cover most of the shorter subject — and a subject term that is only a number no longer counts, which is what let two dated readings share "2026". Two `script` records that each cite a file the other does not are two tools, not a disagreement. On a copy of the pilot's store the three disputed pairs it was reporting drop to none, with nothing newly disputed, and the shape the detector exists for still fires when injected into all 3,002 of its current facts.
- **A fact the document dates carries that day.** Extracted from a change-log row, a dated heading, or a "written &lt;date&gt;" block, a fact now stores `as_of` and reads as `AS OF 2026-09-16: ...` everywhere. It follows the undated facts in "what is live or configured now", a current fact about the same setting is read before it, and two statements about different days never contradict each other. Words that mark currency rather than an era — "verified", "live since", a bare "since &lt;date&gt;" — are not era markers, so a live-config section verified this morning is still the present state. Facts already in memory keep no `as_of`; where their own subject or quoted row names a day, that day is used, so an existing store is protected without a re-import.
- **A deployed change outranks a pending line.** A dated entry recording a change as applied, deployed, landed, shipped, or released now outranks a line elsewhere marked pending, staged, planned, or scheduled, whichever is newer — the pilot's live-config table read PENDING DEPLOY for a change its change log had recorded DEPLOYED nine days earlier. It decides what reconciliation supersedes and which of the two a reader sees first, and both vocabularies are policy (`reconcile.applied_words`, `reconcile.pending_words`).
- **Measured on a copy of the pilot's store**, read-only, no model call: reconciliation findings 10 → 4 over 651 citing facts, with all nine of the owner's candidates gone and the one remaining being the case the check exists for (an undated live-config line with a later dated change about the same key); the three `quote gone` retirements unchanged; 30 sampled facts rendering byte-identical; 55 of 3,002 facts (1.8%) gaining an `AS OF` day, and they are the right ones.

See [Maintain project memory](./project-memory/project-memory-maintenance.md#facts-about-one-day) and [Memory configuration](./reference/memory-config.md#reconcile).

## 2026-09-23: Memory asks whether the documents still say it, and says when it has nothing (Phase 31)

Phase 30 caught a value that moved to another line of its own document. What it could not catch is the case the pilot's third verification called blocking: the value moved to a *different* document, in different words, and the sentence that corrects it restates the old number beside the new one. Every lexical test that reached that case also retired good facts — measured, 3 of 5 — so the question is now asked in language, and the answer is acted on only with evidence a machine verified.

- **`aw-memory reconcile` now checks live values against the documents.** For the current-value facts an agent acts on — a configured limit, a version, a roster, what is staged — it shows a model the lines the fact cites and the passages of the documents that best match it, and asks one question: do the documents still state this value, or do they now state a different one? A `superseded` answer changes memory only when the model returns a quote found verbatim in the current file at the lines it names, those lines carry every number and date of the replacement, and the replacement states a value the record does not. Then the usual supersession: a `retired` record, reviewer `auto`, citing both sides, with the replacement extracted from the quoted lines when memory does not already hold it. A claim without a verifiable quote, an unclear answer, and a malformed reply all escalate, and nothing is written — a model's word is not evidence.
- **It is bounded and it does not repeat itself.** One fact is one call, 25 per run (`reconcile.max_checks_per_run`), highest risk first. A fact confirmed as current is fingerprinted against the exact text it was judged on and costs nothing again until a document changes, so the next run moves on to the next facts instead of re-asking. `--fact <id>` checks one value now, `--ai off` (or `reconcile.ai: off`) leaves the deterministic checks alone, and a project with no AI provider gets a no-op that says so.
- **Memory says when it has nothing on a topic.** The same pass records every part of a "current state" section — a table row, a list item, a paragraph — that no accepted fact cites, and extracts from a few of them each run. Session start and search then add one line when your topic matches one: memory holds no accepted fact from that part of that document, so say so rather than answering from an older record.
- **Measured on a copy of the pilot's real store.** Read-only copies of its 4,382-record store, the pilot's own provider (`claude-cli`), 76 model calls at about 33 s each. Two of the five live values the third verification named are corrected — the startup floor, superseded by the 4.45 fact that was already sitting unreviewed in the inbox, and the landing arm shares, superseded by a replacement extracted in the same run. A third is confirmed rather than corrected, and two are coverage gaps memory has no fact for. On 28 live-value facts untouched by any of them: 20 confirmed, 5 escalated, 3 left alone, and **nothing superseded or disputed that should not have been**. The first version of the pass superseded three of those 28 wrongly; the three arithmetic rules that took them out are what shipped, each with a test built from the case that produced it.

See [Maintain project memory](./project-memory/project-memory-maintenance.md#the-live-state-pass) and [Memory configuration](./reference/memory-config.md#reconcile).

## 2026-09-23: Memory notices when a document moves past what it remembers (Phase 30)

A third independent check of the pilot measured 68% recall at agent defaults, 5% missing, and nothing contradicting the docs across three verifications — and still said "do not switch yet", for one reason: five current values were served as current days after the documents had moved past them. Editing a document so a value moves to a *different* line leaves the old record's citation verbatim, so the freshness check called all 2,114 accepted records fresh while memory answered with the old number.

- **`aw-memory reconcile` asks whether the document still says it.** For every accepted fact that cites a document: is the quote still anywhere in it, does a current fact of that document give a different value for the same labelled quantity, and does the document date a later line about the same setting. A quote that is gone, or a contradiction where exactly one current fact of the document states the same subject, is retired or superseded automatically — a `retired` record with reviewer `auto` citing both the old and the new evidence. Everything else, and every record a human or an agent reviewed, is filed as a review candidate that labels the record `PENDING CORRECTION` wherever it appears and keeps it out of session-start context. It runs at the end of `import docs`, so the nightly upkeep does it, and a re-import can now use the replacement it just extracted.
- **The contradiction detector no longer loses a subject as memory grows.** It used to skip any subject word naming more than 1% of accepted memory, so the more a project recorded about one subject, the less able it was to see that subject — on the pilot a live-ticket pair disagreeing by 15× left `doctor` between one doc re-import and the next. The ceiling no longer shrinks with the ledger, every qualifying pair is reported in a stable order by record id, and `doctor` and `report` print the first 20 and count the rest. The same narrow false-positive rules apply.
- **The session-start briefing stops tying on the import date.** A fact's date no longer counts when the importer read the file — the same day for every fact of one run — and ties break on whether the project has finished with the work (closed, retired, rolled back), which sorts last in "what is live now" and nowhere else, then on whether the record is the newest fact from its own document. `boot --explain` names both new signals. On a copy of the pilot's store a study closed two weeks earlier fell from rank 3 to rank 133 in "Current State".
- **Extraction may not claim more than it cites.** A faithful quote under a widened statement ("…for all 8 hosts, since 2026-08-18", where the cited lines say neither) passed every check, because the quote is genuinely there. Every number and date in a statement must now appear in the lines the fact cites, and the run report counts the facts dropped for it. On a copy of the pilot's store that is 6.4% of its accepted extracted facts, checked against the lines each quote sits on today.

See [Maintain project memory](./project-memory/project-memory-maintenance.md#document-reconciliation) and [Adopt project memory](./project-memory/project-memory-adoption.md).

## 2026-09-23: Memory ranks the answer first, and says when two records disagree (Phase 28)

A second independent check of the pilot found coverage was no longer what held memory back. Recall at agent defaults had gone from 29% to 55% while the ledger grew four and a half times, and eight of the twelve remaining misses were facts memory already held and simply did not rank for the way a person asks — three of them had been answered correctly when memory was smaller. Ranking was getting worse as memory got better.

- **Search ranks by what is rare, not by what is long.** The lexical scorer is now BM25F: a word is worth how rare it is in this project's memory, so an identifier decides the answer and "what", "is" and "the" decide nothing; long records no longer win by being long; the subject and tags count for more than the statement; and query words that sit next to each other in a record add a bonus. Identifiers split at `camelCase`, underscores, hyphens, dots and slashes and stay searchable whole or by part, and word forms fold together. A retired record scores half, so it is returned as the warning it is and never above the current tool. Measured against a read-only copy of the pilot's real store, recall@5 went from 0.68 to 0.97 and MRR from 0.58 to 0.83, and every one of the eight named misses came back. A new 324-record evaluation corpus, built so that ordinary words are useless for finding the answer, keeps it that way.
- **Two accepted records that disagree now say so.** The pilot served one wallet's live ticket as 0.30 and as 0.02 in the same result, both accepted, both unlabelled. A numeric disagreement between two current records is now found, labelled `DISPUTED` wherever either appears, and listed by `doctor` and `report` with the quantity and the two values. Search reads the newer, better-evidenced one first and still returns the other, so the disagreement is never hidden.
- **The session-start briefing picks better facts, and explains itself.** A date in the future is no longer read as freshness, so a retention setting expiring in December stops leading "what is live" and a SQL filter bounded at 2027 stops leading the traps. The standing operator boundary has to name who acts, so a one-off checklist item that happens to contain the word "never" no longer takes its place. A fact cited from a handoff, status, or changelog document counts as a handoff fact whatever its subject says. New: `aw-memory boot --explain` reports how many records each section had to choose from, the signals behind each pick, what it nearly chose instead, and why a section is empty.
- **`aw-memory import docs` with no paths stays inside the project.** It reads the project's tracked doc set — `context.human_docs`, docs already imported, and the root project docs — and never enters a nested checkout, a worktree, or a tool, build, archive, or output directory, or anything version control ignores. On the pilot the old default walked three other agent sessions' worktrees and imported 341 "docs" for a project with 16. New `--include` and `--exclude` globs, a dry run that lists exactly which files it would read, and `doc_import.max_new_docs` (50), which stops a run that would take on an unusual number of unseen docs with an error naming them.
- **A script is retired only when it says so.** The importer used to mark a script retired whenever the words "retired", "deprecated" or "legacy" appeared anywhere in the file, which caught thirteen of the pilot's most load-bearing tools by their own vocabulary and kept them out of `tool find` and off the free review path. Retirement now has to be declared in the script's own header comment, and the record quotes the line it acted on. Recording a retired tool by hand with the `retired-tool` tag still works.
- **`review auto --retry-escalated` makes progress.** It used to re-queue the same head of the list forever: five runs on the pilot returned byte-identical results for the same 25 items while 194 behind them were counted as "retried" and never reached. Each escalation is now retried once per unchanged input, and the summary says how many were re-run and how many still wait.

See [How agents use memory and docs](./project-memory/memory-and-docs.md), [Maintain project memory](./project-memory/project-memory-maintenance.md), [Adopt project memory](./project-memory/project-memory-adoption.md), and [Memory configuration](./reference/memory-config.md).

## 2026-09-21: Session start says what is live, and tool lookup says what a script does (Phase 26)

Draining the pilot's review backlog left two things standing: the session-start briefing had the right shape and picked the wrong facts, and the one review path that costs nothing could not be reached.

- **The briefing answers in order.** Session start now leads with what is live or configured now, then the operator boundary and the worst active traps, then what changed recently, then the invariants most likely to be broken, under headings that say what each section is for. An operator boundary is always shown when memory holds one, and a standing rule ("every `--send` is the operator's") comes before a one-off task.
- **Newer evidence wins, specifics win.** Records rank by the newest date they carry — on the record, on its evidence, or inside the text they quote — rather than by when they were written down, then by how specific the statement is. Near-identical statements collapse to one, so a topic repeated by four documents no longer fills the briefing.
- **`aw-memory review auto` sweeps the free work first.** Imported script inventory and commit artifacts are decided on machine-verified evidence with no reviewer call, so they now run before anything that costs one and get their own allowance of `--limit`. A re-imported script record that replaces nothing but an old placeholder is no longer treated as a risky supersession. On the pilot these candidates sat behind about 1,400 measurements and were never reached.
- **`tool find` says what the script is for.** Where a match still carries the importer's "Review imported script command ..." text, the purpose is read from the script's own header comment and shown in its place, labelled as read from the file. Nothing is written; the record still needs review.

See [How Agents Use Memory And Docs](./project-memory/memory-and-docs.md) and [Maintain project memory](./project-memory/project-memory-maintenance.md).

## 2026-09-21: Memory answers more of what it already knows (Phase 24)

An independent check of the pilot found memory accurate but hard to reach: it answered 29% of questions at agent defaults and 74% when unreviewed candidates were included, with nothing hallucinated. Most of the gap was one bug. These changes fix it and the defects around it.

- **Citations follow the text.** When a doc is edited, the line numbers a candidate cites go stale while its quote does not. Auto-review now moves each citation to where its quote is before checking it, following file renames, so the reviewer reads the right lines instead of whatever moved into them. A quote that is nowhere in the file is still reported as contradicted. `aw-memory review auto --retry-escalated` re-runs the escalations the old behaviour caused; escalations waiting on a real judgement call are left alone.
- **Fewer false escalations.** A high-risk fact the reviewer supports is accepted at 0.6 confidence when every citation was machine-verified, and at 0.7 otherwise, instead of a flat 0.8 (`auto_review.verified_evidence_min_confidence`, `auto_review.high_risk_min_confidence`). A quote that runs past its last cited line is no longer shown to the reviewer cut in half.
- **A pending retirement is visible.** An accepted record that an unreviewed candidate retires or contradicts is labelled "PENDING CORRECTION ... treat as disputed" everywhere it appears, counted by `doctor` and `report` as stale, and the candidate correcting it is reviewed before everything else.
- **Session start reads like a briefing.** It leads with the handoff, the operator boundary, and the newest trap, fills the rest evenly across sections so a long trap list cannot crowd out the invariants, orders by recency rather than record id, and leaves out facts about documents and records with a pending correction.
- **`tool find` returns tools.** Real entry points rank above tests, fixtures, and records still carrying the importer's placeholder text, and re-importing scripts now replaces those placeholders instead of skipping them.
- **`aw-memory import docs --dry-run` costs nothing.** It plans: the rules run, the model is never called, and the report says how many AI calls a real run would spend. Runs also report the share of AI facts dropped by the quote check, and `review auto` and the digest report escalations by cause.

See [Maintain project memory](./project-memory/project-memory-maintenance.md) and [Memory configuration](./reference/memory-config.md).

## 2026-09-19: Docs change with the code (Phase 22)

- New check, `node scripts/docs-impact.mjs`: a change to scripts, hooks, CI, or canonical sources must also update one of the docs pages that describe it and this changelog, unless it only touches tests, fixtures, or whitespace, or the commit says `Docs-Impact: none — <reason>`. It lists the pages to update. A new `commit-msg` Git hook runs it on every commit, and CI runs it on every pull request and push to `main`. The map from code to pages is `.aw_registry/quality/docs-impact-map.json`. See [Writing docs](./contributing/writing-docs.md).
- `node scripts/docs-impact.mjs --references`, in the pre-commit hook and CI, fails when a hand-written page names a script, option, `aw-memory` command, or repository path that no longer exists, or when a script is missing from the [Scripts](./reference/scripts.md) page.
- Claude Code and Codex sessions in this repository get a Stop hook (`.claude/settings.json`, `.codex/hooks.json`) that asks the agent once per session to update the listed docs before it finishes.
- The engineering rule on documentation now reads: any change to code, scripts, hooks, CI, configuration, or canonical sources updates the matching human docs and the changelog in the same change, with docs written for humans.
- New page: [Writing docs](./contributing/writing-docs.md), the style guide for these docs. The pull request template asks for docs and a changelog entry.
- `./.githooks/install.sh` now also works in a linked Git worktree.

## 2026-09-19: Agents take project context from memory (Phase 21)

- New global rule, Project Context, in every generated instruction file: in a project with memory, facts, state, traps, decisions, and handoff come from memory; `AGENTS.md` and `CLAUDE.md` govern how to work; docs are for humans and read only when the user asks, or to update them; a behaviour change updates the related docs and memory. See [How Agents Use Memory And Docs](./project-memory/memory-and-docs.md).
- `aw-memory instructions propose|apply|status`: a patch that replaces only the passages in `AGENTS.md` or `CLAUDE.md` that tell agents to read docs first, and adds the protocol section. `apply --yes` backs files up and refuses any file changed since the proposal. The scaffold writes the same proposal.
- Hooks: `context.docs_access` (`off`, `warn`, `block`; the scaffold writes `warn`) notes or refuses reads of human docs the user did not ask for, with reads allowed after an explicit request or while updating a doc (`aw-memory docs intent <path>`). A new `UserPromptSubmit` hook and `Read|Grep|Glob` matcher come with `aw-memory hooks install`. At stop, the agent is asked once to update docs that describe files it changed.
- Boot context lists handoff, traps, invariants, operator actions, and recent decisions first, ends with a memory coverage line, and no longer shows doc placeholder records, which `import docs` now retires automatically once their doc is fully covered.

## 2026-09-19: Project memory holds the facts from your docs (Phase 20)

- `aw-memory import docs` now imports typed facts (traps, invariants, decisions, operator actions, commands and workflows, open questions, results, failed approaches), each citing its lines with a verbatim quote, instead of one placeholder per file. Rules run always; AI extraction runs through the same AI as auto-review, and a fact whose quote is not at its cited lines is dropped. Runs are capped and resume where they stopped; `.aw/memory/doc-coverage.json` records what each doc contributed. `--placeholder` keeps the old import. See [Import docs as facts](./project-memory/project-memory-adoption.md#import-docs-as-facts).
- Auto-review takes the most valuable candidates first (`auto_review.priority`) and accepts verified script and commit inventory without a reviewer call (`auto_review.inventory_without_ai`).
- Fixes from the first pilot: the guard sees commands behind `env`, `time`, `nohup`, `sudo`, `xargs`, `bash -c`, `ssh host '...'`, and `$(...)`; README subjects no longer collide; `doctor` counts inbox candidates; each review records its own time and duration; a run's time box defers instead of escalating and leaves time for embeddings; the nightly job survives a Homebrew node upgrade and logs to `.aw/memory/cache/schedule.log`; hooks in a Git worktree never write the main checkout's memory; session start names a command that works (`.aw/bin/aw-memory`); the scaffold excludes the cache locally; and the test-file count skips nested worktrees.

## 2026-09-19: Superseding keeps the record type

- `aw-memory review supersede` now keeps the candidate's own type instead of storing it as `supersession`. Re-recording a stale trap and superseding the old one, as the review digest advises, leaves a trap the guard still warns on. The [quickstart](./project-memory/quickstart.mdx) no longer needs a separate `supersession` record for this.

## 2026-09-19: Installers keep your files

- The installers no longer delete what is already at the eight user-level paths. A link that already points into the clone is left unchanged, so re-runs are idempotent; anything else (your own `~/.claude/CLAUDE.md`, a skills folder, a link elsewhere) is renamed to `<path>.aw-backup-<UTC timestamp>` and reported. The uninstallers list those backups with the command to restore each ([Restore your previous files](./getting-started/uninstall.mdx#restore-your-previous-files)).

## 2026-09-19: Docusaurus docs site

The documentation moved from a Hugo site to the Docusaurus 3 site in `website/`, built from the same canonical sources as everything else.

- Docs site skeleton beside the old site: pinned Docusaurus 3.10.2, offline search, Mermaid, strict broken-link checks, and site URLs from `DOCS_SITE_URL`, `DOCS_BASE_URL`, and `DOCS_REPO_URL` (`3470a9b`).
- Existing pages moved into `website/docs/` with their Git history, and the Hugo site removed (`c80f5ba`, `8b3dbea`).
- Generated catalog: one page per skill and reference, category and phase pages, the engineering rules, the memory CLI, and the memory MCP tools, from `node scripts/sync-docs.mjs` with a `--check` mode in CI and the pre-commit hook (`c2079c8`).
- Getting Started, Concepts, and per-agent Guides (`302e3ff`).
- The Project Memory section: overview, quickstart, hooks and the guard, MCP server, maintenance, AI providers, federation, and troubleshooting (`a15f261`).
- Reference and Contributing sections, this changelog, and a test that every page is in a sidebar and that the memory configuration defaults match the code (`295d04d`).
- GitHub Pages deployment workflow, off until the repository variable `DOCS_DEPLOY_ENABLED` is `true` ([Deployment](./contributing/docs-site.md#deployment)). The skill eval runner now names a missing expected file instead of crashing, and the installability smoke test checks for the current home directory and clone path instead of one hardcoded user path.

## 2026-09-19: Project memory

A local, cited, reviewable memory of a project's decisions, traps, scripts, and open questions, driven by `node scripts/aw-memory.mjs` and an MCP server. Built in phases; the design is in the [system plan](./project-memory/design/project-memory-system-plan.md).

- Phases 0 to 11: the append-only ledger and schema validation, redaction, the SQLite full-text index, boot context, search, tool lookup and projections, candidate-only importers and the review queue, the MCP server, the pre-action guard with a project policy, session close, docs marker blocks and drift checks, retrieval adapters, the health report, export and import, opt-in cross-project sharing, the scaffold command, and five workspace skills (`4655ebc`).
- Phase 12: automatic Claude Code, Codex, and Git hooks (`a7d0d0f`).
- Phase 13: evidence verification and automatic review (`f206bd3`).
- Phase 14: evidence freshness and automatic recheck (`2b9df33`).
- Phase 15: meaning-based retrieval and AI judgement (`e6222f5`).
- Phase 16: scheduled nightly upkeep (`ae89568`).
- Phase 17: safe concurrent writes and self-repair (`1059f59`).
- Phase 18: the owner's own AI with no mandatory API keys: a configured endpoint, the Claude Code CLI, or the Codex CLI (`de22af9`).

## 2026-09-17: Answer shape

- Agent instructions now require the full technical answer followed by a short plain-language summary (`33f3b37`).

## 2026-09-03 to 2026-09-04: Skill naming and phases

- Mirrored skills are named `aw-<category>-<slug>`, the registry gained the `phases` field, and the mirror publishes a catalog by category and task phase (`5ea65fb`, `b9657c8`).
- The installer also links the mirror into `~/.cursor` (`9dc297d`).
- New `project-docs-scaffold` workspace skill (`5a3d39c`).
- Four generic team rituals moved from the mobile domain into `workspace` (`2c38fc7`).
- CI generates the mirror before checking it (`1030981`).

## 2026-07-14: Compiled rules

- Engineering rules moved into `.aw_rules/rule-manifest.json` and are compiled into every generated instruction file, so agents follow them without loading them (`b6d3dd8`, `6b0451c`).
- The simplification ladder became one canonical reference plus an always-on rule (`b9165f5`).
- Overlapping skills merged: platform and mobile pull request flows, test scenarios and test data, the rules skill into repository rule generation, and review skills pointed at shared security and performance checklists (`54ded1c`, `9560321`, `fe14a7f`, `68ca5a4`, `61cd7a1`).
- Stricter skill quality checks: banned phrase patterns, description length, duplicate descriptions, and repeated-line detection across skills; 19 skill descriptions rewritten as a trigger plus a concrete scope (`7ac8c53`).

## 2026-07-02 to 2026-07-03: Generic workspace and validation

- The initial project-neutral workspace (`b4e77f3`).
- Registry restored domain by domain from a backup workspace in portable form: workspace, platform core, services, design, review, SDET, frontend, and data, and mobile workflow, Flutter, quality, and product (`b81568b` to `c3e2441`, `88601fc`), then further portable skill waves (`57cc1a2`, `b1833f6`, `8b54645`, `14b0957`, `970621a`) and framework skills for FastAPI, Next.js, and React (`8f5193b`).
- Validation foundation: shared registry validation, source-of-truth registry docs and tests, the skill quality rubric, deterministic evals, the installability smoke test, reports, and lifecycle metadata (`c843ad7`, `64f3e76`, `6f747da`, `1a21fc1`, `8975cf6`, `1a37361`, `2212310`).
- Universal authoring principles as rules (`2e5645a`) and simplification defaults across skills (`fad34ef`).
- The source-only install flow: generated files are no longer committed, and the installers generate and link them (`8159615`).

## Adding an entry

Every release adds an entry at the top, in the same pull request as the change, using the format in [Release procedure](./contributing/release-procedure.md#changelog-entry-format): a `## <date>: <milestone>` heading, one or two sentences on what changed and why, then **Added**, **Improved**, **Fixed**, **Removed**, and **How to use** bullets as they apply. Say what changed from the reader's side and add the pull request number once it exists. Entries before 2026-12-03 use an older free-form style. Routine fixes and internal refactors do not need an entry.
