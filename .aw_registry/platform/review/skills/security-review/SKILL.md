---
name: platform-review:security-review
description: Use when reviewing changes for access control, input validation, output safety, secret handling, and data isolation risks.
---

# Security Review

## Goal

Surface security-relevant changes as concrete findings with clear evidence and realistic impact.

## Workflow

1. Start from the changed attack surface.
   Review routes, inputs, storage, secrets, rendering paths, and privileged operations touched by the diff.
2. Check trust boundaries.
   Verify authentication, authorization, tenant or account isolation, and internal caller assumptions.
3. Review validation and output handling.
   Look for unsanitized rendering, weak input checks, unsafe deserialization, or injection paths.
4. Check secrets and configuration.
   Ensure credentials, tokens, and security-sensitive flags are stored and used safely.
5. Tie findings to exploitability.
   Explain what an attacker or mistaken caller could actually do with the flaw.
6. Report in a normalized format.
   Security findings should be precise enough to patch, verify, and triage later.

## Output

Produce:

- finding title
- severity and confidence
- affected surface
- evidence
- exploit scenario
- remediation and verification expectation

## Guardrails

- Avoid vague security speculation without a concrete path or missing control.
- Do not inflate severity when the impact is minor or well-contained.
- A security review without evidence is an opinion, not a finding.

## References

- [security-checklist](../../../../workspace/references/security-checklist.md)
- [findings-severity](../../references/findings-severity.md)
- [review-evidence](../../references/review-evidence.md)
- [security-finding-format](../security-finding-format/SKILL.md)
