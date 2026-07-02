---
name: platform-review:security-finding-format
description: Use when writing security findings so severity, evidence, impact, and remediation are consistent and actionable.
---

# Security Finding Format

## Goal

Normalize security findings so they can be triaged, patched, and verified without interpretation gaps.

## Required Fields

Every security finding should include:

- stable title or id
- severity
- confidence
- affected surface
- evidence
- exploit or misuse scenario
- remediation direction
- verification expectation

## Writing Rules

1. Name the concrete weakness.
   The finding title should describe the control gap, not just the file name.
2. Cite exact evidence.
   Point to the changed path, route, query, config, or output behavior that demonstrates the issue.
3. Explain realistic impact.
   Describe what could actually happen, not a generic category label.
4. Keep remediation directional.
   Say what class of fix is needed, even if implementation details remain open.
5. Make verification testable.
   A reviewer should know what proof would demonstrate the issue is fixed.
6. Separate confidence from severity.
   A serious issue with weak evidence is not the same as a high-confidence exploit path.

## Example Shape

```markdown
[HIGH] Missing tenant scoping on account query
Evidence: `services/account-service.ts:42` queries records by `accountId` without tenant filter.
Impact: a caller with a valid account identifier from another tenant can retrieve cross-tenant data.
Remediation: derive tenant context from trusted auth and include it in the query predicate.
Verification: add a denial test proving cross-tenant access returns no data.
```

## Guardrails

- Do not emit vague findings like "possible security issue" without a surface and scenario.
- Avoid remediation that is so generic it cannot guide the next change.
- If confidence is low, say why instead of overstating the finding.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [findings-severity](../../references/findings-severity.md)
- [review-evidence](../../references/review-evidence.md)
