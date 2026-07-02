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

The default simplification policy lives in `.aw_rules/AGENTS.md`. Use
`.aw_rules/domains/universal/references/ponytail-simplification-ladder.md`
when a task benefits from a fuller YAGNI/reuse/stdlib/native-first ladder and
its guardrails.

## Severity

- `MUST`: required for merge or release readiness.
- `SHOULD`: recommended default; exceptions need a reason.
- `MAY`: optional guidance.
