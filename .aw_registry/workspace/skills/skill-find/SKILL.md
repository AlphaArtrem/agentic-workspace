---
name: workspace:skill-find
description: Use when no listed skill clearly fits the task or several might, to search all workspace skills and references by keyword and pick the right one.
---

# Skill Find

## Goal

Pick the right skill or reference for a task without loading them all.

## Workflow

1. Skip this for tasks a listed core skill already covers.
2. Run `aw-skills find "<task in a few words>"` (if `aw-skills` is not on `PATH`, run `"$HOME/.agents/bin/aw-skills" find "<task in a few words>"`, or `node "<this-skill-dir>/find.mjs" "<task in a few words>"` / `node "${CLAUDE_SKILL_DIR}/find.mjs" "<task in a few words>"`).
3. Read the file of the top hit, then follow it as the skill.
4. If the top hit misses, rephrase with other keywords or add `--limit 5`.

## Output

The name of the chosen skill or reference and why it fits, then work done by following it.

## Guardrails

- Results marked `.md` under `references/` are reading material, not skills; use them as context.
- `--type skill` or `--type reference` narrows the search; `--json` gives machine output.
- The search is lexical: use the nouns and verbs the skill would use, not a full sentence.
