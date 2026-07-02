---
name: platform-frontend:shared-packages
description: Use when creating, reviewing, or consuming shared frontend packages so boundaries, versioning, and runtime-sharing behavior stay explicit.
---

# Shared Frontend Packages

## Goal

Keep shared frontend packages small, reusable, and safe to evolve instead of turning them into hidden app coupling points.

## Workflow

1. Justify the shared boundary.
   Confirm the logic, UI primitive, utility, or configuration is reused enough to merit a package instead of a local module.
2. Define package ownership and scope.
   Be explicit about what the package provides, what it depends on, and what it must not absorb from app-specific code.
3. Design the public contract first.
   Stabilize exports, peer dependencies, runtime assumptions, and configuration shape before optimizing internals.
4. Review shared-runtime behavior.
   State whether dependencies must be singleton, version-aligned, or isolated to avoid duplicate clients, state containers, or UI primitives.
5. Plan versioning and adoption.
   Decide how consumers upgrade, what counts as breaking change, and how compatibility is verified across apps.
6. Verify consumer safety.
   Test the package in at least one consumer scenario and check that build, type, and runtime expectations remain clear.

## Package Review Surface

- reason the package exists
- public exports and consumer contract
- peer and runtime dependency policy
- singleton or shared-instance requirements
- versioning and migration expectations
- verification in real consumer flows

## Output

Document:

- package purpose
- public API boundary
- dependency and sharing rules
- versioning strategy
- consumer adoption notes
- verification plan

## Guardrails

- Do not extract a package just to move code out of sight.
- A shared package should not depend on one app’s routing, state, or branding assumptions by default.
- If a runtime singleton matters, document and verify it explicitly.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).