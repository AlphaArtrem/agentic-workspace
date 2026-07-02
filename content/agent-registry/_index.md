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

Edit the canonical skills, then regenerate the mirror with `node scripts/sync-skills.mjs`.

Canonical skill names stay namespaced by domain. The generated mirror is intentionally flat for tool compatibility, and registry entries use `mirrorSlug` when two canonical skills would otherwise map to the same mirror folder.

## Included References

- Build increments
- Debug triage
- Git save points
- Interface stability
- Performance review
- Security review
- Testing patterns

## Included Skills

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
- Performance review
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
- Mobile test scenarios
- Mobile dummy dataset
- Mobile validation checklist
- Create PRD
- User stories
- Identify assumptions
- Prioritize features
- Pre-mortem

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
