---
name: platform-frontend:frontend-security-audit
description: Use when auditing frontend code for unsafe rendering, token exposure, redirect handling, storage risks, and browser-side attack surfaces.
---

# Frontend Security Audit

## Goal

Find browser-side security weaknesses before they ship as XSS, unsafe redirects, token leaks, or trust-boundary mistakes.

## Workflow

1. Review the changed client-side surface.
   Focus on rendering paths, URL construction, storage, auth flows, and user-controlled content.
2. Check unsafe DOM patterns.
   Look for raw HTML injection, dangerous URL handling, or bypasses around sanitization and escaping.
3. Review token and secret exposure.
   Note where credentials, tokens, or sensitive state are stored, logged, or propagated.
4. Check navigation and redirect trust.
   User-controlled redirect targets and dynamic links need explicit safety constraints.
5. Tie findings to exploit scenarios.
   Explain how a browser-side attacker or malicious input could use the flaw.
6. Keep the frontend lens distinct.
   Focus on client-visible attack surface while linking broader security review only when needed.

## Output

Produce:

- surface category
- file and evidence
- exploit scenario
- safe replacement direction
- verification expectation

## Guardrails

- Do not label every dynamic string as a vulnerability without a concrete sink.
- A security finding should describe the real attack path, not just a scary API name.
- Client-side mitigations should not assume the backend will always save them.

## References

- [frontend-review-checklist](../../references/frontend-review-checklist.md)
- [testing-hooks](../../references/testing-hooks.md)
