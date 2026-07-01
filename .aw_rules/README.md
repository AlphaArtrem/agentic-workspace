# Engineering Rules

`.aw_rules/` contains compact standards for developers and AI coding agents.

## Structure

```text
.aw_rules/
  AGENTS.md
  rule-manifest.json
  domains/
    universal/
    frontend/
    backend/
    api-design/
    mobile/
    data/
    infra/
    security/
    qa/
```

## Loading Order

1. Load `.aw_rules/AGENTS.md`.
2. Load `.aw_rules/rule-manifest.json`.
3. Load the active domain file under `.aw_rules/domains/<domain>/AGENTS.md`.
4. Load detailed references only when needed.

## Severity

- `MUST`: required for merge or release readiness.
- `SHOULD`: recommended default; exceptions need a reason.
- `MAY`: optional guidance.
