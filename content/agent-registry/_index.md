---
title: "Agent Registry"
weight: 40
draft: false
---

# Agent Registry

The `.aw_registry/` directory captures reusable workflow protocol, references, and canonical skills for AI-assisted engineering.

It is intentionally generic. Project-specific agents, commands, and skills should live in the consuming repository or in a private extension package.

## Canonical vs Generated

- Canonical skills: `.aw_registry/workspace/skills/`
- Core shared platform skills: `.aw_registry/platform/core/skills/`
- Service platform skills: `.aw_registry/platform/services/skills/`
- Design platform skills: `.aw_registry/platform/design/skills/`
- Review platform skills: `.aw_registry/platform/review/skills/`
- SDET platform skills: `.aw_registry/platform/sdet/skills/`
- Frontend platform skills: `.aw_registry/platform/frontend/skills/`
- Common data platform skills: `.aw_registry/platform/data/skills/common/`
- Mobile core workflow skills: `.aw_registry/mobile/core/core/skills/`
- Mobile Flutter skills: `.aw_registry/mobile/core/flutter/skills/`
- Mobile quality skills: `.aw_registry/mobile/core/quality/skills/`
- Mobile product-selective skills: `.aw_registry/mobile/core/product/skills/`
- Generated mirror: `.agents/skills/`

`.aw_registry/registry.json` is the source of truth for registered skills and references. Edit the canonical files referenced there, then regenerate the mirror with `node scripts/sync-skills.mjs`.

Canonical skill names stay namespaced by domain. The generated mirror is intentionally flat for tool compatibility, and registry entries use `mirrorSlug` when two canonical skills would otherwise map to the same mirror folder.

## Registry Contract

- `registry.json` is the source of truth for the catalog.
- `registry.schema.json` defines the required entry shape and optional lifecycle metadata.
- Every registered path must resolve to a canonical file under `.aw_registry/`.
- Generated mirror folders are derived from registry entries, using `mirrorSlug` when a flat mirror name would otherwise collide.
- Validation scripts should compute expectations from the registry rather than maintaining a second hand-written catalog snapshot.

## Lifecycle Metadata

- `status` communicates whether an entry is `stable`, `experimental`, or `deprecated`.
- `domain` records the namespace family used for coverage and reporting.
- `reviewedAt` records the last registry review date for the entry.
- Deprecated entries must declare a `replacement` that resolves to another registered entry.

## Generated Reports

- `content/agent-registry/coverage-matrix.md`
- `content/agent-registry/fidelity-report.md`

These files are generated during validation or CI runs when requested. They are optional artifacts, excluded from git, and Hugo must still build successfully when they are absent.

## Restoration Backlog

Portable restoration candidates from the local backup are tracked in [portable-restoration-backlog](portable-restoration-backlog.md). The goal is to recover reusable capability, not to reproduce every private or product-coupled original skill.

## Core References

- Plan templates
- Task sizing
- Incident template
- Rule writing guidelines

## Service References

- Service module structure
- Tenant context
- Internal client pattern
- Logging and observability
- Reliability basics

## Design References

- Design tokens
- Component inventory
- Accessibility baseline
- Responsive patterns
- Design review rubric

## Review References

- Findings severity
- Review evidence
- Reliability checklist
- Merge readiness checklist

## SDET References

- Test scenario template
- Quality gate baseline
- E2E scope
- Test data guidelines

## Frontend References

- Accessibility checklist
- I18n baseline
- Frontend review checklist
- Testing hooks

## Data References

- Modeling checklist
- Query review checklist
- Migration safety
- Data performance baseline

## Data Scope Note

The `platform/data` catalog includes generic and portable data guidance. Vendor-managed or datastore-specific packs remain out of scope here.

## Mobile Core Scope Note

The `mobile/core/core` catalog includes reusable delivery and collaboration skills. Tracker-bound or product-specific mobile operations remain out of scope here.

## Mobile Flutter References

- State management basics
- Model serialization basics
- Network client pattern
- Mobile design system
- Mobile testing baseline

## Mobile Flutter Scope Note

The `mobile/core/flutter` catalog includes reusable Flutter engineering patterns. Product-specific app workflows and private package conventions remain out of scope here.

## Mobile Quality References

- Mobile test scenario template
- Test data guidelines
- Mobile quality checklist

## Mobile Quality Scope Note

The `mobile/core/quality` catalog includes portable mobile QA guidance. It complements the broader SDET layer rather than replacing it.

## Mobile Product References

- PRD template
- User story template
- Assumption mapping
- Pre-mortem template

## Mobile Product Scope Note

The `mobile/core/product` catalog includes engineering-adjacent planning content. Broader market-strategy and business-analysis material remains intentionally excluded.
