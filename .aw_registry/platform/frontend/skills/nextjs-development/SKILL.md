---
name: platform-frontend:nextjs-development
description: Use when building or reviewing Next.js applications so App Router boundaries, server and client responsibilities, caching, and route behavior stay explicit.
---

# Next.js Development

## Goal

Build Next.js applications with clear server/client boundaries and predictable routing, caching, and data-fetch behavior instead of treating the framework as one undifferentiated rendering surface.

## Workflow

1. Start from the route boundary.
   Identify whether the change belongs in App Router pages, layouts, route handlers, middleware, server actions, or shared UI before coding.
2. Separate server and client responsibilities.
   Be explicit about what runs on the server, what requires client interactivity, and where the boundary between them should live.
3. Design data-fetch and cache behavior intentionally.
   Decide whether data is static, dynamic, revalidated, user-scoped, or mutation-triggered rather than relying on framework defaults by accident.
4. Keep mutations and side effects explicit.
   Server actions, route handlers, and client-triggered mutations should each have a clear contract, failure path, and auth boundary.
5. Review environment and deployment assumptions.
   Distinguish build-time config, server-only secrets, edge/runtime constraints, and browser-visible values carefully.
6. Verify runtime behavior across boundaries.
   Test route rendering, loading states, navigation, cache invalidation, and auth/session behavior at the layer where each concern actually lives.

## Next.js Review Surface

- route and layout boundaries
- server vs client component placement
- data-fetch and cache policy
- server actions and route handlers
- auth/session and environment handling
- rendering, navigation, and invalidation verification

## Output

Produce:

- route and boundary map
- rendering and data-flow choices
- cache and mutation notes
- auth and environment constraints
- verification plan

## Guardrails

- Do not push interactivity into client components by default when a server boundary would be simpler.
- Framework caching behavior should be chosen, not discovered accidentally after a bug.
- If a value must remain server-only, the boundary should make that obvious.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).