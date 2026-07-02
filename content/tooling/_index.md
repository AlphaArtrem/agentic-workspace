---
title: "Tooling Integration"
weight: 50
draft: false
---

# Tooling Integration

This workspace keeps reusable skill content in one canonical location and exposes a generated mirror for tools that expect a plain skill directory.

## Skill Paths

| Path | Purpose |
| --- | --- |
| `.aw_registry/workspace/skills/` | Canonical workspace skill source |
| `.aw_registry/platform/core/skills/` | Canonical shared core skill source |
| `.aw_registry/platform/services/skills/` | Canonical backend and service skill source |
| `.aw_registry/platform/design/skills/` | Canonical design-system and design-review skill source |
| `.aw_registry/platform/review/skills/` | Canonical findings-oriented review skill source |
| `.aw_registry/platform/sdet/skills/` | Canonical testing and verification skill source |
| `.aw_registry/platform/frontend/skills/` | Canonical frontend engineering skill source |
| `.aw_registry/platform/data/skills/common/` | Canonical common data-pattern skill source |
| `.aw_registry/mobile/core/core/skills/` | Canonical reusable mobile workflow skill source |
| `.aw_registry/mobile/core/flutter/skills/` | Canonical Flutter and mobile-app engineering skill source |
| `.aw_registry/mobile/core/quality/skills/` | Canonical mobile QA and validation skill source |
| `.aw_registry/mobile/core/product/skills/` | Canonical selective mobile product-planning skill source |
| `.agents/skills/` | Generated mirror for tool-native discovery |

Regenerate the mirror after editing canonical skills:

```bash
node scripts/sync-skills.mjs
node scripts/sync-skills.mjs --check
```

The canonical registry keeps skill names namespaced by domain. The generated mirror is a flat directory, so registry entries may define `mirrorSlug` when two canonical skills would otherwise produce the same mirror folder name.

## Codex

- Keep reusable skills in the appropriate `.aw_registry/**/skills/` subtree.
- Use `.agents/skills/` as the tool-facing mirror.
- Regenerate the mirror after any canonical skill change.

## Claude Code

- Keep `CLAUDE.md` as the high-level session contract.
- Point Claude-friendly workflows at `.agents/skills/` when a plain skill directory is needed.
- Treat registered `.aw_registry/**/skills/` files as the editable source.

## Cursor

- Use this repository as a documentation and standards workspace, or copy selected skills into project-local conventions.
- Prefer canonical edits in `.aw_registry/**/skills/` and keep `.agents/skills/` generated.
- Load `.aw_rules/` for compact repo rules and use the skill catalog for reusable workflows.

## Skill Catalog

- Project onboarding
- Codebase discovery
- Feature planning
- Implementation planning
- Debugging triage
- Test planning
- Code review
- Security review
- Frontend review
- Performance review
- Release readiness
- Documentation update
- PR decomposition
- Incident postmortem
- Repository rule generation
- Architecture design
- Spec writing
- Incremental delivery
- Large PR splitter
- Stacked PR
- Incident report
- AW rules
- Skills developer
- Service development
- Multi-tenancy
- Inter-service communication
- Structured logging
- Rate limiting
- Worker patterns
- Authentication and authorization
- Circuit breaker
- API design
- Design system
- Design review
- Branding
- Design artifact implementation
- Pixel fidelity review
- Architecture review
- Maintainability review
- Reliability review
- Security review
- PR merge readiness
- Security finding format
- Test scenarios
- Quality gates
- Performance testing
- End-to-end testing
- SDET verification
- Test management
- Test data annotations
- Frontend accessibility
- Frontend design review
- Frontend code reviewer
- Frontend core review
- Frontend BDD unit testing
- Frontend security audit
- Frontend i18n review
- Flutter state management
- Flutter model pattern
- Flutter network service pattern
- Flutter navigation args pattern
- Flutter store integration
- Flutter MobX patterns
- Flutter unit tests
- Flutter integration tests
- Flutter semantics audit
- Flutter design-system UI
- Common data modeling
- Query hygiene
- Indexing basics
- Data migration planning
- Data performance review
- Mobile large PR splitter
- Mobile stacked PR workflow
- Release notes
- Retro
- Sprint plan
- Summarize meeting
- Mobile test scenarios
- Mobile dummy dataset
- Mobile validation checklist
- Create PRD
- User stories
- Identify assumptions
- Prioritize features
- Pre-mortem
