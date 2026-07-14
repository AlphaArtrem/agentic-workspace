---
title: "Portable Restoration Backlog"
weight: 45
draft: false
---

# Portable Restoration Backlog

This backlog tracks skills that existed in the backup workspace but were either removed during genericization or not yet rewritten into portable form.

## Evidence Summary

- Current generic registry:
  - `platform-frontend`: 7 skills
  - `platform-services`: 9 skills
  - `platform-review`: 7 skills
  - `platform-design`: 5 skills
- Backup registry:
  - `platform/frontend`: 33 skills
  - `platform/services`: 17 skills
  - `platform/review`: 39 skills
  - `platform/design`: 8 skills

The gap is not only in count. The original non-mobile skills were also much longer and more operationally specific, so the generic workspace is still under-restored outside the mobile domains.

## Classification

### Already restored generically

- `platform-frontend:accessibility`
- `platform-design:review` (absorbed `platform-frontend:design-review`)
- `platform-review:multi-reviewer-code-review` (absorbed `platform-frontend:code-reviewer`)
- `platform-services:api-design`
- `platform-services:multi-tenancy`
- `platform-review:security-review`

### Clearly private or product-coupled

- private monorepo scaffolding skills
- design-system-specific layout and copy governance skills
- private CLI adoption and bootstrap skills
- `iam-v2-rbac-audit`
- screenshot-driven local environment setup skills tied to private product layouts

These should not be copied into the generic workspace without a substantial redesign.

### Missing but likely portable

- frontend: `build-tooling`, `vitest-setup`
- services: `async-pubsub-interceptor`
- design: `design-typography`
- review: selected customer-impact or runtime-evidence workflows after private taxonomy and org-specific tooling are removed
- design-system implementation: component implementation, layout-spacing guidance, and semantic implementation patterns
- framework specialization: explicit FastAPI, Next.js, and React component guidance

## First-Wave Restores

These are the highest-value candidates because they cover common engineering work that is currently underrepresented in the generic workspace:

| Priority | Skill | Why it matters | Rewrite risk |
| --- | --- | --- | --- |
| 1 | `platform-frontend:authentication` | Frontend auth/session flows are common across SPAs and are currently missing from the generic set. | Medium |
| 2 | `platform-services:events-architecture` | Event-driven backend design is broadly reusable and complements workers, rate limiting, and inter-service communication. | Medium |
| 3 | `platform-services:tenant-isolation-audit` | The current workspace has design guidance for multi-tenancy but no focused audit workflow for tenant-boundary review. | Low |

## Next Candidates

After the framework-support wave, the next likely restores are:

1. review workflows for customer-impact or runtime-evidence gathering
2. backend or frontend testing-depth restores beyond runner setup
3. additional design-system implementation guidance where the backup contains portable signal

## Second-Wave Restores

These are now restored as portable rewrites:

| Skill | Generic purpose |
| --- | --- |
| `platform-frontend:shared-packages` | shared package boundaries, versioning, runtime-sharing, and consumer safety |
| `platform-frontend:vue-development` | Vue 3 component/composable/store/service boundaries and state placement |
| `platform-services:async-endpoint-worker-pattern` | long-running request handoff, status model, retries, callbacks, and operator visibility |

## Third-Wave Restores

These are now restored as portable rewrites:

| Skill | Generic purpose |
| --- | --- |
| `platform-frontend:vitest-setup` | test environment, setup-file boundaries, shared helpers, and mocking discipline |
| `platform-design:design-typography` | typography hierarchy, readability, tokens, and implementation review |
| `platform-frontend:build-tooling` | build pipeline boundaries, environment handling, output policy, and verification |

## Fourth-Wave Restores

These are now restored as portable rewrites:

| Skill | Generic purpose |
| --- | --- |
| `platform-review:pr-diff-intake` | intake of PR metadata, changed files, diff shape, and evidence gaps |
| `platform-review:pr-scope-analysis` | changed-surface classification, boundary analysis, likely consumers, and unknowns |
| `platform-review:multi-reviewer-code-review` | coordinated multi-lens review synthesis into one decision-ready output |

## Fifth-Wave Restores

These are now restored as portable rewrites:

| Skill | Generic purpose |
| --- | --- |
| `platform-design:component-implementation-patterns` | component API, state, composition, and ownership guidance |
| `platform-design:layout-spacing-guidance` | layout structure, spacing rhythm, density, and implementation consistency |
| `platform-frontend:accessibility-semantic-implementation` | semantic structure, labels, focus, and dynamic accessibility behavior in implementation |

## Framework Support Wave

These are now restored as explicit framework-layer skills on top of the generic frontend and backend guidance:

| Skill | Generic purpose |
| --- | --- |
| `platform-services:fastapi-development` | FastAPI router, dependency, model, async, and testing guidance |
| `platform-frontend:nextjs-development` | Next.js App Router, server/client boundaries, caching, and route behavior |
| `platform-frontend:react-component-patterns` | React state ownership, effects, composition, accessibility, and contract-focused testing |

## Acceptance Criteria For Restoration

A backup-derived skill should only be restored when it:

- is portable across companies and products
- avoids private package names, tokens, and infrastructure assumptions
- uses the canonical skill structure required by the quality rubric
- references only portable docs and references
- adds meaningful capability instead of duplicating an existing generic skill

## Notes

- Restoration should favor rewrite over literal restoration. The backup often contains valuable patterns mixed with product-specific naming, packages, and operational details.
- The goal is not to match the original skill count. The goal is to recover the portable capability surface.
