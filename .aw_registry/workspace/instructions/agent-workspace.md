## Workspace Contract

- Use this workspace as a generic engineering template.
- Do not introduce organization-specific names, private URLs, cloud project identifiers, or product assumptions unless the user explicitly asks for a project-specific fork.
- Keep guidance concise, reusable, and easy to adapt across repositories and teams.

## Rules And Sources

- Treat `.aw_registry/` as the canonical reusable source for skills, references, and shared workflow guidance.
- Treat `.agents/skills/` and `.agents/references/` as generated tool-facing outputs.
- The Engineering Rules section below is compiled from `.aw_rules/rule-manifest.json`; edit the manifest, not the generated files.

## Skill Usage

- Use the generated skill catalog when a relevant workflow or domain skill applies.
- Mirrored skills are named `aw-<category>-<slug>`; `.agents/skills/README.md` lists them all by category and task phase.
- Prefer narrow, relevant skills over broad “do everything” behavior.
- Regenerate generated outputs after changing canonical skills or canonical instruction sources.

## Working Style

- Prefer reusable guidance over company-specific policy.
- Preserve the separation between reusable template content and consuming-project local overrides.
- Keep documentation actionable, implementation guidance focused, and examples neutral.

## Project Context

In any project with AW project memory (a `.aw/memory/` directory), project context comes from memory only.

- **Memory for facts.** Facts, current state, traps, decisions, and handoff come from the session-start boot context, `aw-memory search "<topic>"`, `aw-memory tool find "<intent>"`, and the guard. If memory has nothing on a topic, say so; do not fill the gap from docs.
- **Instruction files for how to work.** The project's `AGENTS.md` and `CLAUDE.md` still govern working style, output format, validation, and safety rules. Follow them, but take project facts from memory even where they point at docs.
- **Docs for humans.** Project docs (`docs/`, handoff, tracker, and traps files) are human reference. Read them for context only when the user explicitly asks for it in this session for a task they define, or to edit them.
- **Change behaviour, update both.** When a change alters behaviour, update the related human docs concisely and to the point, and capture the learning in memory (`aw-memory close-session`).

## Answer Shape

Every response gives the full technical answer first, then ends with a short plain-language summary. The rule is "and", never "or".

- **The answer, in full.** Whatever the question needed: measurements with their sample size and window, the command or query that produced them, what was verified and what was assumed, what failed and why. Do not thin this out to make room for the summary.
- **Then a separator (`---`) and a `Summary`.** A few sentences or a handful of bullets in ordinary words, saying what the work means rather than repeating it.
- The summary carries what changed (cost, risk, users, or what the system now does differently), anything that did not work stated outright, and the one decision or action now the reader's, if any.
- The summary leaves out numbers repeated for their own sake (a number belongs only when it is the point), internal shorthand or symbol names the body already explained, and hedging: if the body concluded something, the summary says it.
- Why: the technical body makes the work checkable and is what future sessions read; the summary is what a busy reader uses to decide where time and money go next.

## Validation

- Run `node scripts/sync-rules.mjs` and `node scripts/sync-instructions.mjs` after changing `.aw_rules/rule-manifest.json` or this canonical instruction source.
- Run `node scripts/sync-skills.mjs --check` after changing canonical skills.
- In this workspace, a change to scripts, hooks, CI, or canonical sources updates the docs pages `node scripts/docs-impact.mjs` names and adds an entry to `website/docs/changelog.md`, in the same commit. When no reader of the docs would notice the change, add the commit trailer `Docs-Impact: none — <reason>` instead.
- Before considering workspace changes ready, run:
  - `node --test scripts/generic-workspace.test.mjs`
  - `node --test scripts/installer-setup.test.mjs`
  - `node scripts/sync-docs.mjs --check`
  - `node scripts/docs-impact.mjs --staged` and `node scripts/docs-impact.mjs --references`
  - `npm --prefix website ci && npm --prefix website run build`
  - `git diff --check`
