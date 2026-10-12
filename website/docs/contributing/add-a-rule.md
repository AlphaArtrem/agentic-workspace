---
title: Add a rule
description: Add or change an engineering rule in the rule manifest and compile it into every agent's instructions.
sidebar_position: 4
keywords: [add a rule, rule-manifest.json, sync-rules, sync-instructions, MUST, SHOULD, repo-rule-generation]
---

# Add a rule

Engineering rules live in one file, `.aw_rules/rule-manifest.json`. `sync-rules` compiles them into `.aw_rules/AGENTS.md`, and `sync-instructions` appends the same digest to `AGENTS.md`, `CLAUDE.md`, `AGENT.md`, and the Cursor rule, so every agent reads every rule at session start without looking anything up. See [Rules System](../concepts/rules-system.md) for the design.

Rules cost context in every session, so add one only for a repeatable expectation you can check in review. The `aw-workspace-repo-rule-generation` skill ([Repository Rule Generation](../catalog/skills/workspace/repo-rule-generation.md)) walks through collecting evidence, drawing the boundary, and wording the statement.

## 1. Add the entry

Append an object to the `rules` array. An existing entry looks like this:

```json
{
  "id": "api-design/stable-error-codes",
  "severity": "SHOULD",
  "domains": ["api-design"],
  "statement": "Return stable error codes with safe messages that do not leak internals."
}
```

| Field | Required | Contract (checked by `scripts/lib/rules.mjs`) |
| --- | --- | --- |
| `id` | yes | Unique. The convention is `<primary domain>/<kebab-case summary>`. It becomes the rule's anchor on the [Engineering rules](../reference/generated/rules.md) page, so do not rename it casually. |
| `severity` | yes | `MUST` (required for merge or release readiness), `SHOULD` (the default; exceptions need a stated reason), or `MAY`. The manifest's `severities` map explains the first two and is shown as the legend on the rules page. |
| `domains` | yes | At least one of `universal`, `security`, `backend`, `api-design`, `frontend`, `mobile`, `data`, `infra`, `qa`. The **first** domain decides where the rule appears: `universal` goes under "Always", any other under that domain's heading. Later domains are recorded but not used by any output yet. |
| `statement` | yes | One non-empty sentence that says what is required. It is printed verbatim after the severity. |
| `never` | no | `true` lists the rule under "Never" instead. Phrase the statement as a prohibition ("Never ..."). |
| `reference` | no | The `name` of a registered reference with the details, for example `workspace:security-checklist`. An unregistered name fails the sync. The digest adds `(details: <file name> in the installed references)`. |

The compiled digest must stay under 8 KiB, or `sync-instructions` refuses to write. Rules in a domain listed under `domainPaths` load only for matching files in Claude Code, so give a new domain its globs there. It is about 5.4 KiB with the current 44 rules, so prefer a short statement plus a `reference` over a long statement.

## 2. Compile and check

`sync-rules` rewrites `.aw_rules/AGENTS.md`, `sync-instructions` rewrites the four instruction files, and `sync-docs` rewrites the Engineering rules page. Then check:

```bash
node scripts/sync-rules.mjs
node scripts/sync-instructions.mjs
node scripts/sync-docs.mjs
node scripts/sync-rules.mjs --check
node --test scripts/generic-workspace.test.mjs
node scripts/sync-docs.mjs --check
```

The workspace tests confirm the digest reaches every instruction file. Because the installer links `~/.claude/CLAUDE.md` and `~/.codex/AGENTS.md` to the generated files, the new rule is live for your agents as soon as `sync-instructions` runs; new sessions pick it up.

Commit the manifest together with `.aw_rules/AGENTS.md`, the only generator output that is committed, so reviewers see the compiled text. `sync-rules --check` fails in the pre-commit hook and in CI when you forget.

## Change or remove a rule

Edit or delete the entry and run the same commands. If you unregister a reference that a rule still names in `reference`, `sync-rules` fails with `points at unregistered reference`.

## Rules for one project only

This manifest is for rules that hold in any project. For rules that belong to one consuming project, put them in that project's own `AGENTS.md` or `CLAUDE.md`. The `.aw_rules.local/` folder name is a convention some projects use for this, but no script in this workspace reads it; see [Customize the template](../guides/customize-the-template.md#add-project-specific-rules).
