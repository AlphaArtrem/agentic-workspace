# Agentic Engineering Workspace

A reusable documentation and AI-agent workspace for engineering teams. It is designed to work across web, backend, mobile, data, infrastructure, QA, and security projects without depending on one company, stack, or cloud provider.

## What This Repository Provides

- A Hugo documentation site for engineering standards and project onboarding.
- A generic `.aw_rules/` rule system for human developers and AI coding agents.
- A generic `.aw_registry/` protocol and reference library for reusable workflows.
- Centralized theming tokens for docs branding.
- Validation checks that prevent company-specific references, secrets, and stale internal assumptions from entering the template.

## Repository Structure

```text
.aw_registry/        Reusable workflow protocol and agent reference material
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
hugo server -D
node --test scripts/generic-workspace.test.mjs
```

Build the static site:

```bash
hugo --quiet
```

## Customization Checklist

- Set `title`, `baseURL`, and repository links in `hugo.yaml`.
- Replace `static/images/logo.svg`.
- Adjust colors and spacing in `static/css/site.css`.
- Add local rules under `.aw_rules.local/` in consuming projects.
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
