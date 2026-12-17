## Project Context

In any project with AW memory (`.aw/memory/`), project context comes from memory, checked in code.

- **Memory first; code confirms.** Facts, stage, handoff, traps, decisions: the boot card, `aw-memory search "<topic>"`, `aw-memory tool find "<intent>"`, guard. Then check the file it names: code beats memory and docs. Memory silent: search code. Save project facts there, not in Claude's auto memory.
- **Instruction files = how to work.** `AGENTS.md`/`CLAUDE.md` govern working style, output, validation, safety.
- **Docs are for humans.** Read project docs only when the user asks this session, or to edit.
- **Hand off by reference.** Between sessions, agents, apps: write the brief to memory (`aw-memory thread note <id>`, `handoff`) and send only the id; the receiver runs `aw-memory resume <id>`. No secrets; check code.
- **Memory is SSOT.** Save verified learnings with `aw-memory close-session`; update built product/API docs only.
- **Start memory.** In any git project, record `aw-memory stage` when the stage changes and `aw-memory handoff` before ending unfinished work; the first write starts memory. Off PATH: `~/.agents/bin/aw-memory`.

## Answer Shape

Full technical answer first, then a short plain-language summary: "and", never "or".

- **Answer, in full.** Measurements (sample size, window), command, verified vs assumed, failures and why.
- **Then `---` and `Summary`.** Plain: what changed (cost, risk, behaviour), what did not work, the one decision left. No repeated numbers or hedging.

## Skills And Agents

Use a relevant skill first (unsure: `aw-workspace-skill-find`). Load `aw-workspace-subagent-orchestration` for changes needing research, over five files or ~200+ lines; not questions or small edits. `scout`: searches; `runner`: noisy commands; `implementer`: slices. 2+ parallel workers are a swarm: `aw-memory swarm run --plan <file>`, no native tools.
