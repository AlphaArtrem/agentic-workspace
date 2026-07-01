---
name: workspace:security-review
description: Use when reviewing changes for input validation, access control, secret handling, unsafe output, data exposure, and other common application-security risks.
---

# Security Review

## Goal

Find security-relevant defects early and tie them to the actual threat surface.

## Checklist

### Inputs and Boundaries

- Validate external input at the boundary.
- Reject or sanitize unexpected formats, sizes, and states.
- Prefer allow-lists and typed parsing over ad-hoc checks.

### Authorization and Data Access

- Confirm the caller can perform the action.
- Ensure tenant, account, or user context comes from trusted server-side state.
- Check that read and write paths enforce the same access assumptions.

### Output and Rendering

- Avoid unsafe HTML, script execution, or template injection paths.
- Escape untrusted content when rendering or serializing it.
- Review redirects, URLs, and file handling for unsafe destinations or names.

### Secrets and Sensitive Data

- No credentials, private keys, or tokens in source.
- Avoid logging secrets or sensitive payloads.
- Limit sensitive data exposure in errors and telemetry.

### Dependency and Operational Surface

- Review new external services, packages, and privileged operations.
- Confirm destructive or high-privilege actions have explicit controls and auditability where needed.

## Output

List:

- critical or high-risk findings
- medium-risk hardening gaps
- evidence of good security controls already present

## Guardrails

- Prioritize exploitable or likely failures over generic checklist noise.
- If a risk depends on a deployment assumption, state that assumption explicitly.
