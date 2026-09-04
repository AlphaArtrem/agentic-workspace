# Agentic Engineering Workspace

A reusable documentation and AI-agent workspace for engineering teams. It is designed to work across web, backend, mobile, data, infrastructure, QA, and security projects without depending on one company, stack, or cloud provider.

## What This Repository Provides

- A Hugo documentation site for engineering standards and project onboarding.
- A generic rule manifest (`.aw_rules/rule-manifest.json`) compiled into every generated instruction file, so agents follow the rules without loading them explicitly.
- A generic `.aw_registry/` protocol, reference library, and skill catalog for reusable workflows.
- A generated `.agents/skills/` mirror for tools that expect a plain skill directory.
- Generated cross-tool instruction files from one canonical workspace instruction source.
- Centralized theming tokens for docs branding.
- Validation checks that prevent company-specific references, secrets, and stale internal assumptions from entering the template.

## Repository Structure

```text
.aw_registry/        Reusable workflow protocol and agent reference material
.agents/skills/      Generated tool-friendly mirror of canonical registry skills
.aw_rules/           Rule manifest compiled into the generated instruction files
.cursor/rules/       Generated Cursor rule output from the canonical instruction source
content/             Hugo documentation content
repo/                Optional checkout location for target project repositories
scripts/             Validation tests and automation
static/              Static assets for the docs site
layouts/             Minimal Hugo layouts
```

## Getting Started

Install Node.js and run the platform installer from the cloned repository root:

macOS and Linux:

```bash
bash scripts/install-aw-unix.sh
```

Windows PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-aw-windows.ps1
```

To remove the generated repo-local outputs and the user-level links later:

macOS and Linux:

```bash
bash scripts/uninstall-aw-unix.sh
```

Windows PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\uninstall-aw-windows.ps1
```

The installers:

- regenerate `AGENTS.md`, `CLAUDE.md`, `AGENT.md`, and `.cursor/rules/agentic-workspace.mdc` from the canonical instruction source
- regenerate `.agents/skills/` and `.agents/references/`
- replace user-level links at `~/.agents/skills`, `~/.agents/references`, `~/.cursor/skills`, `~/.cursor/references`, `~/.claude/skills`, `~/.claude/references`, `~/.codex/AGENTS.md`, and `~/.claude/CLAUDE.md`
- let Claude use the same generated mirror without any extra manual setup

The uninstallers:

- remove the same user-level links under `~/.agents`, `~/.cursor`, `~/.claude`, and `~/.codex`
- delete repo-local generated outputs: `AGENTS.md`, `CLAUDE.md`, `AGENT.md`, `.cursor/rules/agentic-workspace.mdc`, `.agents/skills/`, and `.agents/references/`

Generated tool-facing outputs are intentionally not committed to git. Run the installer, or run the sync scripts locally, whenever you need them in your working copy.

After installer setup, install Hugo extended if you want to run the docs site locally, then use:

```bash
node scripts/sync-instructions.mjs
node scripts/sync-skills.mjs
node --test scripts/generic-workspace.test.mjs
node --test scripts/installer-setup.test.mjs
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
node scripts/sync-instructions.mjs
node scripts/sync-skills.mjs
node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
node --test scripts/installer-setup.test.mjs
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

Canonical skill names stay namespaced by domain. The generated mirror is flat, and every folder in it is named `aw-<category>-<slug>` so one prefix selects the whole workspace in a tool's skill picker and a category prefix narrows it to one area. Categories are derived from the entry's `domain`; `mirrorSlug` overrides only the segment after the category prefix, which is how stuttering names are shortened and same-domain collisions are broken. `.agents/skills/README.md` is a generated catalog of every skill, grouped by category and by task phase.

Canonical cross-tool instructions live under:

```text
.aw_registry/workspace/instructions/agent-workspace.md
```

Tool-facing instruction outputs are generated with:

```bash
node scripts/sync-instructions.mjs
```

That script refreshes:

- `AGENTS.md`
- `CLAUDE.md`
- `AGENT.md`
- `.cursor/rules/agentic-workspace.mdc`

These generated instruction files are not committed.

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
- Update `.aw_registry/workspace/instructions/agent-workspace.md`, then run `node scripts/sync-instructions.mjs`.
- Re-run `bash scripts/install-aw-unix.sh` or `powershell -ExecutionPolicy Bypass -File .\scripts\install-aw-windows.ps1` after changing canonical skills if you want user-level symlinks refreshed automatically.
- Use `bash scripts/uninstall-aw-unix.sh` or `powershell -ExecutionPolicy Bypass -File .\scripts\uninstall-aw-windows.ps1` to remove the generated repo-local outputs and global links.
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
