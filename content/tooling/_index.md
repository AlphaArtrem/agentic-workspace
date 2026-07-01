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
| `.aw_registry/mobile/core/flutter/skills/` | Canonical Flutter and mobile-app engineering skill source |
| `.agents/skills/` | Generated mirror for tool-native discovery |

Regenerate the mirror after editing canonical skills:

```bash
node scripts/sync-skills.mjs
node scripts/sync-skills.mjs --check
```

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

## First-Pass Skill Catalog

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
- Flutter state management
- Flutter model pattern
- Flutter network service pattern
- Flutter navigation args pattern
- Flutter store integration
- Flutter unit tests
- Flutter integration tests
- Flutter semantics audit
- Flutter design-system UI
