# Generic Skill Restoration Design

**Date:** 2026-07-02

## Goal

Restore practical agentic-coding value to this generic workspace by reintroducing a small, reusable set of skills derived from the backup registry without carrying forward company-specific names, private URLs, internal product assumptions, or vendor-specific workflows.

## Non-Goals

- Recreating the full legacy `.aw_registry`
- Porting product-, org-, or infrastructure-specific skills
- Preserving old command namespaces or private run-management conventions
- Shipping large skill dumps instead of a focused, high-value starter set

## Source Strategy

The backup registry is source material, not importable content. Ported skills must be rewritten into generic language, reduced to the smallest reusable operating guidance, and stripped of:

- company or product names
- private repository or organization assumptions
- internal URLs or proprietary tool contracts
- cloud or design-system vendor lock-in unless framed as optional examples

## Canonical Structure

Canonical skill source lives under:

```text
.aw_registry/workspace/skills/<skill-slug>/SKILL.md
```

Codex-friendly mirror files are generated under:

```text
.agents/skills/<skill-slug>/SKILL.md
```

The canonical registry remains the source of truth. The `.agents/skills` tree is generated so the workspace stays portable and easy to consume in tools that expect a skill directory.

## First-Pass Skill Taxonomy

### Discovery

- `project-onboarding`
- `codebase-discovery`

### Planning

- `feature-planning`
- `implementation-planning`
- `pr-decomposition`
- `repo-rule-generation`

### Execution Support

- `debugging-triage`
- `test-planning`
- `docs-update`

### Review

- `code-review`
- `security-review`
- `frontend-review`
- `performance-review`
- `release-readiness`

### Operations

- `incident-postmortem`

## Backup Material Classification

### Port Now

- Generic investigation, planning, review, and decomposition patterns
- Generic security, performance, and maintainability checklists
- Generic release-readiness and incident-documentation structure
- Rule-generation and rule-auditing concepts

### Use as Inspiration Only

- Tool-native but overbuilt workflow graphs
- Review orchestration that assumes private agents or run artifacts
- Design-review material that assumes a proprietary component system
- Test workflows coupled to private browser or QA stacks

### Exclude

- Product or org namespaces
- Private repo-management workflows
- Deployment, publishing, or incident-reporting flows tied to private infrastructure
- CRM, leadgen, mobile, memberships, revex, or other company-specific domain packs
- Vendor-managed data and infra skills that are not generic engineering guidance

## Skill Writing Principles

- Keep each skill concise and practical.
- Prefer checklists, routing guidance, and output expectations over verbose theory.
- Use project-neutral examples and naming.
- Avoid requiring unavailable agents, private tools, or background services.
- Route to local references when deeper detail is needed.

## Documentation Strategy

Update the workspace docs so users can:

- discover the skill catalog
- understand the canonical-vs-generated structure
- use the skills in Codex, Claude Code, and Cursor
- regenerate mirrors after editing canonical skills

## Validation Strategy

Validation should continue banning company-specific content and also ensure:

- a minimum useful number of `SKILL.md` files exist
- every skill has `name` and `description` frontmatter
- canonical skills do not contain banned company/internal tokens
- generated `.agents/skills` mirrors exist and match the canonical skill set

## Success Criteria

This restoration is successful when the repo:

- contains a compact, useful generic skill set
- remains free of banned company/internal content
- exposes tool-native discovery via `.agents/skills`
- passes validation, Hugo build, and diff hygiene checks
- is committed as a clean incremental improvement on the fresh generic template
