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

## Browser-Side Surfaces

- Rendering sinks: raw HTML, markdown, template interpolation, SVG injection, style injection, rich text editors, and third-party embeds.
- URL and navigation: redirect parameters, `window.open`, deep links, iframe sources, image sources, download links, and router guards.
- Storage and credentials: local storage, session storage, cookies visible to JavaScript, in-memory tokens, logs, analytics payloads, crash reports, and query strings.
- Cross-window messaging: `postMessage`, broadcast channels, service workers, shared workers, extensions, and embedded app boundaries.
- File and clipboard flows: upload previews, generated downloads, paste handling, drag and drop, and client-side MIME assumptions.
- Feature flags and environment variables: client bundles must not contain secrets or privileged internal configuration.

## Verification Expectations

- identify the source, transformation, and sink for user-controlled data
- prove sanitization or encoding happens at the correct boundary
- restrict redirects and external links to allowed targets or protocols
- keep privileged authorization decisions server-side
- add tests or security notes for high-risk rendering and redirect paths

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

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [frontend-review-checklist](../../references/frontend-review-checklist.md)
- [testing-hooks](../../references/testing-hooks.md)
