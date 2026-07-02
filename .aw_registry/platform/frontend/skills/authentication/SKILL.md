---
name: platform-frontend:authentication
description: Use when building or reviewing frontend login, session, token, refresh, logout, or route-protection flows so trust boundaries and session behavior stay explicit.
---

# Frontend Authentication

## Goal

Keep frontend authentication flows understandable, user-safe, and aligned with server-side trust boundaries instead of scattering token and session handling across the UI.

## Workflow

1. Define the trust boundary.
   Separate what the browser may store or present from what only the server may verify or enforce.
2. Map the session lifecycle.
   Cover login, bootstrap, refresh, expiry, logout, and cross-tab behavior before focusing on component details.
3. Check storage choices deliberately.
   Be explicit about whether state lives in cookies, memory, local storage, session storage, or a shared client, and why.
4. Protect navigation and boot flows.
   Route guards, bootstrap checks, and redirect behavior should fail safely when auth state is missing or stale.
5. Review refresh and retry behavior.
   Token renewal and retry loops need limits, failure paths, and user-visible fallback behavior.
6. Verify logout and invalidation.
   Logout should clear client-visible state, stop privileged requests, and avoid leaving stale authenticated surfaces behind.

## Session Design Checklist

- trusted auth state source is named
- client storage avoids unnecessary credential exposure
- refresh logic has retry and loop protection
- route protection distinguishes unauthenticated from unauthorized
- cross-tab or multi-window logout behavior is defined
- error and expiry flows are visible to users and testable

## Output

Document:

- trust boundary
- session lifecycle
- storage and refresh strategy
- route-protection rules
- logout and invalidation behavior
- verification scenarios

## Guardrails

- Do not treat the browser as the authority for identity or authorization.
- Avoid spreading auth logic across unrelated components when a shared boundary would make it explicit.
- If credentials or tokens are stored client-side, the reason and risk tradeoff should be clear.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).