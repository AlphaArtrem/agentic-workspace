# Agentic Engineering Workspace

A reusable documentation and AI-agent workspace for engineering teams. It is designed to work across web, backend, mobile, data, infrastructure, QA, and security projects without depending on one company, stack, or cloud provider.

## What This Repository Provides

- A Hugo documentation site for engineering standards and project onboarding.
- A generic `.aw_rules/` rule system for human developers and AI coding agents.
- A generic `.aw_registry/` protocol, reference library, and skill catalog for reusable workflows.
- A generated `.agents/skills/` mirror for tools that expect a plain skill directory.
- Centralized theming tokens for docs branding.
- Validation checks that prevent company-specific references, secrets, and stale internal assumptions from entering the template.

## Repository Structure

```text
.aw_registry/        Reusable workflow protocol and agent reference material
.agents/skills/      Generated tool-friendly mirror of canonical registry skills
.aw_rules/           Project-agnostic engineering rules by domain
content/             Hugo documentation content
docs/                Operational docs and onboarding templates
repo/                Optional checkout location for target project repositories
scripts/             Validation tests and automation
static/              Static assets for the docs site
layouts/             Minimal Hugo layouts
```

## Getting Started

Install Hugo extended and Node.js, then run:

```bash
node scripts/sync-skills.mjs
hugo server -D
node --test scripts/generic-workspace.test.mjs
```

Build the static site:

```bash
hugo --quiet
```

## Skill Catalog

Canonical reusable skills live under domain subtrees inside `.aw_registry/`, including:

```text
.aw_registry/workspace/skills/
.aw_registry/platform/core/skills/
.aw_registry/platform/services/skills/
.aw_registry/platform/design/skills/
.aw_registry/platform/review/skills/
.aw_registry/platform/sdet/skills/
.aw_registry/platform/frontend/skills/
.aw_registry/platform/data/skills/common/
.aw_registry/mobile/core/core/skills/
.aw_registry/mobile/core/flutter/skills/
.aw_registry/mobile/core/quality/skills/
.aw_registry/mobile/core/product/skills/
```

Generated tool-facing mirror files live under:

```text
.agents/skills/
```

Edit the canonical skill files, then regenerate the mirror:

```bash
node scripts/sync-skills.mjs
node scripts/sync-skills.mjs --check
```

The current skill set covers:

- project onboarding
- codebase discovery
- feature and implementation planning
- debugging triage
- code, security, frontend, and performance review
- test planning
- release readiness
- documentation updates
- PR decomposition
- incident postmortems
- repository rule generation
- architecture design
- spec writing
- incremental delivery
- large PR splitting
- stacked PR planning
- incident reporting
- rule authoring
- skill authoring
- service development
- multi-tenancy
- inter-service communication
- structured logging
- rate limiting
- worker patterns
- authentication and authorization
- circuit breaker design
- API design
- design system guidance
- design review
- branding systems
- design artifact implementation
- pixel fidelity review
- architecture review
- maintainability review
- reliability review
- security review
- performance review
- merge readiness review
- security finding formatting
- test scenario design
- quality gates
- performance testing
- end-to-end testing
- SDET verification
- test management
- test data annotations
- frontend accessibility
- frontend design review
- frontend code review
- frontend core review
- frontend behavior-driven unit testing
- frontend security audit
- frontend i18n review
- common data modeling
- query hygiene
- indexing basics
- data migration planning
- data performance review
- large PR splitting for delivery workflows
- stacked PR workflow planning
- release notes
- retrospectives
- sprint planning
- meeting summaries
- Flutter state management
- Flutter model patterns
- Flutter network services
- Flutter navigation arguments
- Flutter store integration
- Flutter unit tests
- Flutter integration tests
- Flutter semantics audit
- Flutter design-system UI
- mobile quality scenarios
- mobile dummy datasets
- mobile validation checklist
- selective product PRDs
- user stories
- assumption mapping
- feature prioritization
- pre-mortems

The current `platform/data` restoration is intentionally limited to generic common patterns. Vendor-specific or product-coupled data packs were not restored in this phase.

The current `mobile/core/core` restoration is intentionally limited to reusable workflow skills rather than product strategy or tracker-specific operations.

The current `mobile/core/flutter` restoration is intentionally limited to reusable Flutter engineering patterns rather than product-specific app workflows or private package conventions.

The current `mobile/core/quality` restoration is intentionally limited to portable mobile QA guidance that complements the broader SDET layer rather than replacing it.

The current `mobile/core/product` restoration is intentionally selective and limited to engineering-adjacent planning content rather than the broader strategy library from the legacy tree.

## Customization Checklist

- Set `title`, `baseURL`, and repository links in `hugo.yaml`.
- Replace `static/images/logo.svg`.
- Adjust colors and spacing in `static/css/site.css`.
- Add local rules under `.aw_rules.local/` in consuming projects.
- Extend the relevant `.aw_registry/**/skills/` subtree with additional generic skills, then regenerate `.agents/skills/`.
- Add project-specific docs under `content/projects/` or keep this repository as a clean template.

## Fresh Repository Setup

After validating the template, initialize a new repository:

```bash
rm -rf .git
git init
git branch -M main
git add .
git commit -m "Initial generic agentic engineering workspace"
git remote add origin <new-repo-url>
git push -u origin main
```
