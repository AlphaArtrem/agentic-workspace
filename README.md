# Agentic Engineering Workspace

A reusable documentation and AI-agent workspace for engineering teams. It is designed to work across web, backend, mobile, data, infrastructure, QA, and security projects without depending on one company, stack, or cloud provider.

## What This Repository Provides

- A Docusaurus documentation site (`website/`) for engineering standards and project onboarding.
- A generic rule manifest (`.aw_rules/rule-manifest.json`) compiled into every generated instruction file, so agents follow the rules without loading them explicitly.
- A generic `.aw_registry/` protocol, reference library, and skill catalog for reusable workflows.
- A generated `.agents/skills/` mirror for tools that expect a plain skill directory.
- Generated cross-tool instruction files from one canonical workspace instruction source.
- Centralized theming tokens for docs branding (`website/src/css/custom.css`).
- Validation checks that prevent company-specific references, secrets, and stale internal assumptions from entering the template.

## Repository Structure

```text
.aw_registry/        Reusable workflow protocol and agent reference material
.agents/skills/      Generated tool-friendly mirror of canonical registry skills
.aw_rules/           Rule manifest compiled into the generated instruction files
.cursor/rules/       Generated Cursor rule output from the canonical instruction source
repo/                Optional checkout location for target project repositories
scripts/             Validation tests and automation
website/             Docusaurus documentation site (config, theme, static assets)
website/docs/        Documentation pages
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

- regenerate `AGENTS.md`, `CLAUDE.md`, `AGENT.md`, `.cursor/rules/agentic-workspace.mdc`, `.agents/global/`, `.agents/rules/`, `.agents/antigravity-rules/`, `.agents/agents/`, `.agents/claude-agents/`, and `.agents/codex-agents/` from the canonical instruction source
- regenerate `.agents/skills/` and `.agents/references/`
- create user-level links at `~/.agents/skills`, `~/.agents/references`, `~/.cursor/skills`, `~/.cursor/references`, `~/.copilot/copilot-instructions.md`, `~/.copilot/skills`, `~/.copilot/agents/<name>.md`, `~/.config/opencode/AGENTS.md`, `~/.config/opencode/references`, `~/.config/opencode/skills`, `~/.config/opencode/agents/<name>.md`, `~/.claude/skills`, `~/.claude/references`, `~/.codex/AGENTS.md`, `~/.claude/CLAUDE.md`, `~/.claude/rules`, `~/.claude/agents/<name>.md`, `~/.gemini/config/AGENTS.md`, `~/.gemini/config/references`, `~/.gemini/config/rules/aw-<domain>.md`, and `~/.gemini/config/agents/<name>.md`, plus register `.agents/skills` in `~/.gemini/config/skills.json`, enable VS Code `"chat.useAgentsMdFile": true` (when unset), and install user-level hooks/plugins for Claude Code, Codex, Antigravity, Cursor, Copilot (`~/.copilot/hooks/aw-hooks.json`), and OpenCode (`~/.config/opencode/plugins/aw-memory/`)
- leave links that already point into the clone unchanged, move anything else at those paths to `<path>.aw-backup-<UTC timestamp>` instead of deleting it, and keep at most the 3 newest `.aw-backup-*` backups per target path (pruning older `.aw-backup-*` copies while leaving non-`.aw-backup-` backups untouched)
- let Claude Code, Codex, Antigravity, Cursor, Copilot, and OpenCode use the same generated mirror without any extra manual setup

The uninstallers:

- remove the same user-level links and AW config entries under `~/.agents`, `~/.cursor`, `~/.copilot`, `~/.config/opencode`, `~/.claude`, `~/.codex`, `~/.gemini/config`, and VS Code user `settings.json` (`chat.useAgentsMdFile`), but only while they still point into the clone or hold AW-added values; anything else at those paths is left in place and reported
- list any retained installer backups with the command to restore each (the uninstaller never deletes backups)
- delete repo-local generated outputs: `AGENTS.md`, `CLAUDE.md`, `AGENT.md`, `.cursor/rules/agentic-workspace.mdc`, `.agents/skills/`, `.agents/references/`, `.agents/global/`, `.agents/rules/`, `.agents/antigravity-rules/`, `.agents/agents/`, `.agents/claude-agents/`, and `.agents/codex-agents/`

Generated tool-facing outputs are intentionally not committed to git. Run the installer, or run the sync scripts locally, whenever you need them in your working copy.

The full local validation stack (the same checks CI runs; see `website/docs/contributing/validation-and-ci.md`) is:

```bash
node scripts/sync-rules.mjs --check
node scripts/sync-instructions.mjs
node scripts/sync-skills.mjs
node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
node --test scripts/installer-setup.test.mjs
node --test scripts/project-memory-contract.test.mjs scripts/memory-*.test.mjs
node scripts/validate-skill-quality.mjs
node scripts/run-skill-evals.mjs
node scripts/installability-smoke-test.mjs
node scripts/generate-coverage-matrix.mjs
node scripts/generate-fidelity-report.mjs
node scripts/sync-docs.mjs
node scripts/sync-docs.mjs --check
node --test scripts/sync-docs.test.mjs
npm --prefix website ci && npm --prefix website run build
git diff --check
```

The pre-commit hook intentionally stays lighter and runs only the sync checks (including `node scripts/sync-docs.mjs --check`) plus generic workspace tests.

## Documentation

The documentation site is a Docusaurus 3 site in `website/`. Its pages are Markdown files in `website/docs/`; the skill catalog and the rules, memory CLI, and memory MCP reference pages are generated from the canonical sources by `node scripts/sync-docs.mjs` and are not committed.

Where to start reading:

- `website/docs/getting-started/`: prerequisites, install, a first session, update, and uninstall
- `website/docs/guides/`: setup for Claude Code, Codex, Antigravity, Cursor, and other agents, and customizing the template
- `website/docs/project-memory/index.md`: the project memory system, with a quickstart
- `website/docs/reference/`: engineering rules, the memory CLI and configuration, every script, and every generated output
- `website/docs/contributing/`: adding skills, references, and rules, editing instructions, validation and CI, and the docs site itself

Run it locally (Node.js 20 or newer):

```bash
npm --prefix website ci           # install the locked dependencies
npm --prefix website run start    # dev server on http://localhost:3000 (runs sync-docs first)
npm --prefix website run build    # static site in website/build/ (runs sync-docs first)
npm --prefix website run serve    # serve the build; search works only here, not under start
```

The build fails on broken links and anchors. Every page must be listed in `website/sidebars.js`; `node --test scripts/sync-docs.test.mjs` checks that.

### Publishing

`.github/workflows/deploy-docs.yml` builds the site and deploys it to GitHub Pages on every push to `main` (and on demand). It is off until you opt in, so it never fails while Pages is not set up:

1. Settings → Pages → Source: **GitHub Actions**.
2. Add the repository variable `DOCS_DEPLOY_ENABLED` = `true` (Settings → Secrets and variables → Actions → Variables, or `gh variable set DOCS_DEPLOY_ENABLED --body true`).

The workflow derives `DOCS_SITE_URL`, `DOCS_BASE_URL`, and `DOCS_REPO_URL` from the Pages settings and the repository, so nothing about the host is hardcoded. For a private repository, Pages needs a paid GitHub plan, and the published site is public on the internet unless you use GitHub Enterprise Cloud access control.

`website/build/` is a plain static site, so any other static host works too: set `DOCS_SITE_URL` (the origin), `DOCS_BASE_URL` (the path it is served under, such as `/agentic-workspace/`), and optionally `DOCS_REPO_URL` (enables "Edit this page" and repository links) when building. See `website/docs/contributing/docs-site.md` ("Deployment").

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

The docs site has a browsable version of the same catalog: one page per skill and reference, category and phase pages, and reference pages for the engineering rules, the memory CLI, and the memory MCP tools. `node scripts/sync-docs.mjs` generates them into `website/docs/catalog/` and `website/docs/reference/generated/` (gitignored); `npm --prefix website run start` and `run build` run it first, and `node scripts/sync-docs.mjs --check` reports drift.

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

- `website/docs/reference/reports/coverage-matrix.md`
- `website/docs/reference/reports/fidelity-report.md`

These files are optional build artifacts, not committed source files. The docs site builds with or without them and lists them under Reference when present.

Deterministic skill eval fixtures can be checked with:

```bash
node scripts/run-skill-evals.mjs
```

The `platform/data` catalog is intentionally limited to generic common patterns. Vendor-specific or product-coupled data packs are out of scope for this template.

The `mobile/core/flutter` catalog is intentionally limited to reusable Flutter engineering patterns rather than product-specific app workflows or private package conventions.

The `mobile/core/quality` catalog is intentionally limited to portable mobile QA guidance that complements the broader SDET layer rather than replacing it.

The `mobile/core/product` catalog is intentionally selective and limited to engineering-adjacent planning content rather than broader market-strategy or business-analysis material.

## Customization Checklist

- Set the site `title`, `tagline`, and navbar and footer text in `website/docusaurus.config.js`.
- Set `DOCS_SITE_URL`, `DOCS_BASE_URL`, and `DOCS_REPO_URL` where the docs site is built instead of hardcoding URLs.
- Replace `website/static/img/logo.svg`.
- Adjust the color tokens in `website/src/css/custom.css`.
- Add local rules under `.aw_rules.local/` in consuming projects.
- Update `.aw_registry/workspace/instructions/agent-workspace.md`, then run `node scripts/sync-instructions.mjs`.
- Re-run `bash scripts/install-aw-unix.sh` or `powershell -ExecutionPolicy Bypass -File .\scripts\install-aw-windows.ps1` after changing canonical skills if you want user-level symlinks refreshed automatically.
- Use `bash scripts/uninstall-aw-unix.sh` or `powershell -ExecutionPolicy Bypass -File .\scripts\uninstall-aw-windows.ps1` to remove the generated repo-local outputs and global links.
- Extend the relevant `.aw_registry/**/skills/` subtree with additional generic skills, then regenerate `.agents/skills/`.
- Add project-specific docs under `website/docs/` (for example `website/docs/projects/`) or keep this repository as a clean template.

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
