## Project Context

In any project with AW memory (`.aw/memory/`), project context comes from memory only.

- **Memory for facts.** Facts, stage, handoff, traps, and decisions come from the boot card, `aw-memory search "<topic>"`, `aw-memory tool find "<intent>"`, and the guard. If memory is silent, say so; do not fill the gap from docs.
- **Instruction files for how to work.** The project's `AGENTS.md`/`CLAUDE.md` govern working style, output, validation, and safety; take facts from memory even where they point at docs.
- **Docs for humans.** Read project docs (`docs/`, handoff, tracker) for context only when the user explicitly asks for it in this session for a task they define, or to edit them.
- **Change behaviour, update both.** Update the related human docs concisely, record `aw-memory stage`/`handoff` when they change, and capture learnings with `aw-memory close-session`.

## Answer Shape

Full technical answer first, then a short plain-language summary: "and", never "or".

- **Answer, in full.** Measurements with sample size and window, the command, verified versus assumed, what failed and why.
- **Then `---` and `Summary`.** Ordinary words: what changed (cost, risk, behaviour), what did not work stated outright, the one decision now the reader's. No repeated numbers, unexplained shorthand, or hedging.

## Skill Usage

Use a relevant skill before acting. Core skills list in full, others by name; if unsure, use `aw-workspace-skill-find`.
