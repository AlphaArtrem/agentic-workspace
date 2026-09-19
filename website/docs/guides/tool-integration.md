---
title: "Tooling Integration"
sidebar_position: 50
---

# Tooling Integration

This workspace keeps reusable skill and instruction content in canonical locations and exposes generated tool-facing outputs for the agents that need them.

## Installer Scripts

After cloning this repository, run the platform installer once so generated skills are refreshed and user-level links are created automatically.

macOS and Linux:

```bash
bash scripts/install-aw-unix.sh
```

Windows PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-aw-windows.ps1
```

To remove the generated repo-local outputs and the user-level links:

macOS and Linux:

```bash
bash scripts/uninstall-aw-unix.sh
```

Windows PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\uninstall-aw-windows.ps1
```

These installers regenerate `.agents/skills/`, `.agents/references/`, `AGENTS.md`, `CLAUDE.md`, `AGENT.md`, and `.cursor/rules/agentic-workspace.mdc`, then replace the user-level symlinks at `~/.agents/skills`, `~/.agents/references`, `~/.cursor/skills`, `~/.cursor/references`, `~/.claude/skills`, `~/.claude/references`, `~/.codex/AGENTS.md`, and `~/.claude/CLAUDE.md`.

The uninstallers remove those same user-level links and delete the generated repo-local outputs in the cloned workspace.

These generated outputs are intentionally not committed to git.

## Instruction Paths

| Path | Purpose |
| --- | --- |
| `.aw_registry/workspace/instructions/agent-workspace.md` | Canonical shared instruction source |
| `AGENTS.md` | Generated Codex-friendly repo instruction file |
| `CLAUDE.md` | Generated Claude-friendly repo instruction file |
| `AGENT.md` | Generated compatibility instruction file for environments that still look for `AGENT.md` |
| `.cursor/rules/agentic-workspace.mdc` | Generated Cursor project rule |

Regenerate instruction outputs after editing the canonical instruction source:

```bash
node scripts/sync-instructions.mjs
```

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
| `.aw_registry/mobile/core/flutter/skills/` | Canonical Flutter and mobile-app engineering skill source |
| `.aw_registry/mobile/core/quality/skills/` | Canonical mobile QA and validation skill source |
| `.aw_registry/mobile/core/product/skills/` | Canonical selective mobile product-planning skill source |
| `.agents/skills/` | Generated mirror for tool-native discovery |

Regenerate the mirror after editing canonical skills:

```bash
node scripts/sync-skills.mjs
node scripts/sync-skills.mjs --check
```

Canonical skill names stay namespaced by domain. The generated mirror is flat, and every folder in it is named `aw-<category>-<slug>` so one prefix selects the whole workspace in a tool's skill picker and a category prefix narrows it to one area. Categories are derived from the entry's `domain`; `mirrorSlug` overrides only the segment after the category prefix, which is how stuttering names are shortened and same-domain collisions are broken. `.agents/skills/README.md` is a generated catalog of every skill, grouped by category and by task phase.

## Project Memory

Project memory tooling (`scripts/aw-memory.mjs` CLI and `scripts/aw-memory-mcp.mjs` MCP server) gives a consuming project a local, cited, reviewable memory under `.aw/memory/`. The design and phase status live in [project-memory-system-plan](../project-memory/design/project-memory-system-plan.md). Optional MCP registration for Claude Code, Codex, and Cursor, the pre-action guard, and the automatic hooks (`aw-memory hooks install|status`, installed by `aw-memory scaffold` by default) that inject boot context, guard tool calls, and capture session candidates are described in [project-memory-mcp](../project-memory/project-memory-mcp.md). The installers print the server path but do not register it. Existing docs-scaffold projects can adopt memory in stages; see [Adopting Project Memory](../project-memory/project-memory-adoption.md). The health report, the `maintain` command with a sample schedule, compaction, and export/import between projects are covered in [project-memory-maintenance](../project-memory/project-memory-maintenance.md). Opt-in team sharing (a reviewed shared store, federated search, and registry drafts) is described in the `workspace:project-memory-sharing` reference and Phase 10 of the plan.

### Scaffolding Project Memory

The `workspace:project-memory-scaffold` skill (mirror `aw-workspace-project-memory-scaffold`) adds memory to a repository in one pass through `aw-memory scaffold`. The command is CLI-only; the MCP server does not expose it, because it writes files across the project.

| Skill step | Command |
| --- | --- |
| Inspect and plan | `aw-memory scaffold adopt-existing --dry-run` (or `create-new`); prints the inventory and file plan, writes nothing |
| Initialize memory and policy | `aw-memory scaffold <mode> [--guard-mode warn-only\|block-capable] [--human-only "<pattern>"]...`; runs `init` and writes `policy.yaml` only when it is missing |
| Import existing facts | `--import docs,scripts,git` or `--import none`; imports land in the review queue as candidates |
| Record open setup choices | automatic; unanswered choices become candidate `open_question` records tagged `scaffold` |
| Generate projections | automatic; later `aw-memory project docs` |
| Wire the agent protocol | `create-new` creates missing `AGENTS.md` and `CLAUDE.md`; otherwise `.aw/memory/proposals/agent-instructions.patch.md` |
| Install hooks | automatic; `--hooks claude,git` by default (`codex` and `pre-commit` opt-in, `none` to skip); later `aw-memory hooks install\|uninstall\|status` |
| Validate | `aw-memory validate`, `aw-memory project docs --check`, `aw-memory boot --task "<task>"`, `aw-memory guard --cmd "<command>"`, `aw-memory docs drift` |

The command never overwrites an existing file other than projections, except that it merges its own hook entries into `.claude/settings.json` (keeping user hooks) and chains an existing git hook; it accepts nothing and can be re-run safely. The instruction text, the files each mode writes, and the setup checklist are in the `workspace:project-memory-scaffold-template` reference.

## Codex

- Keep reusable skills in the appropriate `.aw_registry/**/skills/` subtree.
- Keep reusable shared instructions in `.aw_registry/workspace/instructions/agent-workspace.md`.
- Use `.agents/skills/` as the tool-facing mirror.
- Use generated `AGENTS.md` as the repo instruction surface.
- Regenerate the mirror after any canonical skill change.

## Claude Code

- Keep the canonical instruction source in `.aw_registry/workspace/instructions/agent-workspace.md`.
- Use generated `CLAUDE.md` as the high-level session contract.
- Point Claude-friendly workflows at `.agents/skills/` when a plain skill directory is needed.
- Treat registered `.aw_registry/**/skills/` files as the editable skill source.

## Cursor

- Use this repository as a documentation and standards workspace, or copy selected skills into project-local conventions.
- Prefer canonical edits in `.aw_registry/**/skills/` and keep `.agents/skills/` generated.
- Load generated `.cursor/rules/agentic-workspace.mdc` (which already includes the compiled engineering rules) and use the skill catalog for reusable workflows.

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
- Project memory boot
- Project memory capture
- Project memory maintenance
- Project memory scaffold
