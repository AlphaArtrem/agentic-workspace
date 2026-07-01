# Backup Registry Inventory

**Source inspected:** local backup workspace registry under the user downloads area

## High-Level Counts

- Total `SKILL.md` files discovered: `596`
- Top-level group counts:
  - `aw`: `31`
  - `crm`: `11`
  - `leadgen`: `75`
  - `mobile`: `101`
  - `platform`: `204`
  - `revex`: `174`

## Reusable in a Generic Workspace

These areas contained source material worth genericizing:

- generic discovery and investigation workflows
- planning and implementation decomposition
- debugging discipline
- code review and readiness review checklists
- security and performance review prompts
- documentation and rules-generation guidance
- incident and postmortem structure

Representative sources:

- `aw/skills/aw-investigate`
- `aw/skills/aw-debug`
- `aw/skills/aw-plan`
- `aw/skills/aw-review`
- `platform/core/skills/spec-writing`
- `platform/core/skills/incremental-delivery`
- `platform/core/skills/large-pr-splitter`
- `platform/core/skills/incident-report`
- `platform/core/skills/aw-rules`
- `platform/review/skills/code-review-pr`
- `platform/review/skills/security-review`
- `platform/review/skills/performance-review`
- `platform/infra/skills/production-readiness`
- `platform/frontend/skills/design-review`
- `revex/memberships/design/skills/ui-polish-critic`

## Reusable Only as Inspiration

These areas had useful ideas but were too coupled to old operating models to port directly:

- skills that assumed private subagent fleets, run artifacts, or HTML companion publishing
- review orchestration tied to internal commands or reviewer namespaces
- frontend and design workflows tied to proprietary component systems
- repo management tied to private organizations or repository names

## Excluded as Company- or Product-Specific

These areas were intentionally excluded from the generic workspace:

- `crm/`
- `leadgen/`
- `mobile/`
- `revex/`
- product- or membership-specific platform domains
- deployment and publishing flows tied to private infrastructure
- vendor-managed data and infra skills that were not broadly reusable
- any content with company names, internal URLs, or private product assumptions

## Resulting First-Pass Port

The generic workspace ports a compact subset as rewritten skills under:

```text
.aw_registry/workspace/skills/
```

with a generated tool-facing mirror under:

```text
.agents/skills/
```

The first pass favors practical coding workflows over breadth:

- onboarding and discovery
- planning and PR decomposition
- debugging and test planning
- code, security, frontend, and performance review
- release readiness
- documentation updates
- incident postmortems
- repository rule generation
