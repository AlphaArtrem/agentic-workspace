## Project Context

In any project with AW memory (`.aw/memory/`), project context comes from memory only.

- **Memory for facts.** Facts, stage, handoff, traps, and decisions come from the boot card, `aw-memory search "<topic>"`, `aw-memory tool find "<intent>"`, and the guard. If memory is silent, say so; don't fill gaps from docs. Save project facts there, not in Claude's auto memory.
- **Instruction files for how to work.** The project's `AGENTS.md`/`CLAUDE.md` govern working style, output, validation, and safety; take facts from memory even where they point at docs.
- **Docs for humans.** Read project docs (`docs/`, handoff, tracker) for context only when the user explicitly asks for it in this session for a task they define, or to edit them.
- **Change behaviour, update both.** Update the related human docs concisely and capture learnings with `aw-memory close-session`.
- **Start memory.** In any git project, record `aw-memory stage` when the stage changes and `aw-memory handoff` before ending unfinished work; the first write starts project memory. If `aw-memory` is not on PATH, run `~/.agents/bin/aw-memory`.

## Answer Shape

Full technical answer first, then a short plain-language summary: "and", never "or".

- **Answer, in full.** Measurements with sample size and window, the command, verified vs assumed, what failed and why.
- **Then `---` and `Summary`.** Ordinary words: what changed (cost, risk, behaviour), what did not work stated outright, the one decision now the reader's. No repeated numbers, unexplained shorthand, or hedging.

## Skills And Agents

Use a relevant skill before acting; core skills list in full, others by name (unsure: `aw-workspace-skill-find`). Before editing more than five files, load `aw-workspace-subagent-orchestration`; do questions, summaries and small edits directly. Give `scout` searches, `runner` noisy commands and `implementer` slices, each with only the facts it needs.
