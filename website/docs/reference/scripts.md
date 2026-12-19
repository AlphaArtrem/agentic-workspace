---
title: Scripts
description: Every script in scripts/ and .githooks/, with what it does, when to run it, and what it reads and writes.
keywords: [scripts, sync-skills, sync-rules, sync-instructions, sync-docs, docs-impact, validate-skill-quality, run-skill-evals, installability smoke test, installer, pre-commit, aw-memory]
---

# Scripts

Every script runs with plain Node.js (20 or newer) from the repository root, or with Bash or PowerShell for the installers. None of them has npm dependencies; only the docs site in `website/` does. Scripts that have a `--check` mode write nothing in that mode and exit 1 when the generated files differ from what they would write.

## Install and uninstall

### `install-aw-unix.sh` and `install-aw-windows.ps1`

```bash
bash scripts/install-aw-unix.sh [--claude-auto-memory off|keep]
```

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-aw-windows.ps1 [-ClaudeAutoMemory off|keep]
```

- **Does**: requires `node`, runs `sync-rules`, `sync-instructions`, and `sync-skills`, links the shared assets, Claude subagents, Copilot instructions/skills/subagents (`~/.copilot/copilot-instructions.md`, `~/.copilot/skills`, `~/.copilot/agents/<name>.agent.md`, `~/.copilot/instructions/aw-<domain>.instructions.md`), Cursor subagents (`~/.cursor/agents/<name>.md`), OpenCode instructions/references/skills/subagents (`~/.config/opencode/{AGENTS.md,references,skills,agents/<name>.md}`), and Antigravity instructions/rules/subagents, and copies Codex role files into the Codex home `agents/` directory. It prints the installed paths and instructions for registering the optional memory MCP server.
- **When**: first setup, and after pulling changes to skills or instructions. See [Install](../getting-started/install.mdx).
- **Reads**: the canonical sources, `AW_HOME` (default `$HOME`, or `%USERPROFILE%` on Windows), `CODEX_HOME` (default `.codex/` under `AW_HOME`), `GEMINI_CONFIG_DIR` (default `.gemini/config` under `AW_HOME`), and `OPENCODE_CONFIG_DIR` / `XDG_CONFIG_HOME` (default `.config/opencode` under `AW_HOME`).
- **Also**: runs `aw-skills.mjs apply --user` to merge the skill listing overrides into `~/.claude/settings.json` (backed up first) and `--target antigravity` to register `.agents/skills` in `~/.gemini/config/skills.json`, runs `aw-memory.mjs hooks install --user` across `claude`, `codex`, `cursor`, `copilot`, `antigravity`, and `opencode`, runs `aw-memory.mjs schedule install --global` on non-CI runs to configure the single global nightly upkeep job (and migrate any legacy per-repo schedules into `~/.aw-memory/projects.json`), runs `aw-skills.mjs hooks install --user` across `claude` and `antigravity` to add the routing nudge hook, runs `aw-skills.mjs hooks install --user --target <claude|codex|antigravity> --health` to add the cached `SessionStart` hook-health check, runs `aw-skills.mjs hooks install --user --rtk --target <claude|codex|cursor|copilot|antigravity|opencode>` when `rtk` is on `PATH`, runs `scripts/lib/vscode-jsonc.mjs install` to enable VS Code `"chat.useAgentsMdFile": true` when unset or not `false` (JSONC-safe, tracked in `aw-added-settings.json`, zero MCP), runs `aw-model-split.mjs install --user` to add the Sonnet-main and Opus-advisor hooks (and `"model": "sonnet"` when no model is set), runs `scripts/lib/vm-guard-install.mjs install --home <AW_HOME>` to add the fail-closed VM guard to every installed app (replacing the earlier per-app guard scripts, backed up first), and writes `aw-memory`, `aw-skills`, and `token-bench` wrappers to `~/.agents/bin` and removes only installer-owned legacy `mnema` wrappers (it prints a PATH line if needed and never edits shell profiles). When `~/.claude` exists and `autoMemoryEnabled` is not already `false`, interactive runs prompt `[Y/n]` to turn off `autoMemoryEnabled` and `autoDreamEnabled` and run `aw-memory.mjs import claude-auto`; non-interactive runs default to `keep` unless `--claude-auto-memory off|keep` (Unix) or `-ClaudeAutoMemory off|keep` (PowerShell) is passed, and `claudeAutoMemory` changes are recorded in `~/.claude/aw-added-settings.json` so the uninstallers restore or remove only AW-written keys. The uninstallers undo these. Opt-in: `install-aw-unix.sh --mcp-clients <csv>` (or `--mcp-clients=<csv>`) and `install-aw-windows.ps1 -McpClients a,b` register the memory MCP server in exactly those clients (`claude-code`, `claude-desktop`, `codex`, `antigravity`, `vscode`, `cursor`, `opencode`, `copilot-cli`) through `aw-memory setup --mcp-clients`; without it no MCP entry is written. A failed registration warns and the installer exits non-zero after finishing. The uninstallers remove exactly the clients listed in `~/.aw-memory/mcp-clients.json`; a failed removal warns, the uninstall continues, and it exits non-zero.
- **Writes**: the generated instruction files and mirror, links to shared assets and Claude/Copilot/OpenCode/Antigravity customizations, regular Codex role files, the OpenCode v2 plugin under `~/.config/opencode/plugins/aw-memory/`, and VS Code user `"chat.useAgentsMdFile": true` (tracked in sibling `aw-added-settings.json`). A re-run leaves links to the clone unchanged at paths that still use links and updates copies with the generated role header. The installer moves custom files it needs to replace to `<path>.aw-backup-<UTC timestamp>` and reports the backup, keeping at most the 3 newest `.aw-backup-*` entries per target path (automatically pruning older `.aw-backup-*` copies across managed directories while leaving non-`.aw-backup-` files untouched).
- **Codex, Antigravity, Cursor, Copilot, and OpenCode hooks**: the installers add user-level AW memory and RTK hooks to `$CODEX_HOME/hooks.json`, `$GEMINI_CONFIG_DIR/hooks.json`, `~/.cursor/hooks.json`, `~/.copilot/hooks/aw-hooks.json`, and `~/.config/opencode/plugins/aw-memory/` (plus the routing nudge in all five, `"aw-skill-nudge"` in Antigravity, and `"aw-health"` in Codex, Antigravity, Cursor and Copilot). The uninstallers remove those AW entries while preserving third-party hooks and plugins.

### `uninstall-aw-unix.sh` and `uninstall-aw-windows.ps1`

```bash
bash scripts/uninstall-aw-unix.sh
```

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\uninstall-aw-windows.ps1
```

- **Does**: removes workspace symlinks, Codex role copies carrying the generated header, user-level hooks and shims, the global nightly upkeep schedule via `aw-memory.mjs schedule uninstall --global` (migrating any legacy per-repo schedules into `~/.aw-memory/projects.json` before removing them), and files generated inside the clone. It lists the retained installer backups (`<path>.aw-backup-*`, up to the 3 newest kept per target by the installer) with the command to restore each.
- **When**: to remove the workspace from a machine. See [Uninstall](../getting-started/uninstall.mdx).
- **Reads**: `AW_HOME`, `CODEX_HOME`, `GEMINI_CONFIG_DIR`, and `OPENCODE_CONFIG_DIR` / `XDG_CONFIG_HOME`.
- **Writes**: deletes only. It leaves `.aw_rules/AGENTS.md` (committed) and the now-empty `~/.agents`, `~/.claude`, `~/.codex`, `~/.cursor`, `~/.copilot`, `~/.config/opencode`, and `~/.gemini/config` folders.

## Generators

Each generator is deterministic: running it twice produces the same bytes. See [Generated outputs](./generated-outputs.md) for every output in one table.

### `sync-rules.mjs`

`node scripts/sync-rules.mjs [--check]`

- **Does**: validates the rule manifest (unique ids, known severities and domains, non-empty statements, registered references) and compiles the rules digest.
- **When**: after editing `.aw_rules/rule-manifest.json`.
- **Reads**: `.aw_rules/rule-manifest.json`, `.aw_registry/registry.json`.
- **Writes**: `.aw_rules/AGENTS.md` (committed).

### `sync-instructions.mjs`

`node scripts/sync-instructions.mjs [--check]`

