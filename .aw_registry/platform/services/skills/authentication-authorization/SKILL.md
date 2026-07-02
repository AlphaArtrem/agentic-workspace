---
name: platform-services:authentication-authorization
description: Use when implementing identity, permission checks, service auth, or secret-handling flows in backend services.
---

# Authentication And Authorization

## Goal

Separate identity verification, permission checks, and secret handling into explicit, auditable service behavior.

## Workflow

1. Authenticate first.
   Verify the caller identity using trusted tokens, signed service credentials, or validated internal auth context.
2. Authorize per action.
   Map each operation to explicit permissions, roles, or policy checks instead of broad "authenticated means allowed" logic.
3. Derive security context centrally.
   Normalize user, tenant, and service identity into one trusted request or job context.
4. Protect secrets and keys.
   Store credentials in secret managers or environment-backed providers, not in code or user-controlled storage.
5. Treat internal calls as first-class auth paths.
   Service-to-service requests still need identity, scope, and auditability.
6. Test denial paths.
   Add proof for missing permission, wrong tenant, stale token, and internal misuse scenarios.

## Output

Define:

- authentication mechanism
- authorization boundary
- trusted identity fields
- secret storage approach
- denial and audit expectations

## Guardrails

- Never trust client-provided identity fields when trusted auth already carries them.
- Avoid permission checks hidden deep in repositories or helper utilities.
- Internal traffic is not automatically trusted traffic.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [tenant-context](../../references/tenant-context.md)
- [internal-client-pattern](../../references/internal-client-pattern.md)
