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
repo/                Optional checkout location for target project repositories
scripts/             Validation tests and automation
static/              Static assets for the docs site
layouts/             Minimal Hugo layouts
```

## Getting Started

Install Hugo extended and Node.js, then run:

```bash
node scripts/sync-skills.mjs
node --test scripts/generic-workspace.test.mjs
node scripts/validate-skill-quality.mjs
node scripts/run-skill-evals.mjs
node scripts/installability-smoke-test.mjs
hugo server -D
```

Build the static site:

```bash
hugo --quiet
```

The full local validation stack is:

```bash
node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
node scripts/validate-skill-quality.mjs
node scripts/run-skill-evals.mjs
node scripts/installability-smoke-test.mjs
node scripts/generate-coverage-matrix.mjs
node scripts/generate-fidelity-report.mjs
hugo --quiet
git diff --check
```

The pre-commit hook intentionally stays lighter and runs only the sync check plus generic workspace tests.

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

`.aw_registry/registry.json` is the source of truth for registered skills and references. Edit the canonical files referenced there, then regenerate the mirror:

```bash
node scripts/sync-skills.mjs
node scripts/sync-skills.mjs --check
```

Canonical entries stay namespaced by domain, while the generated mirror is intentionally flat for tool compatibility. Use `mirrorSlug` in `registry.json` when two canonical skills would otherwise collide in `.agents/skills/`.

Validation and reporting are also registry-driven. Local and CI runs may generate:

- `content/agent-registry/coverage-matrix.md`
- `content/agent-registry/fidelity-report.md`

These files are optional build artifacts, not committed source files.

Deterministic skill eval fixtures can be checked with:

```bash
node scripts/run-skill-evals.mjs
```

The `platform/data` catalog is intentionally limited to generic common patterns. Vendor-specific or product-coupled data packs are out of scope for this template.

The `mobile/core/core` catalog is intentionally limited to reusable workflow skills rather than product strategy or tracker-specific operations.

The `mobile/core/flutter` catalog is intentionally limited to reusable Flutter engineering patterns rather than product-specific app workflows or private package conventions.

The `mobile/core/quality` catalog is intentionally limited to portable mobile QA guidance that complements the broader SDET layer rather than replacing it.

The `mobile/core/product` catalog is intentionally selective and limited to engineering-adjacent planning content rather than broader market-strategy or business-analysis material.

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