- **Does**: joins the canonical instructions and the compiled rules digest into every repo instruction file, builds the small user-level files (`.agents/global/CLAUDE.md` and `.agents/global/GEMINI.md`, all three capped at 4,300 bytes; `AGENTS.md` keeps only the Always, Never and Security rules and points to the per-domain rule files), writes path-scoped `.agents/rules/aw-<domain>.md` (Claude Code) and brace-expanded `.agents/antigravity-rules/aw-<domain>.md` (`trigger: glob`, Antigravity) per domain with `domainPaths`, mirrors the canonical subagents into `.agents/claude-agents/`, writes Antigravity-native subagents into `.agents/agents/`, Codex role files into `.agents/codex-agents/`, Copilot `.agent.md`, Cursor and OpenCode subagents into `.agents/{copilot,cursor,opencode}-agents/`, Copilot path rules (`applyTo`) into `.agents/copilot-instructions/`, and `.agents/rules-compact.json` (each path-scoped domain's rules in at most 700 characters, with brace-expanded globs), and removes stale rule, agent, and role files. Fails when an agent names a Claude model with no Codex or Antigravity equivalent, when the digest is over 8 KiB, or when a cap is exceeded. `--check` fails when any output is stale.
- **When**: after editing the instruction source or the rule manifest (run `sync-rules` first).
- **Reads**: `.aw_registry/workspace/instructions/agent-workspace.md` and `global.md`, the rule manifest, the registry.
- **Writes**: `AGENTS.md`, `CLAUDE.md`, `AGENT.md`, `.cursor/rules/agentic-workspace.mdc`, `.agents/global/`, `.agents/rules/`, `.agents/antigravity-rules/`, `.agents/agents/`, `.agents/claude-agents/`, `.agents/codex-agents/`, `.agents/copilot-agents/`, `.agents/cursor-agents/`, `.agents/opencode-agents/`, `.agents/copilot-instructions/`, `.agents/rules-compact.json` (all gitignored).

### `sync-skills.mjs`

`node scripts/sync-skills.mjs [--check]`

- **Does**: rebuilds the mirror from the registry: one `aw-<category>-<slug>/SKILL.md` per skill (plus any files beside the canonical `SKILL.md`, copied verbatim) with its links rewritten to mirror paths, a verbatim copy of each reference, and a README catalog grouped by category and phase. Without `--check` it deletes and rewrites both directories, then verifies them.
- **When**: after adding, renaming, or editing a skill or reference.
- **Reads**: `.aw_registry/registry.json` and every registered file.
- **Writes**: `.agents/skills/`, `.agents/references/`, and `.agents/skill-overrides.json` (the generated Claude Code `skillOverrides`, checked by `--check`).

### `aw-skills.mjs`

`node scripts/aw-skills.mjs report | apply --user [--target claude|antigravity] | hooks install|uninstall|status --user [--target claude|codex|cursor|copilot|antigravity|opencode] [--health|--rtk] | doctor hooks [--project <dir>] [--json] [--fix-safe] | find "<query>" | use <stack...>`

- **Does**: `report` estimates the Claude Code skill-listing size, `apply --user [--target claude|antigravity] [--remove]` merges or removes the generated `aw-*` `skillOverrides` in `~/.claude/settings.json` (default `claude`) or registers/removes `.agents/skills` in `~/.gemini/config/skills.json` (`antigravity`), `hooks install|uninstall|status --user` manages the routing nudge hook (`claude` or `antigravity`, via `skill-nudge-install.mjs` using `stableNodePath` on Antigravity so commands avoid versioned Cellar Node paths), `--health` manages the `SessionStart` hook-health check (`claude`, `codex`, `cursor`, `copilot`, or `antigravity`), `--rtk` conditionally wires a fail-open `rtk` `PreToolUse` rewrite hook (`claude`, `codex`, `cursor`, `copilot`, `antigravity`, or `opencode`; `preToolUse` with `Shell` matcher in `~/.cursor/hooks.json` for `cursor`, `preToolUse` in `~/.copilot/hooks/aw-hooks.json` for `copilot`, and `~/.config/opencode/plugins/aw-memory/rtk.json` for `opencode` unless a third-party OpenCode RTK plugin is already present) when `rtk` is on `PATH` while preserving any user-added `rtk` hook, `doctor hooks` inspects configured hook files across Claude Code, Codex, Antigravity, Cursor (`~/.cursor/hooks.json` and `<project>/.cursor/hooks.json`), Copilot (`~/.copilot/hooks/*.json` and `<project>/.github/hooks/*.json`), and OpenCode (`~/.config/opencode/plugins/` and `<project>/.opencode/plugins/`, validating AW plugin markers, pinned `NODE_BIN`/`CLI_BIN`, Cellar Node paths, and `rtk.json`) and recent Claude transcript `hook_non_blocking_error` counts (`--fix-safe` repairs or removes only broken AW-owned entries, including rewriting Cellar `NODE_BIN` in the AW OpenCode plugin entrypoint), emits an advisory `unguarded_external_rtk_hook` notice for any unguarded user-managed `rtk` hook without altering it, and emits a read-only `idle_worker_processes` notice (never killing processes) on macOS/Linux when agent CLI worker processes (`claude`, `codex`, `cursor-agent`, `copilot`, `opencode`, `agy`) exceed 2h elapsed time and 150 MB RSS (skipping gracefully on Windows or when `ps` is unavailable), `find` searches skills and references by keyword (top 3 by default), and `use` enables stacks for one project. Details in [Skill tiers](../concepts/skills-and-naming.md#skill-tiers).
- **When**: run by the installers and uninstallers; run `report` to see the saving, `doctor hooks` to check hook health, and `use` when a project needs a stack in full.
- **Reads**: `.agents/skill-overrides.json`, the registry, and the Claude, Codex, Cursor, Antigravity, Copilot, or OpenCode config files.
- **Writes**: only the settings or manifest file you point it at (default `~/.claude/settings.json`, `$CODEX_HOME/hooks.json` for `--target codex --health|--rtk`, `~/.cursor/hooks.json` for `--target cursor --rtk`, `~/.copilot/hooks/aw-hooks.json` for `--target copilot --rtk`, `~/.config/opencode/plugins/aw-memory/rtk.json` for `--target opencode --rtk`, or `~/.gemini/config/{skills,hooks}.json` for `--target antigravity`), the sibling `aw-added-settings.json` tracking AW-owned entries, or the project's `.claude/settings.local.json`.

### `aw-health-hook.mjs`

Run by Claude Code, Codex (`--codex`), Antigravity (`--antigravity`), Cursor (`--cursor`) and Copilot (`--copilot`) on `SessionStart` (`sessionStart` in Cursor and Copilot), not by hand: the hook that `aw-skills hooks install --user --health` adds.

- **Does**: reads `~/.cache/aw-skills/health.json` (`AW_HEALTH_CACHE_PATH` overrides). When the cache is under 24 hours old and healthy (with no pending notice), exits 0 immediately with empty stdout (`{}` on Antigravity, Cursor and Copilot) and zero model tokens. When missing or stale, runs `hook-health.mjs` (2-second budget) and updates the cache; when unhealthy or when an advisory notice is present—such as `~/.claude` existing with `autoMemoryEnabled !== false` (`claude_auto_memory_enabled`) or long-lived high-RSS agent CLI workers (`idle_worker_processes`)—emits a user-only notice (at most 300 characters, once per 24 hours) via `systemMessage` on Claude/Codex or `injectSteps[].systemMessage` with empty `systemMessage` and `metadata.user_markdown` on Antigravity so the model pays zero tokens. Cursor and Copilot have no user-only channel at session start, so there the notice goes to the model (`additional_context` on Cursor, `additionalContext` on Copilot), which tells the user.
- **Reads**: `~/.cache/aw-skills/health.json` and, on cache refresh, local hook configs and recent Claude transcripts. `AW_HOOK_HEALTH=off` silences it.
- **Writes**: `~/.cache/aw-skills/health.json` (best-effort, fail-open). Never exits non-zero.

### `aw-vm-guard-hook.mjs`

Run by every app's `PreToolUse` hook (Claude Code, Codex, Antigravity, Cursor, Copilot, OpenCode), not by hand: `node scripts/aw-vm-guard-hook.mjs [--harness claude|codex|cursor|copilot|opencode|antigravity] [notice]`.

- **Does**: checks one tool call with `scripts/lib/vm-guard.mjs` and denies anything that reaches the local virtual machine, its app, the folders shared with it, or the vault user's home (the exact list is in that file). It resolves paths against the working directory, follows `cd` chains, nested `bash -c` / `python -c` / `node -e` payloads up to three levels, symlinks (via the deepest existing ancestor) and Windows drive and `\\?\` paths, and blocks commands that start, stop or control the VM app or quit the protected desktop apps. It judges what a call does, not what its text mentions: a control tool counts only in command position (also after `sudo`, `env`, `xargs`, `timeout` or find's `-exec`), and a folder counts only as a path argument or redirect. Text that does not run is ignored: echo and printf arguments, grep, rg, sed and awk patterns, message and note flag values (`-m`, `--result`, `--body` ...), `aw-memory` notes, and heredoc bodies. Text that can run is still checked: `$(...)` and backticks, and heredocs, here-strings or echo output fed to a shell or interpreter. In interpreter code, each string literal is judged as a command. As a backstop, the VM's tool and folder names are also scanned in the live words (not patterns, messages or data heredocs), in heredocs the parser cannot close, in heredoc, here-string or echo text that reaches any program other than a passive reader such as `cat`, `grep`, `tee`, `pbcopy`, `git` or `aw-memory` (awk and sed with a `-f` program file, and git with a `!` alias, a hooks or pager setting, or hooks written earlier in the command, are not passive) (for Python, Perl, Ruby or Node code, minus its prose strings), in skipped text (sed scripts, patterns, messages, notes) once a later statement runs a shell, an interpreter, a path-named program, xargs with no known reader after it, or a substitution as its command word, in echo, heredoc or written text (or a `git config` / `gh alias` change) when any later command in the same command line can run a program, i.e. anything other than inert tools like `cat`, `ls`, `chmod` or `grep`, in `rg --pre` values, sed `e` scripts, and a script written and run in the same command; sed `r`/`w` paths, awk string literals and Perl/Ruby `qx{}`/`%x()` strings are checked too. Edit, Write and Read check only the target path, never the content, and every app uses the same matcher. The project's own scripts and docs outside the shared folders stay allowed. Unparsable input, empty input, a payload with no tool name, a shell-like call (`Bash`, `shell`, `powershell`, `exec_command`, `local_shell`, `run_command`, `run_in_terminal`, `terminal` and similar) with no recognisable command, or an internal error denies. The hook and `vm-guard.mjs` share one list of shell-like tool names. Names match without regard to case, `_` or `-` (Copilot's `runInTerminal` is `run_in_terminal`). It is a tripwire for accidental access, not a sandbox: wildcards, shell variables, copying the project elsewhere first, and recursive searches started from a parent folder of the project are not caught. `notice` prints the static SessionStart notice (byte-identical on every call; `{}` for apps without a context channel).
- **Writes**: nothing. Denies with exit 2 and a reason on stderr (Claude Code, Codex) or with the app's own deny JSON.

### `scripts/lib/vm-guard-install.mjs`

`node scripts/lib/vm-guard-install.mjs install|uninstall|status [--home DIR] [--json]`

- **Does**: the guard belongs to the machine that runs the VM. `install` first checks for a VM on this machine (the `tor_vm` project folder under `~/Desktop/workspace`, UTM's container, or `/Users/Shared/torvm-handoff`; only that the folder exists, never what is in it). With none, it adds nothing, removes any AW guard an earlier install left (your other hooks and the earlier per-app guards are left as they are) and prints `no tor-vm on this machine`. An entry counts as the guard only when it carries the `AW_VM_GUARD` marker or names `aw-vm-guard-hook.mjs`, so AW's skill-nudge hooks, which share the `--harness <app>` flag, are never removed. `AW_VM_GUARD=on` forces the guard and `AW_VM_GUARD=off` disables it. With a VM, `install` adds the guard to each app whose config folder exists: `~/.claude/settings.json` (`PreToolUse` plus the SessionStart notice), `~/.codex/hooks.json`, `~/.gemini/config/hooks.json` (bundle `aw-vm-guard`), `~/.cursor/hooks.json`, `~/.copilot/hooks/aw-hooks.json`, and the OpenCode plugin `~/.config/opencode/plugins/aw-vm-guard/`. Earlier per-app guard entries are swapped out in the same write, after the files are copied to `~/.cache/aw-vm-guard-backups/<UTC timestamp>/` with a `manifest.json`. A re-run changes nothing. The POSIX command exits 2 when the hook script is missing, so a broken install blocks instead of allowing. `uninstall` removes the AW entries and restores the earlier entries from the backup. Codex asks you to review the changed hooks once in `/hooks`.

### `scripts/lib/aw-mcp-overlay.mjs`

Loaded by `scripts/aw-memory-mcp.mjs`, not run by hand.

- **Does**: passes five read-only AW tools to mnema's `startMcpServer` overlay: `aw_skill_find` (search skills), `aw_skill_read` (one installed skill's `SKILL.md`, capped at 64 KiB), `aw_rule_for_path` (the always and never rules plus the domain rules whose globs match a repo-relative path), `aw_advisor_consult` (returns the advisor role text and a decision-packet template so the client's own model answers; it calls no model and starts no process) and `aw_health_status` (hook health codes and counts, no paths or commands; applies no fixes).
- **Writes**: nothing.

### `scripts/lib/skill-docs.mjs`

Shared by `aw-skills.mjs` and the MCP overlay, not run by hand. Holds `loadSearchDocs`, moved from `scripts/aw-skills.mjs` with no behaviour change.

### `scripts/lib/process-supervisor.mjs`

Shared by `model-split-hook.mjs` and `token-ab.mjs`, not run by hand.

- **Does**: spawns children in their own process group (POSIX `detached`; Windows `windowsHide`), kills the whole group (`process.kill(-pid)`, then SIGKILL after a grace period; Windows `taskkill /T /F /PID`), never signals pid 0, 1 or itself, cleans up tracked groups on exit and on SIGINT/SIGTERM/SIGHUP, and starts a detached deadline watchdog that kills the group even if its parent is SIGKILLed. `sameRealPath` compares paths through `realpath` (macOS `/tmp` vs `/private/tmp`).

### `aw-swarm.mjs` (`aw-memory swarm`)

Run as `aw-memory swarm <command>`; `scripts/aw-memory.mjs` routes `swarm` here before Mnema.

- **Does**: `hardware` prints the worker cap; `profiles` lists worker profiles and which are cooling down; `run --plan <file>` runs a swarm; `status`, `check-merge` and `prune` read or tidy one thread's `swarm-state.json`. The plan file (`{ "threadId", "wave1": [{ "id", "prompt", "profileId" or "tier", "name"?, "description"? }], "wave2": [...] }`, at most 16 tasks a wave, prompts up to 100,000 characters, `name` up to 60 and `description` up to 300 characters, both shown on the board) is validated before anything runs. Exit codes: 0 done, 1 refused or failed (`check-merge` refused), 2 usage error.
- **Tiers**: a task names a `profileId` or a `tier` (`deep`, `standard` or `fast`); when both are given, `profileId` wins. A tier picks the first available profile of that tier in registry order, and a tier with no profile fails that task with `no_profile_for_tier`. A tier-only task therefore needs a profile in `~/.aw-memory/worker-profiles.json` that declares `tier`; the built-in profiles declare none, so use `profileId` otherwise. The critic prefers a deep-tier profile, still from a different model family than the worker. `aw-memory swarm` help lists the same `tier` values.
- **Exit code**: `0` done, `1` refused or failed, `2` usage error. `run` exits `0` only when every task ended `done`; it exits `1` when any task failed or was killed, including a partial failure where other tasks succeeded, or when wave 2 was refused by the concurrency check. Read the per-task result from `--json` (unchanged) to tell which. `check-merge` exits `1` when the merge is refused.
- **Output**: one summary line, or `--json`. Profiles show a relay's `base_url_id` (host and port) and the name of its key variable, never a key or a full URL. `profiles` also shows each profile's family, tier and capabilities (`default`, `enforced` or `attested`, see `worker-registry.mjs` below); the plain output reads like `oc-nano [opencode/local/fast] readOnly(enforced),sandboxedReader(enforced) available`.
- **Worked example (opencode as a read-only reviewer)**: `~/.aw-memory/worker-profiles.json`:

  ```json
  {
    "version": 1,
    "profiles": [
      {
        "id": "oc-nano",
        "harness": "opencode",
        "model": "nano-gpt/deepseek/deepseek-v4.1-flash-1214:thinking",
        "family": "local",
        "tier": "fast",
        "readOnly": true,
        "sandboxedReader": true,
        "critic": true,
        "fallbackProfileIds": ["claude"]
      }
    ]
  }
  ```

  A Wave 1 task names it with `"profileId": "oc-nano"`. Declare `family` for a router like this one: the model name above contains `gpt`, which the name matcher would read as `openai`. Check the result with `aw-memory swarm profiles` and look for `readOnly(enforced)`.

### `scripts/lib/model-tiers.mjs`

Shared by `sync-instructions.mjs`, `model-split.mjs` and the swarm worker registry, not run by hand.

- **Does**: the one place concrete model names live. Agents and swarm profiles declare a capability tier (`deep`, `standard`, `fast`); `resolveModel(app, tier)` returns that app's model for it from the Claude, Codex, Antigravity and Cursor maps, and `inherit` for Copilot and OpenCode, whose model ids are not verified. An unknown tier or app throws.

### `aw-board.mjs` (`aw-memory board`)

Run as `aw-memory board`; `scripts/aw-memory.mjs` routes `board` here before Mnema. `aw-memory swarm run` starts it on its own, or reuses the one already running, and prints its address. Skip that with `--no-board` or `AW_SWARM_BOARD=off`.

- **Does**: serves a read-only live view of every swarm on this machine: each repository that ran `aw-memory swarm run`, its threads, each worker as a card with its name, description, role (worker or critic), wave, status, model, profile, app, branch, commit, whether its process is alive, its billing and usage (below), a live transcript, and the critic verdict per Wave-2 commit from the home verdict store. Billing is detected per worker from the environment it actually gets: `api` (an API key or relay) shows tokens and a cost computed from the price table in `scripts/lib/model-prices.mjs` (list prices, USD per million tokens; a model matches by exact id (a date suffix like `-20251001` is allowed), so a newer sibling such as `claude-opus-4-6` shows cost unavailable until it is added; a run that used several Claude models is priced per model, and `~/.aw-memory/model-prices.json` adds or overrides entries); `subscription` (Claude, ChatGPT/Codex, Cursor, Copilot or Antigravity login) shows no cost and the plan limit where the app exposes it where the app reports it: Claude Code, Codex and Antigravity do (see `scripts/lib/transcript/*.mjs`); Cursor, Copilot and OpenCode say they keep none, plus any cooldown from the worker-health store. A number that cannot be known says so instead of a guess. Every app's transcript fills while the worker runs. `--status` prints whether a board is running and its address; `--stop` stops it; `--port` and `--idle-ttl-ms` set the port and the idle limit.
- **Safety**: listens on `127.0.0.1` only and answers only to a `127.0.0.1` or `localhost` `Host` header (no DNS rebinding). Each board makes a random token when it starts (a reused board keeps its token). The printed address carries it once; `/auth` swaps it for an `HttpOnly`, `SameSite=Strict` cookie, and every page, `/api/state` and `/events` need that cookie. Only `GET` is served, under a strict Content-Security-Policy, with no external requests. The view never shows prompts, environment, worktree paths, keys or worker output. The page renders data as text, never as HTML.
- **Lifetime**: no permanent daemon. It exits after 30 minutes with no live worker and no open viewer, and removes `~/.aw-memory/board.json` (pid, port and token, mode `0600`).

### `scripts/lib/swarm-transcript.mjs`, `swarm-usage.mjs`, `model-prices.mjs`

Shared by the swarm orchestrator and the board, not run by hand.

- **Does**: `swarm-transcript.mjs` writes each worker's output to `.aw/memory/cache/threads/<thread>/transcripts/<worker>.log` (git-ignored; 2 MiB cap) after masking API keys, tokens, bearer headers, private-key blocks, `key=value` secrets and the worker's own credential values; the board masks again when it serves the last 64 KiB. The structured event log the board's live view reads (`scripts/lib/transcript/events.mjs`) uses the same masking, including whole multi-line PEM private-key blocks (a block with no END marker is masked to the end of the text), and masks each field before clipping it to its size cap, so a secret at the cut never leaves a readable prefix. Strings are first cut to the cap plus 1 KiB so masking stays fast on huge lines, and the adapters (`claude`, `copilot`, `agy`) mask their own one-line summaries before cutting them. Those cuts also know the credential values of every open event log (`registerSecrets`), so an environment secret that straddles a summary cut is masked whole (this includes an unknown tool's name used as a card title). The orchestrator closes each worker's event log when the run ends, which drops that worker's credential values from this set. The `key=value` pattern looks only 128 characters past the label word, so a very long word cannot slow it down, and the extra room before each cut grows to the length of the longest known credential value. `swarm-usage.mjs` detects billing mode, reads token counts from Claude JSON, Codex JSONL and Antigravity JSON output, and reads Antigravity plan windows. `model-prices.mjs` holds the documented price table. It also reads an optional cached copy of the public LiteLLM price file (`~/.aw-memory/litellm-prices.json`, written only by `aw-memory swarm prices --refresh`, which downloads, prunes to chat models and stores it with mode `0600`). Priority, lowest first: that copy, the built-in table, then `~/.aw-memory/model-prices.json`. Without the copy the built-in table is the offline fallback. A higher layer's price for a model also hides the cached copy's dated variants of it (`-20250929`), so a downloaded price never beats your own. The download is refused above 25 MiB (declared or actual) and a failed write leaves no temp file. Prices matter only for API-billed workers.
- **Known limit**: Cursor, Copilot and OpenCode print no token counts in headless JSON, and only Antigravity exposes plan limits.

### `scripts/lib/transcript/*.mjs`

Shared by the swarm orchestrator, not run by hand.

- **Does**: turns what each app writes while a worker runs into one event format (`aw.transcript.v1`: user, assistant, thinking, tool, note, error, usage, limits, status) and appends it, with keys and tokens masked, to `<worker>.events.log` next to the plain transcript (git-ignored, mode `0600`, 8 MiB cap). A tool call is written when it starts and again, with the same id, when it finishes, so the board shows it running and then done.
- **Where each app's transcript comes from**: Claude from its `stream-json` stdout; Codex from its rollout file under `~/.codex/sessions` (found by the thread id in its output); Copilot from `~/.copilot/session-state/<id>/events.jsonl` (the swarm gives it the id with `--session-id`); OpenCode from its SQLite database, opened read-only; Cursor from the `store.db` of the chat it just started, opened read-only; Antigravity from the conversation's `transcript_full.jsonl`. Any other output is kept as raw text. The orchestrator asks Claude and Antigravity for streamed output only when the live transcript started, and reads the run's final result (verdict, usage) from the stream, or from the last `result` line of stdout if the live transcript missed it.
- **Plan limits**: read where the app reports them: Claude's `rate_limit_event`, Codex's rollout and `agy usage --json`. Copilot, OpenCode and Cursor keep no plan limit on this machine, and the board says so. Nothing reads sign-in tokens or calls a vendor's API.
- **Known limit**: the Cursor reader and the live-update timing of the OpenCode and Cursor databases were checked against synthetic databases, and Codex and Copilot against recorded files, not against a live run of every app.

### `scripts/assets/transcript-render.mjs`, `board.js`, `board.css`

- **Does**: the board page. `transcript-render.mjs` turns events into a plain element tree (no HTML strings): Markdown is read by the bundled `marked` lexer (MIT, `marked.LICENSE`) and mapped token by token, so a tag a model prints stays visible text, only web and mail links are links, and images are never loaded. Code blocks keep every character, show their language and have a copy button; diffs are coloured per line. The page shows threads, a wave stepper, summary tiles, a card per member, and for the chosen member its transcript (with a toggle that hides tool calls and thinking), brief and critic verdict beside its tokens and plan limit, each saying where it came from.

### `aw-memory swarm prices`

- **Does**: `aw-memory swarm prices` says whether the LiteLLM price copy is cached and how many models can be priced; `--refresh` downloads the public file once, keeps chat models with both prices (USD per million tokens), refuses a file that is not JSON or has fewer than 10 usable models, and keeps the old copy when a refresh fails. Nothing refreshes it on its own.

### `scripts/lib/swarm-board-server.mjs`

- **Does**: builds the board snapshot (`aw.swarm-board.v1`) from `~/.aw-memory/swarm/*/repo.json` (written by `registerRepoForBoard` in `swarm-orchestrator.mjs`), each repository's `swarm-state.json` and the home verdict store. Treats every file as untrusted (shape-checked, strings clipped to 200 characters, at most 20 repositories, 50 threads and 64 workers). Serves the page from `scripts/assets/swarm-board.html`, pushes a new snapshot over Server-Sent Events only when it changed (polled every second, at most 16 viewers), and runs the idle exit. `GET /api/transcript?repo=&thread=&worker=` (same login cookie) returns one worker's plain transcript tail and `GET /api/events?repo=&thread=&worker=&offset=` the structured events from a byte offset (only complete lines, so the page asks again with `next` and only parses what is new); ids are validated, the repository must be registered and a symlinked file is refused. The page's own scripts and styles (including `limit-eta.mjs`, which turns a plan-limit window into "at this pace, runs out in …" from its reset time and percent used, and says nothing when the window just started or the length is unknown) are served from a fixed list under `/assets/`, and the policy allows scripts only from the board itself. `ensureBoard` starts or reuses the board for `aw-memory swarm run` and never throws.

### `scripts/lib/worker-registry.mjs`

Shared by `aw-swarm.mjs` and the swarm orchestrator, not run by hand.

- **Does**: defines the six native worker profiles (`claude`, `codex`, `agy`, `cursor`, `copilot`, `opencode`), loads extra profiles from `~/.aw-memory/worker-profiles.json` (`AW_WORKER_PROFILES` overrides the path), and builds each CLI's headless command line (read-only or editing) without any flag that skips your settings or hooks. A read-only `cursor-agent` stops at its Workspace Trust prompt in a new folder, so only the critic's launch, which runs in an empty scratch folder, adds `--trust`. No other reader ever trusts its folder. Extra profiles are Anthropic-compatible relays (`kind: anthropic-relay`, `harness: claude`, `baseUrl`, `apiKeyEnv`) and local OpenAI-compatible servers (`kind: openai-local`, `harness: codex`, a loopback `baseUrl`). A profile names the environment variable that holds its key; a profile that stores a key, token or password is rejected, and relay URLs must be https (http only on loopback) without credentials.
- **429 failover**: a failed call is classified with Mnema's `packages/mnema/lib/memory/ai-health.mjs`. A rate limit, quota or login failure (or a second crash in a row) cools the profile down for 1, 2, 4 … minutes (60 at most; login failures at least 60), or until the reset time the provider names; the streak survives 6 hours after a cooldown ends. Cooldowns live in `~/.aw-memory/worker-health.json` (`AW_WORKER_HEALTH_FILE`), one machine-wide file, because quota belongs to the account. `selectProfile` walks a profile's `fallbackProfileIds` depth-first, once each.
- **Families**: `modelFamily` maps a model to `claude`, `openai`, `gemini`, `local` or `unknown`; `pickCriticProfile` picks a critic from a different family (claude → codex, then agy; openai → claude, then agy; gemini, local and unknown → claude, then codex). Copilot, Cursor and OpenCode route to whichever model they pick, so such a profile with no model or the model `auto` is always family `unknown` (whatever the profile file declares) and never counts as a cross-family critic; name a model (for example `claude-sonnet-4.5`) to give it a family.
- **Unverified flags**: codex `-c model_providers.aw_local.*` for local servers is not in that CLI's help.
- **Capabilities**: each profile carries three booleans, `readOnly` (may run a read-only task: a Wave 1 reviewer or the critic), `sandboxedReader` (its read-only mode is a real sandbox, so it may read in the main repo as a Wave 1 job) and `sandboxedWriter` (confines a Wave 2 writer to its worktree). The defaults come from the harness and are unchanged: `claude` and `codex` have all three, `agy`, `cursor` and `copilot` have `readOnly` only, and `opencode` has none, so with no configuration it is refused for read-only and sandboxed work exactly as before. A profile may lower any of them. Raising one above its default is accepted in two cases only: the launch enforces it and the swarm verifies that (opencode `readOnly` and `sandboxedReader`, below), or the profile attests it with `"attest": { "<capability>": true }`, which says you vouch for it and shows as `attested` in `swarm profiles`. Declaring a capability the launch cannot enforce without attesting it is rejected, as are non-boolean values, an `attest` key that is not raised, and `sandboxedReader` without `readOnly`. `critic: true` (needs `readOnly`) lets the profile be picked as a critic after the built-in candidates; it still must be a different, known family from the worker.
- **opencode read-only**: opencode's own `plan` agent allows shell commands, so it is not read-only. For a declared read-only profile the launch runs `opencode run --standalone --agent aw-readonly-<hash> …` (never `--auto`) with an inline agent (`OPENCODE_CONFIG_CONTENT`) that denies everything except `read`, `glob`, `grep` and `list`, keeps `.env` files unreadable and denies paths outside the workspace. Before a read-only task, the swarm runs `opencode debug agents --standalone` in that task's folder with the worker's environment and checks the agent's effective permissions (your user config, the project's `.opencode` folder and the inline config all merge into it). If anything beyond reading is allowed, or the check fails or times out, the profile is skipped with `read_only_not_enforced` and its fallbacks are tried. `sandboxedWriter` on opencode cannot be enforced (its edit permission cannot be limited to the worktree), so it needs `attest`, and a writer still runs with `--auto`, so an attested opencode writer can write outside its worktree (including the verdict store); `swarm profiles` prints a warning for such a profile. Unknown profile keys are ignored, as before: a misspelt `readonly` leaves the capability off, which is the safe direction, so check `swarm profiles` after editing.
- **Read-only wave check**: after the Wave 1 read-only jobs, the orchestrator compares the checkout (`HEAD` plus the status and content hash of every changed or untracked file, `.aw/` excluded) with how it was before. If anything changed, or the checkout cannot be read before or after the wave, every Wave 1 task that finished is marked failed with `read_only_violation` and the changed paths, whatever its profile's declared capabilities. The check covers tracked, untracked and git-ignored files, where each symlink points, and the repository's hooks, `config` and `info/exclude`. Known limits: edits inside an ignored directory, `.aw/` (the swarm's own state lives there) and submodule contents are not seen; the change is not tied to one task because the jobs share the checkout; and an edit you make while the wave runs is reported the same way.

### `scripts/lib/swarm-orchestrator.mjs`

Shared by `aw-swarm.mjs`, not run by hand.

- **Guards**: before every spawn, on a machine that has a VM (see `vm-guard-install.mjs`), a worker's app must have the VM guard; a machine without one does not need it. Also, when `rtk` is on `PATH`, the app needs an rtk `PreToolUse` hook, either AW's own or a user-installed `rtk hook <app>` (the installer leaves a user's in place). Otherwise the task fails with `vm_guard_missing` or `rtk_missing`.
- **Does**: computes the worker cap `min(4, perf cores ÷ 2, (available RAM − 2 GiB) ÷ 512 MiB)` (at least 1; available RAM from `vm_stat` free + inactive + purgeable on macOS, `MemAvailable` on Linux), runs Wave 1 read-only in the repository (Claude Code limited to Read, Grep and Glob, or Codex with `-s read-only`; CLIs whose read-only mode is only a flag serve as critics instead), and Wave 2 in `.aw/worktrees/<thread>/<worker>` on branch `aw-swarm/<thread>/<worker>` from a clean base. Wave-2 writers are limited to CLIs that confine edits to their own folder (Claude Code with file tools only and no Bash, Codex with `-s workspace-write`, and relays or local servers driven through them); the orchestrator commits each writer's changes itself, and resets the worktree before a fallback retry so only one profile's work is reviewed. Wave 2 does not start when the RAM cap is 0 or less than 5 GiB of disk is free. Each worker runs in its own process group with a deadline watchdog and a 15-minute idle limit (`process-supervisor.mjs`), and only after its app's VM guard (and rtk, when rtk is on `PATH`: an rtk hook in the app's settings counts whether the installer wrote it or you added it with `rtk init -g`) is confirmed in place; otherwise it is refused. A worker that hits a cooldown-class failure is retried once on its fallback profile.
- **Critic gate**: each Wave-2 commit is reviewed read-only by a critic from a different model family, started in an empty scratch folder (so files the worker committed cannot instruct it) and given the diff (60,000 characters at most; a larger diff is cut for the critic, the verdict records `diffTruncated` and `diffChars`, and `check-merge` re-measures the diff and refuses it as `diff_truncated`, so keep each worker's change under the cap or split the work across workers). A critic whose output was cut at the capture limit scores no verdict (`critic_output_truncated`). Only the last line of the critic's final answer counts (`[APPROVED]` or `[CHANGES]`); the answer is read from Claude's JSON result, Codex's last agent message or Copilot's last `assistant.message`. Critics of sibling workers read the worker-health file once, before any of them starts: one critic's failure cools the profile for later runs but does not leave a sibling in the same wave with `no_profile_available` (a critic still fails over after its own failure). `checkMergeAllowed` refuses unless the verdict is approved, the critic saw the whole diff, both families are known and differ, the branch tip is still the reviewed commit, the main branch is still at the commit the worker started from, and `git merge-tree --write-tree` merges cleanly. Git commands in a worker's worktree use the git folder recorded when the worktree was made, with fsmonitor, hooks and external diff tools switched off and no recursion into nested repositories, so a worker cannot make them run its own programs. A worker change that adds or moves a submodule is refused (`nested_repository`), since the critic would see only a commit id. Workers start with an allowlisted environment: the basics a CLI needs, their own harness's variables and their own key; cloud keys, the SSH agent and other providers' keys stay out.
- **State**: `.aw/memory/cache/threads/<thread>/swarm-state.json` (`aw.swarm-state.v1`, written atomically) holds each worker's wave, profile, family, process group, worktree, status and last activity, and a display copy of the verdicts. The verdicts the merge check trusts are kept outside the repository, in `~/.aw-memory/swarm/<repo id>/<thread>/verdicts.json` (`AW_SWARM_HOME` overrides the folder), where a sandboxed writer cannot reach. Run one swarm per thread at a time: these files are rewritten without a cross-process lock. `pruneSwarm` stops dead or idle workers, removes worktrees that are clean and merged, and marks the rest `orphaned`; unmerged work is never deleted.

### `skill-nudge-hook.mjs`

Run by Claude Code (`PostToolBatch`), Antigravity (`PostToolUse` + `PostInvocation` via `--antigravity`), and Codex, Cursor and Copilot CLI (`PostToolUse` / `postToolUse` via `--harness codex|cursor|copilot`), not by hand: the hook that `aw-skills hooks install --user` adds.

- **Does**: counts, per prompt in the main session, the files read and searches run before the first edit, the files edited, and the lines changed; the first time a task crosses 12 reads and searches before its first edit, 6 edited files, or about 200 changed lines, it adds one line telling the agent to load `aw-workspace-subagent-orchestration` (at most once per prompt, never after the skill is loaded or a subagent is invoked). In subagent calls carrying `agent_id`, it leaves main-session routing alone and instead reads the trailing `256 KiB` of the subagent transcript via `packages/mnema/lib/memory/context-usage.mjs` (including `isSidechain: true` Claude subagent transcripts); when context reaches `300,000` tokens (the same checkpoint the subagent-orchestration skill states) it emits a one-time `<=200`-character wrap-up checkpoint reminder (`PostToolBatch` in Claude, `PostInvocation` in Antigravity when `agent_id` is present; live Antigravity subagents currently omit `agent_id`, so they rely on the `300K` brief ceiling fallback). Empty or whitespace-only stdin exits `0` immediately (`{}` on Antigravity) without parsing JSON or logging to `hook.log`. With `--harness`, it reads one tool call per run: Codex `apply_patch` and Copilot `apply_patch` patches count each file and its added lines, a leading `rtk ` on a shell command is ignored, and the nudge goes out as `hookSpecificOutput.additionalContext` (Codex), `additional_context` (Cursor) or `additionalContext` (Copilot). A task is a Codex turn, a Cursor generation, or a Copilot prompt: with `--event prompt` (Copilot `userPromptSubmitted`) the hook only bumps a per-session prompt counter and prints nothing, and the counter keys the next tool calls' task (before any prompt event, the whole session). It also sends one swarm line the first time a task calls the native `Workflow` tool (Claude Code) or starts a second headless coding-app run from the shell (each fragment of a command line that is itself a launch counts once, split on `;`, `&&`, `||`, `|`, a background `&` and a new line, so `cd x && claude -p y` is one and `claude -p a && claude -p b` is two; operators inside quotes or heredocs still split; `claude -p`, `codex exec`, `copilot -p`, `cursor-agent -p`, `agy -p`, `opencode run`; every app that sends tool calls to this hook), telling the agent to use `aw-memory swarm run` (once per prompt, independent of the other signals). Prints nothing (`{}` in Antigravity) otherwise. See [Routing nudge for big tasks](../concepts/skills-and-naming.md#routing-nudge-for-big-tasks).
- **Reads**: the hook input on stdin and, when `agent_id` is set, the subagent transcript (`agent_transcript_path`, `transcript_path` / `transcriptPath`, or sibling `subagents/agent-<agent_id>.jsonl`). `AW_SKILLS_NUDGE=off` silences it.
- **Writes**: per-session counts and per-subagent wrap-up markers (`subagent-*.json`, written only when fired and before stdout) in `~/.cache/aw-skills/nudge/` (`AW_SKILLS_STATE_DIR` overrides), pruned after 7 days, and errors to `hook.log` there. Never exits non-zero.

### `aw-model-split.mjs`

`node scripts/aw-model-split.mjs install|uninstall|status --user [--settings <path>] [--dry-run] [--json]`

- **Does**: `install` adds the `SessionStart` and `UserPromptSubmit` hooks that run `model-split-hook.mjs`, and sets `"model": "sonnet"` (the Claude standard tier from `model-tiers.mjs`; the advisor runs on the deep tier) when the settings name no model, unless you removed that setting after an earlier install; `uninstall` removes the hooks, and the model only if it is still the `sonnet` the installer set; `status` reports both. See [Sonnet runs the session, Opus advises](../guides/claude-code.md#sonnet-runs-the-session-opus-advises).
- **When**: run by the installers and uninstallers.
- **Reads**: the settings file (default `~/.claude/settings.json`); refuses one that is not valid JSON.
- **Writes**: that file, backed up first and only when it changes, and `aw-model-split.json` next to it, recording that the installer set the model.

- **Usage fallback (opt-in)**: when `~/.claude/aw-usage-fallback.json` exists (next to the settings file), `install` also wraps the `statusLine` command with `statusline-tap.mjs` (the original is kept in that file as `statusLineOriginal`) and `uninstall` restores it. Without that file nothing about the status line changes. See [Cheaper helpers when your Claude limit runs low](../guides/claude-code.md#cheaper-helpers-when-your-claude-limit-runs-low-opt-in-per-user).

### `statusline-tap.mjs`

Run by Claude Code as the status line command when the usage fallback is on. Reads the status line input, saves `rate_limits` (used percentage and reset time of the 5-hour and weekly windows) atomically to `~/.cache/aw-usage/claude-limits.json`, and runs the original status line command with the same input. Never fails the status line. The decision logic (thresholds, freshness, wrap and restore) lives in `scripts/lib/usage-fallback.mjs`.

### `model-split-hook.mjs`

Run by Claude Code, not by hand: the hook `aw-model-split install --user` adds.

- **Does**: works out the session's model (the transcript, then the launching `claude` command's `--model`, then `ANTHROPIC_MODEL`, then the settings files). Only in an interactive Sonnet session (the CLI, desktop app or an IDE extension; never `claude -p` or the Agent SDK), it adds the routing guide on `SessionStart` (`10s` hook timeout) when `source` is `startup`, `clear`, `compact`, or missing (skipping `resume`). On `UserPromptSubmit` (`85s` outer hook timeout), it skips `<task-notification` messages, enforces a 1-per-3-prompts cooldown and max 8 advisor calls per session, and on a qualifying review or decision message runs Opus (the same `claude` binary that started the session, else `claude` on PATH; `-p --model opus --no-session-persistence --disable-slash-commands --setting-sources ''`, plus `--settings` holding only the VM guard as a fail-closed `PreToolUse` hook on Read, Grep and Glob, your `apiKeyHelper`, and your `permissions.deny`/`ask` rules; settings `env` goes through the process environment, never the command line, with only Read, Grep and Glob, the brief on stdin, $2 cap, 75-second inner limit) and adds its decision packet to the turn. Cancelling the message stops the Opus run.
- **Reads**: the hook input on stdin and the session transcript. `AW_MODEL_SPLIT=off` silences it.
- **Writes**: per-session prompt/call counters in `~/.cache/aw-model-split/sessions/<id>.json`, one line per advisor run to `runs.jsonl`, and errors to `hook.log` there (`AW_MODEL_SPLIT_STATE_DIR` overrides). Never exits non-zero; when the advisor fails, the message goes through without it.

### `sync-docs.mjs`

`node scripts/sync-docs.mjs [--check]`

- **Does**: generates the docs catalog (one page per skill and reference, category and phase pages), the rules page, the memory CLI page, the memory MCP tools page, and the edit-link map. Writes only changed files and removes stale ones. Fails on a missing registry path, a skill without frontmatter, an unresolved link, a category without a blurb, or an unknown phase.
- **When**: after changing a skill, reference, rule, the memory CLI usage, or the MCP tool definitions. `npm --prefix website run start` and `run build` run it first.
- **Reads**: the registry and its files, the rule manifest, the output of `node scripts/aw-memory.mjs --help --all`, and `packages/mnema/lib/memory/mcp-tools.mjs`.
- **Writes**: `website/docs/catalog/`, `website/docs/reference/generated/`, `website/generated/edit-sources.json`.

### `generate-coverage-matrix.mjs`

`node scripts/generate-coverage-matrix.mjs`

- **Does**: counts skills, references, eval fixtures, and quality passes per registry domain.
- **When**: optional, before previewing the reports; CI runs it.
- **Reads**: the registry, the quality rubric and exceptions, `.aw_registry/evals/fixtures/`.
- **Writes**: `website/docs/reference/reports/coverage-matrix.md`.

### `generate-fidelity-report.mjs`

`node scripts/generate-fidelity-report.mjs --backup <dir>`

- **Does**: compares each entry in `.aw_registry/fidelity-map.json` with a backup copy (word counts, exact or changed). Without `--backup` it prints a skip message and exits 0.
- **When**: only when you have a backup workspace to compare against.
- **Reads**: `.aw_registry/fidelity-map.json`, the backup directory.
- **Writes**: `website/docs/reference/reports/fidelity-report.md`.

## Validators and tests

### `generic-workspace.test.mjs`

`node --test scripts/generic-workspace.test.mjs`

- **Checks** (20 tests): the project-neutrality and secret scan over every text file (patterns in `.aw_registry/quality/neutrality-patterns.json`); documentation entry points; the registry schema and contract (every registered file exists, every canonical file is registered, unique names, paths, and mirror slugs, domain to category mapping, no slug stutter, lifecycle metadata, phases); frontmatter names matching the registry; the mirror matching the registry; relative Markdown links in registry files, hand-written docs, and the README (links into generated pages are checked against the generator output); the rules digest in every instruction file; the restoration backlog; and skill quality.
- **When**: before every commit; the pre-commit hook runs it.

### `worker-registry.test.mjs`, `swarm-orchestrator.test.mjs`, `aw-swarm.test.mjs`, `swarm-board.test.mjs` and `swarm-dashboard.test.mjs`

Run in CI (`validate.yml`), together with `transcript-claude.test.mjs`, `transcript-codex.test.mjs`, `transcript-copilot.test.mjs`, `transcript-opencode.test.mjs`, `transcript-cursor.test.mjs`, `transcript-agy.test.mjs`, `transcript-session.test.mjs` and `transcript-render.test.mjs` (each app's recorded or synthetic session becomes the expected events; the renderer is checked against markup injection, unsafe links, entities, code, diffs and tables). `swarm-dashboard.test.mjs` covers the board's worker cards: secret masking in transcripts, the price table, billing detection, token parsing, plan `name`/`description` validation, and the transcript endpoint (bad ids, symlinks). Cover the worker profiles (every CLI's headless command line, read-only and editing, never a flag that skips settings or hooks; profile validation that rejects stored secrets, plain-http remote URLs and URLs with credentials), the cooldown file (exponential growth, the 6-hour streak, a bare 429, success clearing it), fallback order and the critic family matrix; the worker cap, worktree creation (dirty base, low disk, protected path), process-group supervision (timeout, idle limit, output cap), the VM guard and rtk preconditions, bounded concurrency, the critic verdict (only the last line of the final answer counts), every merge refusal, pruning that never deletes unmerged work, and one run end to end with the real registry and fake workers; and the `aw-memory swarm` CLI (plan validation, exit codes, no key or full relay URL in its output, routing that never reaches Mnema). The board tests cover the `Host` check, token-to-cookie sign-in, the cookie on every data route, the security headers, `GET` only, Server-Sent Events that push only real changes, the viewer cap, a snapshot that never carries prompts or paths and takes verdicts from the home store, the idle exit of a real board process, and reuse of a running board.

### `limit-eta.test.mjs` and `model-prices.test.mjs`

Run in CI (`validate.yml`). `limit-eta.test.mjs` checks the pace estimate: window lengths from the apps' labels, runs out before the reset versus lasts until it, and silence when the window just started, the reset time is past, the length is unknown or the limit is already reached. `model-prices.test.mjs` checks the LiteLLM conversion (USD per million tokens, non-chat and incomplete entries dropped), the price layers (cache, then built-in, then your file; offline fallback), a refresh that stores mode `0600` and refuses a bad download while keeping the old copy, and that `aw-memory swarm prices` downloads nothing.

### `mnema-shim.test.mjs`

`node --test scripts/mnema-shim.test.mjs`

- **Checks**: that `scripts/aw-memory.mjs` and `scripts/aw-memory-mcp.mjs` delegate cleanly to `packages/mnema/`, preserve `.aw/memory/` as the workspace default store layout, and that generated instruction files keep the global Project Context rule. It also checks that `aw-memory thread` reaches Mnema through the shim. A note from a linked git worktree, where swarm workers and parallel sessions run, lands in the main checkout's thread store, and the worktree gets no store of its own. A worker's `--worker` note is listed before a sweep and folded once by `thread sweep`. A bad thread id fails without writing.
- **When**: after changing the `scripts/aw-memory*.mjs` shims, updating the `packages/mnema` submodule, or editing `global.md`.

### `mnema-bridge.test.mjs`

`node --test scripts/mnema-bridge.test.mjs`

- **Checks**: that memory run through the shims keeps AW's names: `setup` (including `setup cursor --dry-run`, `setup --status --json`, and `setup --yes --dry-run`) and `hooks install` (project and user level, plus `--hooks git` portable `resolveChain` in `.git/hooks/post-commit`) write the same hooks, `.gitattributes` line (`merge=aw-ledger`), merge driver, `.git/aw-memory-bin` pin, and `.aw/bin/aw-memory` shim as before, update them in place on a re-run, keep other hooks, and create nothing named `mnema`; that `hooks status` and `setup --status` report user-level hooks (`installed (user-level)` and `connected (user-level)`) for `claude`, `codex`, `cursor`, and `antigravity` even without project hooks or a project root; that `boot --lite`, `search`, and `doctor` work against a scratch `.aw/memory` store, and `doctor --harness claude|codex|cursor|copilot|antigravity|opencode|all` (`--json` and text) report healthy and failing checks across user hooks, stale `aw-stable` git hooks, harness settings (`autoMemoryEnabled`/`autoDreamEnabled`, `autoCompactWindow`), RTK wiring, Cellar Node paths in hook commands, scheduler state, unmigrated notes (skipping off-limits slugs), global links/roles/rules/`skills.json`/leaks, and `hook.log` errors; that `schedule` uses `~/.aw-memory/schedule/upkeep.{sh,cmd}`, `~/.aw-memory/projects.json`, and the single global `com.aw-memory.upkeep` / `aw-memory-upkeep` / `# aw-memory-upkeep` / `AW Memory Upkeep` entries (omitting `AW_HOME=`/`MNEMA_HOME=` from the generated upkeep script when `AW_HOME === HOME`, migrating legacy per-repo `com.aw-memory.upkeep.<id>` schedules, reading `last_run` from `upkeep.log` + `upkeep-last.json`, and pruning missing/broken-worktree entries via `schedule prune`); that `updateUserConfig` writes `~/.aw-memory/config.json` with `.aw-memory-backup` and accepts `agy-cli`, `lmstudio`, and `ollama`; that `nonGitChoicesPath`, `USER_NON_GIT_CHOICES_FILENAME`, `SESSION_START_USER_GATE`, `aw-memory status`, and `aw-memory bootstrap-repo` work through the bridge; that `stableNodePath`, `mcpLaunchCommand`, `applyMcp`/`applyCopilotInstructions`/`genericMcpSnippet`, `detectEnvironment`, and the Cursor helpers (`mergeCursorSettings`, `removeCursorSettings`, `applyCursorExtras`) keep AW names; that `aw-brand-env.mjs` and `mnema-preload.mjs` apply AW brand defaults (`MNEMA_CLI_NAME`, `MNEMA_DEFAULT_BIN`, `MNEMA_DEFAULT_MCP_BIN`, `MNEMA_PATH_RULES`); that the six thin shims in `scripts/lib/memory/` re-export every name Mnema imports with AW brand defaults; and that a missing or broken submodule (including missing `packages/mnema/lib/memory`) prints the fix line, returns `false` from `prepareMnema()`, keeps hook calls safe, and fails direct calls cleanly.
- **When**: after changing `scripts/lib/mnema-bridge.mjs`, `scripts/lib/memory/`, or updating the `packages/mnema` submodule.

### `project-memory-auto-init.test.mjs`

`node --test scripts/project-memory-auto-init.test.mjs`

- **Checks**: end-to-end auto-init and bootstrap parity through `scripts/aw-memory.mjs` and `scripts/aw-memory-mcp.mjs`: `$TMPDIR` hermetic default refusal (`SESSION_START_USER_GATE` fast-exiting `0` without running Node for uninitialized dirs while allowing existing stores, and `mnema_boot`/`mnema_status` refusing auto-init); `AW_MEMORY_AUTO_INIT_ALLOW_TMP=1` auto-initialization of `.aw/memory/` at main checkouts (from subdirectories and linked worktrees) across Claude user gate, Codex user, Antigravity user, and Cursor user hooks, with team files/pin/shim on trusted runs and `~/.aw-memory/projects.json` registration honoring `AW_HOME` and `AW_MEMORY_DISCOVERY`; legacy `.mnema/` respect (`events.jsonl` and `policy.yaml`); symlink safety in `applyShim` and `gitCommonDir`; non-git `bootstrap-repo` directives (`<= 450` characters citing `aw-memory`), `aw-memory bootstrap-repo --name` (`git init -b main` + `.aw/memory/` + team files + `projects.json`), and `--decline` persistence in `~/.aw-memory/non-git-choices.json`; `scripts/aw-memory-mcp.mjs` parity (`tools/list` exposing `mnema_status` and `mnema_bootstrap_repo`, plus `mnema_boot`/`mnema_status`/`mnema_bootstrap_repo` matching CLI `--json` and honoring temp gates and exclusions); and exclusion of `$HOME`, `~/.cache`, `node_modules`, `*.utm` bundles, and off-limits VM paths.
- **When**: after changing `scripts/lib/memory/hook-install.mjs`, `scripts/lib/memory/ai-config.mjs`, `scripts/lib/mnema-bridge.mjs`, or updating `packages/mnema`.

### `memory-cursor-hooks.test.mjs`

`node --test scripts/memory-cursor-hooks.test.mjs`

- **Checks**: Cursor project and user-level (`~/.cursor/hooks.json`, `CURSOR_HOOKS_PATH` / `AW_CURSOR_USER_SETTINGS`) `aw-memory` hook install/uninstall, byte-stability, `preToolUse` matcher (`Shell|Write|Edit|StrReplace|MultiEdit|EditNotebook|Read|Grep|Glob|Delete|ApplyPatch|apply_patch`), legacy `beforeShellExecution` migration with third-party hook preservation, Cursor runtime schema/tool-normalization/docs-access/budget contracts across all five events (`sessionStart`, `beforeSubmitPrompt`, `preToolUse`, `preCompact`, `stop`), `aw-memory doctor --harness cursor --json`, and Cursor detection in `setup-detect`.
- **When**: after changing Cursor hook wiring, `scripts/lib/memory/hook-install.mjs`, `scripts/lib/memory/setup-detect.mjs`, or updating `packages/mnema`.

### `memory-copilot-hooks.test.mjs`

`node --test scripts/memory-copilot-hooks.test.mjs`

- **Checks**: Copilot project (`<project>/.github/hooks/aw-hooks.json`) and user-level (`~/.copilot/hooks/aw-hooks.json`, `COPILOT_HOOKS_PATH` / `AW_COPILOT_USER_SETTINGS`) `aw-memory` hook install/uninstall with sibling-hook preservation, dual Copilot CLI + VS Code Copilot payloads, P1 git auto-init, non-git bootstrap directive, budget caps across `sessionStart`, `userPromptSubmitted`, `preToolUse`, `postToolUse`, `agentStop`, and `sessionEnd`, `aw-memory doctor --harness copilot --json` (hooks, RTK, and global files), and `setup-detect` Copilot binary detection.
- **When**: after changing Copilot hook wiring, `scripts/lib/memory/hook-install.mjs`, `scripts/lib/memory/setup-detect.mjs`, or updating `packages/mnema`.

### `memory-opencode-hooks.test.mjs`

`node --test scripts/memory-opencode-hooks.test.mjs`

- **Checks**: OpenCode project (`<project>/.opencode/plugins/aw-memory/`) and user-level (`~/.config/opencode/plugins/aw-memory/`, `AW_OPENCODE_CONFIG_DIR` / `OPENCODE_CONFIG_DIR` / `XDG_CONFIG_HOME`) plugin install/uninstall with `opencode.jsonc` preservation and safe backup, `session.hook("context")`, `session.hook("compaction")`, `tool.hook("execute.before")`, `shell.hook("create.before")`, and `session.idle` runtime flows, `opencode.db` SQLite transcript capture, `rtk rewrite` (accepting both exit codes `0` and `3`), `aw-memory doctor --harness opencode --json`, and `setup-detect` OpenCode detection.
- **When**: after changing OpenCode plugin wiring, `scripts/lib/memory/hook-install.mjs`, `scripts/lib/memory/setup-detect.mjs`, or updating `packages/mnema`.

### `aw-skills.test.mjs`

`node --test scripts/aw-skills.test.mjs`

- **Does**: checks `find` ranking and a routing eval (top-3 recall over `scripts/fixtures/skill-routing.json`), sibling-file mirroring, tier resolution, the generated `skill-overrides.json`, and `aw-skills` `report`, `apply`, and `use` against temporary settings files, never your real `~/.claude`.
- **When**: after changing tiers, the registry `tier`/`stacks` fields, or `aw-skills.mjs`.

### `context-trim.test.mjs`

`node --test scripts/context-trim.test.mjs`

- **Checks**: the bundled-skill `skillOverrides`: the seven name-only skills are added only where the user has no entry, what AW added is recorded, and `apply --remove` deletes only entries still holding AW's value.
- **When**: after changing `skill-overrides.mjs` or `apply` in `aw-skills.mjs`.

### `skill-nudge.test.mjs` and `skill-nudge-install.test.mjs`

`node --test scripts/skill-nudge.test.mjs scripts/skill-nudge-install.test.mjs`

- **Does**: checks the nudge thresholds, once-per-prompt firing, the skill-loaded and subagent exclusions, the `300,000`-token subagent wrap-up nudge (Claude `PostToolBatch` and Antigravity `PostInvocation` with `agent_id`, per-`agent_id` isolation, `isSidechain: true` transcripts, and fail-open handling on missing/corrupt transcripts or unwritable state dirs), clean exit `0` on empty/whitespace stdin without writing `hook.log` (emitting `{}` only with `--antigravity`), the off switch, the hook's output shape and silent failure, the Codex, Cursor and Copilot normalisers and replies against live-captured payloads (`scripts/fixtures/nudge-harness/`), patch parsing, and per-turn or per-session task keys; and that installing and removing the hook keeps every other hook, including the aw-memory ones, against temporary settings files.
- **When**: after changing `skill-nudge-hook.mjs`, `scripts/lib/skill-nudge*.mjs`, or the `hooks` command in `aw-skills.mjs`. CI runs both.

### `hook-health.test.mjs`

`node --test scripts/hook-health.test.mjs`

- **Checks**: static validation across Claude, Codex, Cursor, Antigravity, Copilot, and OpenCode hook configs (shell wrappers are read for the runtime and script they run, skipping helper functions such as the VM guard's `blk()`; `missing_script`, `missing_interpreter`, `interpreter_too_old` for Python PEP 604 and Node `>= 22.5`, `invalid_event`, `invalid_json`), bounded Claude transcript `hook_non_blocking_error` aggregation, advisory `unguarded_external_rtk_hook` notices for unguarded external `rtk` hooks without affecting `healthy` or `applySafeFixes`, read-only `idle_worker_processes` detection (`ps` `etime` parsing, >2h elapsed and >150 MB RSS thresholds, matching the program name in `ps args` (argv0) for `claude`, `codex`, `cursor-agent`, `copilot`, `opencode`/`opencode-cli` and `agy`/`antigravity`, skipping desktop service copies run as `codex app-server` or `opencode-cli serve`, graceful Windows/unavailable-`ps` skip, and non-destructive `healthy`/`applySafeFixes` behavior), `--fix-safe` touching only AW-owned entries while leaving user hooks (`rtk`, `statusline.py`, custom scripts) untouched, `aw-health-hook.mjs` zero-token user-only notices once per 24 hours, corrupt/unwritable cache fail-open handling, and `aw-skills hooks --health` tracking in `aw-added-settings.json`.
- **When**: after changing `aw-health-hook.mjs`, `scripts/lib/hook-health.mjs`, `scripts/lib/health-hook-install.mjs`, or `doctor hooks` / `hooks --health` in `aw-skills.mjs`. CI runs it.

The Codex installation fixture also checks that hook health accepts the installed `SubagentStop` event.

### `rtk-wiring.test.mjs`

`node --test scripts/rtk-wiring.test.mjs`

- **Checks**: `findRtkOnPath` (`PATH` present vs absent), `mergeRtkHook` / `removeRtkHook` across Claude, Codex, Cursor, Copilot (`preToolUse` in `~/.copilot/hooks/aw-hooks.json`), and Antigravity, plus `applyOpencodeRtk` (`~/.config/opencode/plugins/aw-memory/rtk.json`), preserving existing user `rtk` hooks (including `~/.claude/settings.json`, `~/.gemini/config/plugins/rtk/hooks.json`, and external OpenCode RTK plugins) without recording them in `aw-added-settings.json`, idempotency, clean uninstall, fail-open shell fallbacks when `rtk` is absent at runtime, and `runHookHealth` reporting healthy on `aw-rtk` and OpenCode RTK entries when `rtk` is on `PATH`.
- **When**: after changing `scripts/lib/rtk-wiring.mjs` or `hooks --rtk` in `scripts/aw-skills.mjs`. CI runs it.

### `model-tiers.test.mjs`

`node --test scripts/model-tiers.test.mjs`

- **Checks**: every tier resolves to a model in each app's map, Copilot and OpenCode inherit, and an unknown tier or app throws.
- **When**: after changing `scripts/lib/model-tiers.mjs`. CI runs it.

### `usage-fallback.test.mjs`

`node --test scripts/usage-fallback.test.mjs`

Checks the Claude usage fallback: the threshold and reset-time rule (weekly and 5-hour), that stale, missing or malformed limits mean no fallback, the status line tap, the once-per-change hook note, and the installer's status line wrap and restore.

### `model-split.test.mjs`

`node --test scripts/model-split.test.mjs`

- **Does**: checks that the hook adds the guide on `SessionStart` (`10s` timeout) for `startup`, `clear`, `compact`, or missing `source` while skipping `resume`, and runs the advisor (`75s` inner timeout under `85s` `UserPromptSubmit` hook timeout, `--no-session-persistence`, `--disable-slash-commands`, no setting sources, and the VM guard as its only hook, which blocks when the guard script is missing) only in an interactive Sonnet session and only on decision messages; that it enforces the 1-per-3-prompts cooldown and max 8 calls/session cap in `sessions/<id>.json` (`sanitizeSessionId`), and skips `<task-notification` prompts, Opus, `claude -p`, the off switch and the advisor's own run; that it fails open on malformed stdin or when the advisor fails or hangs, leaving no process behind; and that install and uninstall keep every other hook and a model you set, against temporary settings files and a stub `claude`.
- **When**: after changing `model-split-hook.mjs`, `scripts/lib/model-split.mjs`, or `aw-model-split.mjs`. CI runs it.

### `vm-guard.test.mjs`

`node --test scripts/vm-guard.test.mjs`

- **Checks**: the VM guard's deny and allow lists (direct file tools, apply_patch headers, `cd` chains, nested interpreters up to three levels, a temp-dir symlink, Windows paths), fail-closed handling of unreadable input, deny output for all six apps, and a corpus of everything the earlier per-app guards blocked, run through the spawned hook for Claude Code and Codex. Regression cases cover memory notes, grep patterns, skill-file edits and guard-source searches that mention the VM (allowed), plus control tools behind wrappers, substitutions, piped or heredoc input, and interpreter strings (denied).
- **When**: after changing `aw-vm-guard-hook.mjs` or `scripts/lib/vm-guard.mjs`. CI runs it.

### `vm-guard-shell-tools.test.mjs`

`node --test scripts/vm-guard-shell-tools.test.mjs`

- **Checks**: the hook keeps no shell-tool list of its own, `powershell` and `run_in_terminal` are shell-like tools, every shell-like tool with no recognisable command is denied (and judged normally when it has one), and no legitimate payload shape from the six supported apps is wrongly denied through the spawned hook.
- **When**: after changing the shell-tool list or command keys in `scripts/lib/vm-guard.mjs`, or the payload handling in `aw-vm-guard-hook.mjs`. CI runs it.

### `vm-guard-install.test.mjs`

`node --test scripts/vm-guard-install.test.mjs`

- **Checks**, in a temporary home: install backs up and swaps out earlier guard entries in one write while keeping unrelated hooks, a second install is byte-identical, uninstall restores the earlier entries, each app gets the Windows command form its shell runs (Git Bash for Claude Code, `cmd.exe` for Cursor and Antigravity, PowerShell for Codex and Copilot), and the POSIX command exits 2 when the hook script is missing.
- **When**: after changing `scripts/lib/vm-guard-install.mjs` or the installers' guard step. CI runs it.

### `process-supervisor.test.mjs`

`node --test scripts/process-supervisor.test.mjs`

- **Checks**: a spawned group and its grandchild are both killed, pid 0, 1, undefined and the test's own pid are refused, the deadline watchdog kills a sleeper and exits, tracked groups are cleaned up, and `/tmp` matches `/private/tmp` on macOS.
- **When**: after changing `scripts/lib/process-supervisor.mjs`, `model-split-hook.mjs` or `token-ab.mjs`. CI runs it.

### `token-ab.test.mjs`

`node --test scripts/token-ab.test.mjs`

- **Checks** (12 tests): hard policy block rejecting `--driver claude` and `--judge claude` (exit code `2`, zero `claude -p` calls), git-worktree output/runs-dir refusal across `/tmp` symlinks, seeded blind-judge anonymization (`candidate-a`/`candidate-b`, seed-invariant unblinded winner), scratch isolation and cleanup unless `--keep-runs`, strict timeout and `-pid` process-group teardown killing child and grandchild on `pass`, `fail`, and `timeout`, zero raw prompt/output sentinel leakage, `--max-budget-tokens` cap, `codex`/`agy` argument and parser contracts (plus `appendTail` and malformed judge fallback), S1–S8 and S10 (cross-app resume) deterministic slice checks plus synthetic counter-intuitive rejection (`passed: false`), and `HOME`/`USERPROFILE`/`XDG_CONFIG_HOME` isolation preventing user-config writes during `compare`.
- **When**: after changing `scripts/token-ab.mjs`, `scripts/fixtures/token-ab/tasks.json`, or token-optimization hooks.

### `global-instructions.test.mjs`

`node --test scripts/global-instructions.test.mjs`

- **Checks**: the global `CLAUDE.md` stays within 4,000 bytes and holds only cross-project guidance, the global `AGENTS.md` stays within 4,300 bytes with only the global rules and a fallback file for every domain, each rules file has `paths` frontmatter and only its domain's rules, repo files keep Validation and the full digest, stale rule files are removed, and the Windows scripts link the new paths.

### `aw-mcp-overlay.test.mjs`

`node --test scripts/aw-mcp-overlay.test.mjs`

- **Checks**: the five AW tools over stdio (listing, skill search and read with the 64 KiB cap, rules matched by path, advisor text with no model call, health summary without fixes) and the root-origin rule for `mnema_boot` self-heal.

### `installer-setup.test.mjs`

`node --test scripts/installer-setup.test.mjs`

- **Checks**: the installers exist and print the MCP server path and the MCP docs page without registering anything, the instruction source exists, the README documents clone-and-run usage for both platforms, and both Unix and Windows installers/uninstallers manage `300,000`/`200,000` `autoCompactWindow` defaults, one-time `400,000`->`300,000` migration, user-edit preservation, and `aw-added-settings.json` cleanup cleanly.
- **When**: after changing an installer, the README install section, or the MCP docs page.

### `installer-team.test.mjs`

`node --test scripts/installer-team.test.mjs`

- **Checks**: the team-sharing setup: the hook command resolution chain and the "not installed" notice, the committed `.aw/memory/.gitignore` and `.gitattributes` lines, and that the installers set `300,000`/`200,000` `autoCompactWindow` per model while preserving user-set values.
- **When**: after changing the installers or `scripts/lib/memory/hook-install.mjs`.

### `validate-skill-quality.mjs`

`node scripts/validate-skill-quality.mjs`

- **Checks**: every registered skill against `.aw_registry/quality/skill-rubric.json`: frontmatter with a `description` that starts with an allowed prefix and fits 200 characters, the required `##` sections, resolvable relative links, and no banned terms or phrases. Across the corpus: no line of 60 characters or more repeated in five or more skills, no two skills sharing over 40% of those lines, and no identical descriptions. Exceptions come from `.aw_registry/quality/skill-exceptions.json`.
- **When**: after writing or editing a skill.

### `run-skill-evals.mjs`

`node scripts/run-skill-evals.mjs`

- **Checks**: for each fixture in `.aw_registry/evals/fixtures/*.json`, the named skill must exist and contain every `requiredConcepts` string and none of the `forbiddenConcepts` strings from the file of the same name in `.aw_registry/evals/expected/` (case-insensitive substring match). A fixture without an expected file, or an expected file without a fixture, is reported by path with the file to add; the other fixtures are still checked.
- **When**: after editing a skill that has a fixture, or adding a fixture.

### `installability-smoke-test.mjs`

`node scripts/installability-smoke-test.mjs`

- **Checks**: copies `.agents/` into a temporary target repository and looks for leaked absolute paths (the current user's home directory and this clone's absolute path), banned terms, broken relative links, and duplicate skill folders. Folders another tool keeps in the mirror, such as `.agents/skills/synced/`, are left out of the copy and not checked. Run `sync-skills` first.
- **When**: before release, and in CI.

### `sync-docs.test.mjs`

`node --test scripts/sync-docs.test.mjs`

- **Checks**: the docs generator (one page per registry entry, JSON front matter, every generated link resolves, deterministic output, blurbs and phase pages, rule anchors, edit sources, and the `--check` failure modes on a scratch copy of the repository); that every docs page is in a sidebar; and that the defaults on the [Memory configuration](./memory-config.md) page (`doc_sync_mode: explicit-only`, `context.docs_access: block`, `context.product_docs: []`, `doc_import.upkeep: false`, and all section defaults) match the code.
- **When**: after changing the generator, the sidebars, or the memory configuration page.

### `docs-impact.mjs`

`node scripts/docs-impact.mjs [--staged [--message-file <file>] | --range <from>..<to> | --range <base>...<head> | --references | --hook stop [--antigravity]] [--root <dir>] [--map <file>]`

- **Checks**: without options, that your uncommitted changes (including new files) update the docs: every changed file in an area of `.aw_registry/quality/docs-impact-map.json` needs one of that area's pages and the changelog changed too, unless it is a test, a fixture, a whitespace-only edit, or covered by a `Docs-Impact: none — <reason>` commit trailer. `--staged` checks the staged change (the `commit-msg` hook passes the message with `--message-file`); `--range` checks commits, as CI does. `--references` instead checks that hand-written docs name no missing script, option, `aw-memory` command, or repository path, that every script in `scripts/` is on this page, and that every glob in the map matches a file. `--hook stop` is the Claude Code, Codex, and Antigravity (`--antigravity`) Stop hook: it reads the hook JSON on stdin, asks the agent once per session to update the listed docs, and exits 0 on any error.
- **Exit codes**: 0 ok, 1 docs missing or stale references, 2 a usage, map, or Git error.
- **When**: before committing; the Git hooks and CI run it. See [Writing docs](../contributing/writing-docs.md).
- **Reads**: the map, Git (the diff, commit messages, `.gitignore`), the hand-written docs, and the `aw-memory` usage. **Writes**: nothing, except the Stop hook's per-session record in the Git directory (`docs-impact-stop.json`).

### `docs-impact.test.mjs`

`node --test scripts/docs-impact.test.mjs`

- **Checks**: the docs impact check on temporary Git repositories: missing docs named with their pages, docs plus changelog passing, the trailer, the exemptions, pull request and push ranges including the zero SHA and a force-push, the reference checks, map validation, and the Stop hook asking once per session and failing open.
- **When**: after changing `docs-impact.mjs`, its library, or the map.

### Project memory tests

`node --test scripts/project-memory-contract.test.mjs scripts/mnema-shim.test.mjs && npm --prefix packages/mnema test`

- **Checks**: `project-memory-contract.test.mjs` validates the workspace registry fixtures against the schema contract and exercises `scripts/aw-memory.mjs` across Claude, Codex (`--codex-user`), Cursor (`--cursor-user`), Copilot (`--copilot-user` for both Copilot CLI and VS Code Copilot), OpenCode (`--opencode-user`), and Antigravity (`--antigravity-user`) hooks (`<= 4000` heavy-ledger startup including `MEMORY_DATA_NOTICE`, `<= 120` unchanged resume delta, `<= 3000` prompt compose with watchdog + docs-access, and `<= 450` non-git directive); `mnema-shim.test.mjs` verifies the `aw-memory` shims; and `packages/mnema/test/` runs the full standalone Mnema unit, hook, guard, retrieval, compaction, and adoption suite across Claude Code, Codex CLI, Cursor, Copilot, OpenCode, Antigravity, and Git.
- **When**: after changing `scripts/aw-memory*.mjs` or updating the `packages/mnema` submodule.

## Project memory

### `aw-memory.mjs`

`node scripts/aw-memory.mjs <command> [--root <dir>]`

Runs the Mnema engine (`packages/mnema/bin/mnema.mjs`) as AW memory through `scripts/lib/mnema-bridge.mjs` and `scripts/lib/aw-brand-env.mjs`: it maps `AW_MEMORY_*`, `AW_HOME`, and `AW_USER_SETTINGS` to Mnema's variables, defaults `MNEMA_CLI_NAME` to `'aw-memory'` and `MNEMA_DEFAULT_BIN`/`MNEMA_DEFAULT_MCP_BIN` to `scripts/aw-memory.mjs` and `scripts/aw-memory-mcp.mjs` (preloading `scripts/lib/mnema-preload.mjs` via `NODE_OPTIONS` for background child processes) so upstream `packages/mnema` emits `aw-memory` commands, `~/.aw-memory/*` config/registry/schedule paths, `com.aw-memory.upkeep` jobs, and `aw-memory` keychains/hooks directly, and resolves `MNEMA_STORE_DIR` dynamically via `resolveStoreDir` (checking the main checkout's store layout first for linked worktrees so a tracked or stale worktree copy never overrides main, preferring `.aw/memory` over `.mnema`, and falling back to the superproject for submodules, while respecting explicit `AW_MEMORY_STORE_DIR` / `MNEMA_STORE_DIR` overrides). Thin backward-compatible re-export shims under `scripts/lib/memory/` (`hook-install`, `schedule`, `ai-config`, `keychain`, `mcp-install`, `setup-detect`) import `aw-brand-env.mjs` first and re-export the canonical upstream modules from `packages/mnema/lib/memory/`. Under Memory SSOT, `record` and `close-session` verify evidence and accept directly into `events.jsonl` (`accepted_by: "agent-direct"`; `--candidate` queues in `inbox.jsonl`), symmetric `docs_access: "block"` guards internal `human_docs` while `detectBuiltDocSurfaces` (`context.product_docs`) exempts built documentation frameworks, `compact --apply --purge-doc-facts` archives purged `doc_fact` records and inactive history to `events.archive.jsonl` + `cache/archive-index.json` with `archived_supersedes` lineage and `<= 64 KiB` projections, `scaffold create-new --with-docs` makes placeholder docs opt-in, and `ensureSsotMigration` self-heals existing stores automatically across `SessionStart`, `aw-memory status`, `mnema_boot`/`mnema_status`, and `upkeep --all`. It also exposes `aw-memory status` (reporting store/git/excluded/declined state and auto-initializing eligible uninitialized git repos), `aw-memory bootstrap-repo` (`--name` to run `git init -b main` + `.aw/memory/`, or `--decline` to silence future non-git prompts), `aw-memory schedule prune` (`--dry-run`, `--json`) to remove missing directories and broken worktrees from `~/.aw-memory/projects.json`, `aw-memory import claude-auto` to import Claude Code private auto-memory notes into `.aw/memory/` candidates (see [Memory configuration](./memory-config.md#importing-claude-code-auto-memory-aw-memory-import-claude-auto)) and `aw-memory doctor --harness claude|codex|cursor|copilot|antigravity|opencode|all [--json]` to audit one or all six live user-level Claude Code, Codex, Cursor, Copilot, Antigravity, and OpenCode configurations against the [Claude Code reference](./claude-code-reference.md) contract and parity checklist. When `packages/mnema` is empty (a plain `git pull`) or broken (`packages/mnema/lib/memory` missing), `prepareMnema()` returns `false` and prints `git -C <clone> submodule update --init packages/mnema` to stderr instead of throwing: hook calls exit 0 (SessionStart also tells the agent), direct calls exit 1. With no arguments it prints the concise core commands; pass `--help --all` for the full reference captured in [Memory CLI](./generated/memory-cli.md). Start from [Project Memory](../project-memory/index.md).

### `aw-memory-mcp.mjs`

`node scripts/aw-memory-mcp.mjs [--root <dir>]`

Runs mnema's `startMcpServer` overlay through the same bridge as `aw-memory.mjs`, serving the [memory tools](./generated/memory-mcp-tools.md) plus the five read-only AW tools from `scripts/lib/aw-mcp-overlay.mjs` over stdio JSON-RPC 2.0. Only a root given with `--root` or `MNEMA_ROOT` lets `mnema_boot` self-heal the store; a folder the client picked never does. It is registered only when you opt in with `--mcp-clients`. Registration is in [MCP Server](../project-memory/project-memory-mcp.md).

### `memory-doc-extract-eval.mjs`

`node scripts/memory-doc-extract-eval.mjs [--ai auto|off] [--review] [--max-reviews <n>] [--json]`

Measures `aw-memory import docs` on the fixture in `packages/mnema/test/fixtures/memory-doc-extract/`: facts per doc, quotes dropped by verification, AI calls, and time, scored against hand-labelled expected facts. It works on a temporary copy. `--ai auto` uses the same AI as auto-review and can spend model calls; `--ai off` measures the rules alone. With `--review` it also runs auto-review on the extracted candidates.

## Token usage

### `token-bench.mjs`

`node scripts/token-bench.mjs report [--days <N>] [--app <claude|codex|cursor|copilot|antigravity|opencode|all>] [--json] [--out <dir>] [--no-write] [--claude-dir <dir>] [--codex-dir <dir>] [--copilot-dir <dir>] [--antigravity-dir <dir>] [--gemini-dir <dir>] [--opencode-db <path>]`

- **Does**: aggregates local transcript metrics (token counts, context growth percentiles, compactions, entrypoints, `hook_additional_context`, `skill_listing` sizes, Bash `tool_result` lengths, and compaction cap simulations across `150000`, `200000`, `300000`, and `400000` tokens for `claude`, `codex`, `antigravity`, and `copilot`) across `claude`, `codex`, `copilot`, `antigravity` (`antigravity`, `antigravity-cli`, `antigravity-ide`), `opencode`, and `cursor` (`not_measurable`), with zero prompt or message text in any output. Pass `--help` or `-h` for usage. See [Measure token usage](../guides/token-usage.md).
- **When**: before and after token-optimization changes, or via the `token-bench` shim in `~/.agents/bin`.
- **Reads**: `~/.claude/projects`, `~/.codex/sessions`, `~/.copilot/session-state/*/events.jsonl` (`--copilot-dir <dir>` overrides), `~/.gemini` (`antigravity/brain`, `antigravity-cli/brain`, `antigravity-ide/brain`), and numeric columns of `session_v2` in `~/.local/share/opencode/opencode.db` (`--opencode-db <path>` overrides, included by default under `--app all`), resolving default directories under `AW_HOME` when set.
- **Writes**: `~/.cache/aw-token-bench/latest.json` (or `$AW_HOME/.cache/aw-token-bench/latest.json` when `AW_HOME` is set) atomically unless `--no-write` is passed; refuses with exit code `1` if `--out` resolves inside a git working tree.

### `token-ab.mjs`

`node scripts/token-ab.mjs run [--tasks <file.json>] --driver <stub|codex|agy> [--repo <dir>] [--runs-dir <dir>] [--out <dir>] [--timeout-ms <ms>] [--max-budget-tokens <N>] [--judge <stub|codex|agy>] [--seed <N>] [--model <name>] [--stub-script <path>] [--keep-runs] [--json]`
`node scripts/token-ab.mjs compare --baseline <file.json> [--ab-report <file.json>] [--out <dir>] [--repo <dir>] [--days <N>] [--claude-dir <dir>] [--codex-dir <dir>] [--antigravity-dir <dir>] [--gemini-dir <dir>] [--no-bench] [--json]`

- **Does**: `run` executes hooks-on vs hooks-off tasks in isolated scratch copies with per-task timeouts, `-pid` process-group teardown, cumulative token budget caps, seeded blind-judge scoring (`candidate-a`/`candidate-b`), and zero raw prompt or message text in any output. `compare` runs S1–S8 and S10 deterministic slice probes (S10: another app's work on a thread leaves every SessionStart card byte-identical, so the prompt cache still hits, and reaches a session that sends `resume <thread id>` only in its first prompt, once, within 2,500 characters, with that Claude Code session named after the thread) alongside optional `token-bench` baseline/A/B comparison and checks for counter-intuitive regressions. Rejects `--driver claude` and `--judge claude` immediately with exit code `2` (zero `claude -p` calls by policy). See [Measure token usage](../guides/token-usage.md) and [Token Optimization A/B Report](../project-memory/design/token-optimization-ab-report.md).
- **When**: when verifying token-optimization slices or running headless A/B evaluations.
- **Reads**: `scripts/fixtures/token-ab/tasks.json` (or `--tasks`), `--baseline`, optional `--ab-report`, and isolated probe inputs.
- **Writes**: `ab-report.json` (`run`) and `final-comparison.json` (`compare`) atomically in `--out` (default `~/.cache/aw-token-bench`); refuses with exit code `1` if `--out` or `--runs-dir` resolves inside a git working tree.

## Supporting files

| Path | What it is |
| --- | --- |
| `scripts/lib/` | Shared modules: `paths.mjs` (repository paths), `registry.mjs` (registry loading, `MIRROR_CATEGORIES`, mirror slugs), `mirror.mjs` (mirror contents, `SKILL_PHASES`, link rewriting), `rules.mjs` (manifest validation and the digest), `quality.mjs` (the skill rubric checks), `markdown.mjs` (frontmatter, headings, links), `neutrality.mjs` (neutrality patterns), `reporting.mjs` (report tables and paths), `docs-catalog.mjs` (the docs generator), `docs-impact.mjs` (the docs impact map, trailer, and reference checks), `skill-nudge-install.mjs` (Claude `PostToolBatch` and Antigravity `aw-skill-nudge` hook merge/remove helpers using `stableNodePath` to avoid versioned Cellar Node paths), `hook-health.mjs` (cross-app hook and OpenCode v2 plugin validation honoring `AW_*_USER_SETTINGS`/`MNEMA_*_USER_SETTINGS`, empty plugin-dir detection, and `--fix-safe`), `health-hook-install.mjs` (health hook settings and `aw-added-settings.json` helpers, including `modelSettings` shape validation), `rtk-wiring.mjs` (`rtk` `PATH` probe and fail-open `PreToolUse` / OpenCode `rtk.json` merge/remove helpers), and `vscode-jsonc.mjs` (comment- and trailing-comma-safe JSONC updater managing VS Code `"chat.useAgentsMdFile": true` in user `settings.json` via sibling `aw-added-settings.json`, honoring `AW_VSCODE_USER_DIR`). Project memory lives in `packages/mnema/lib/memory/`; `aw-brand-env.mjs` (setting `MNEMA_CLI_NAME`, `MNEMA_DEFAULT_BIN`, and `MNEMA_DEFAULT_MCP_BIN`), `mnema-bridge.mjs` (with `resolveStoreDir`, `useClaudeProjectDir` ignoring `--codex-user`/`--antigravity-user`/`--cursor-user`/`--copilot-user`/`--opencode-user`, `MNEMA_*` brand defaults, and `prepareMnema()` checking `packages/mnema/lib/memory`), and `mnema-preload.mjs` (loading `aw-brand-env.mjs` into background children) run it as AW memory, while `memory/` holds six thin backward-compatible re-export shims (`hook-install`, `schedule`, `ai-config`, `keychain`, `mcp-install`, `setup-detect`) that import `aw-brand-env.mjs` first and re-export from `packages/mnema/lib/memory/`. |
| `scripts/codemods/remove-ponytail-lens-bullets.mjs` | A one-off codemod kept for history: it removed a restated bullet from every canonical skill when that guidance became a compiled rule. Running it again changes nothing. |
| `scripts/fixtures/empty-target-repo/` | Documents the shape of the empty target repository the installability smoke test copies into. |

## Git hooks

| File | What it does |
| --- | --- |
| `.githooks/install.sh` | Run from the repository root (`./.githooks/install.sh`), in a clone or a linked worktree. Sets `git config core.hooksPath .githooks` and makes the hooks executable. Git does not use these hooks until you run it. |
| `.githooks/pre-commit` | Runs `sync-rules --check`, `sync-skills --check`, the workspace tests, `sync-docs --check`, `docs-impact --references`, and `git diff --check`. Any failure stops the commit. It does not build the docs site or run the memory tests; CI does. Because the generated docs are gitignored, run `node scripts/sync-docs.mjs` once before the first commit. |
| `.githooks/commit-msg` | Runs `node scripts/docs-impact.mjs --staged --message-file <file>`, which stops a commit that changes a mapped area without its docs and a changelog entry, unless the message has a `Docs-Impact: none — <reason>` trailer. |
| `.githooks/README.md` | The same instructions in the repository. |

These are this repository's own hooks. Project memory installs separate hooks into the projects that use it; see [Hooks And The Guard](../project-memory/hooks-and-guard.md).
