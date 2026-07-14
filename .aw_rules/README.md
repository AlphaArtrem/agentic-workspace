# Engineering Rules

`.aw_rules/rule-manifest.json` is the single source of truth for engineering rules.

## Structure

```text
.aw_rules/
  rule-manifest.json   # canonical rules: id, severity, domains, statement
  AGENTS.md            # generated human-readable digest (do not edit)
  README.md
```

## How rules reach agents

Rules are compiled into the generated instruction files (`AGENTS.md`, `CLAUDE.md`,
`AGENT.md`, `.cursor/rules/agentic-workspace.mdc`) by `scripts/sync-instructions.mjs`,
so every agent loads them automatically — no explicit rule lookup is required.
Rules that need deeper guidance point at a registered reference by name; references
are distributed through the generated `.agents/references/` mirror.

## Editing rules

1. Edit `rule-manifest.json`.
2. Run `node scripts/sync-rules.mjs` to regenerate `.aw_rules/AGENTS.md`.
3. Run `node scripts/sync-instructions.mjs` to regenerate the instruction files.

`node scripts/sync-rules.mjs --check` verifies the generated digest is in sync
(enforced by the pre-commit hook and CI).

## Severity

- `MUST`: required for merge or release readiness.
- `SHOULD`: recommended default; exceptions need a stated reason.
- `MAY`: optional guidance.
