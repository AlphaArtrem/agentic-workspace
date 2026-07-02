---
title: "Rules System"
weight: 30
draft: false
---

# Rules System

The `.aw_rules/` directory gives developers and AI agents a compact, project-agnostic standards layer.

## Loading Order

1. Read `.aw_rules/AGENTS.md`.
2. Read `.aw_rules/rule-manifest.json`.
3. Read the relevant domain file under `.aw_rules/domains/<domain>/AGENTS.md`.
4. Read detailed references only when needed.

## Domain Coverage

- Universal engineering practices
- Frontend and design systems
- Backend services and workers
- API design
- Mobile applications
- Data systems
- Infrastructure
- Security
- QA and testing

## Core Authoring Principles

The universal rules now explicitly steer agents and developers toward:

- clarity over cleverness
- single responsibility in functions, classes, and modules
- DRY extraction of repeated logic once the pattern is real

These principles are intended to shape planning and code-writing behavior first, with lightweight validation only for the presence of the guidance itself.

## Local Overrides

Consuming projects can add `.aw_rules.local/` for project-specific rules. Local rules may narrow guidance but should not weaken security, privacy, or test requirements.
