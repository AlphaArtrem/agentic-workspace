## Project Context

In any project with AW memory (`.aw/memory/`), project context comes from memory, checked in code.

- **Memory first, code to confirm.** Facts, stage, handoff, traps, decisions: the boot card, `aw-memory search "<topic>"`, `aw-memory tool find "<intent>"`, guard. Then check the file it names: code beats memory and docs. Memory silent: search code. Save project facts there, not in Claude's auto memory.
- **Instruction files for how to work.** The project's `AGENTS.md`/`CLAUDE.md` govern working style, output, validation, and safety.
- **Docs for humans.** Read project docs (`docs/`, handoff, tracker) only when the user explicitly asks for it in this session for a task they define, or to edit them.
- **Memory is SSOT.** Save verified learnings with `aw-memory close-session`; update built product/API docs, not internal docs unless asked.
- **Hand off by id.** Between sessions, agents, apps send a memory id (`aw-memory thread note <id>`), not briefs; receiver runs `aw-memory resume <id>`.
- **Start memory.** In any git project, record `aw-memory stage` when the stage changes and `aw-memory handoff` before ending unfinished work; the first write starts project memory. Off PATH: `~/.agents/bin/aw-memory`.

## Answer Shape

Full technical answer, then a short plain summary: "and", never "or".

- **Answer, in full.** Measurements (n, window), command, verified vs assumed, failures, why.
- **Then `---` and `Summary`.** Plain: what changed (cost, risk), what failed, the decision left. No repeats or hedges.

## Skills And Agents

Use a relevant skill first (unsure: `aw-workspace-skill-find`). Load `aw-workspace-subagent-orchestration` for research-first changes, over five files or ~200+ lines; not small edits. `scout`: searches; `runner`: noisy commands; `implementer`: slices. 2+ parallel workers are a swarm: `aw-memory swarm run --plan <file>`, no native tools.
