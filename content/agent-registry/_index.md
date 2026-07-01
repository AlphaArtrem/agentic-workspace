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
- Generated mirror: `.agents/skills/`

Edit the canonical skills, then regenerate the mirror with `node scripts/sync-skills.mjs`.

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

## Restored Core References

- Plan templates
- Task sizing
- Incident template
- Rule writing guidelines
