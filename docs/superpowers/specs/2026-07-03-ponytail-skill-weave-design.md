# Ponytail Skill Weave Design

## Goal

Integrate Ponytail-style simplification behavior into the canonical agentic workspace skill system so AW agents default to smaller, more direct, lower-abstraction solutions across `workspace`, `platform`, and `mobile` skills, while preserving domain-specific rigor where it is required.

## Context

The workspace already has:

- repo-level Ponytail-default guidance in `AGENT.md`
- reusable inherited Ponytail-default guidance in `.aw_rules/AGENTS.md`
- a shared reusable reference in `.aw_rules/domains/universal/references/ponytail-simplification-ladder.md`
- canonical reusable skills registered in `.aw_registry/registry.json`
- a generated tool-facing mirror in `.agents/skills/`

Those rule-level changes bias agent behavior, but they do not yet reach the higher-leverage surface where implementation quality and token usage are often determined: the canonical skill instructions themselves.

## Scope

This design covers a broad weave-in across the full canonical skill catalog in the repository:

- all `workspace/*` skills
- all `platform/*` skill families, including backend/service and data skills
- all `mobile/*` skill families

The change adds:

- one canonical Ponytail reference in `.aw_registry/`
- new explicit Ponytail-native canonical skills
- a small Ponytail lens section across all canonical skills
- registry updates and generated mirror sync

## Non-Goals

- No plugin or lifecycle-hook runtime integration
- No benchmark or eval harness in this phase
- No claim that these changes alone reproduce Ponytail’s published savings
- No rewrite of each skill’s core workflow beyond the minimum needed to inject the simplification lens
- No hard override that forces minimalism when domain rigor requires more structure

## Architecture

The integration uses a shared-reference architecture with lightweight skill-level inserts.

### Shared canonical doctrine

Add one canonical Ponytail reference under `.aw_registry/` that captures:

- the simplification ladder
- acceptable simplification patterns
- hard boundaries
- interaction with existing AW expectations such as testing, security, contracts, migrations, and accessibility

This keeps the detailed doctrine canonical once instead of repeating it verbatim across many skill files.

### Explicit Ponytail-native skills

Add canonical Ponytail skills for explicit invocation:

- `workspace:ponytail`
- `workspace:ponytail-review`
- `workspace:ponytail-audit`

These serve users who want direct aggressive simplification or over-engineering review behavior, even when a domain skill is not already active.

### Broad weave-in across existing skills

Add a short Ponytail lens section to every canonical `SKILL.md` in `workspace`, `platform`, and `mobile` families.

That lens should:

- default the skill toward the simplest correct implementation
- prefer reuse before new code
- prefer standard library or native platform capabilities before custom code or new dependencies
- avoid premature abstraction
- state explicitly that the skill may override the lens when domain rigor requires more structure
- point to the shared canonical Ponytail reference for the full ladder and boundaries

## Behavior Model

Ponytail is a preferred lens, not a required workflow step.

Each skill keeps its primary purpose and domain responsibility. The Ponytail lens changes how the skill chooses among viable approaches, not what the skill is for.

Examples:

- planning skills should bias toward smaller, vertically sliced increments and simpler implementation surfaces
- review skills should call out over-engineering alongside existing correctness and risk concerns
- design and architecture skills may still recommend structure when boundaries, volatility, or safety justify it
- data and service skills may still insist on migrations, validation, observability, tenant isolation, or rollback planning even when those choices add ceremony

## File Structure

### New canonical files

- one Ponytail reference under `.aw_registry/.../references/`
- one or more Ponytail-native canonical skill directories under `.aw_registry/workspace/skills/`

Exact placement should follow the existing registry naming and path conventions so the new entries remain portable and mirror cleanly.

### Modified canonical files

- `.aw_registry/registry.json`
- every canonical `SKILL.md` under:
  - `.aw_registry/workspace/skills/**`
  - `.aw_registry/platform/**/skills/**`
  - `.aw_registry/mobile/**/skills/**`

### Generated files

- `.agents/skills/**` after running `node scripts/sync-skills.mjs`

The generated mirror remains output only. All edits happen in canonical sources.

## Content Pattern

The weave-in must stay mechanically uniform.

Each skill should receive:

1. a short Ponytail lens subsection or guardrail
2. a pointer to the shared Ponytail reference
3. wording that domain rigor wins when needed

The wording should be standardized enough that future maintenance is predictable. Individual skills should not invent their own full Ponytail interpretation unless their domain truly needs a specialized caveat.

## Hard Boundaries

The Ponytail weave-in must never weaken:

- trust-boundary validation
- authorization and security controls
- tenant or account isolation
- data migration and rollback safety
- explicit contracts and compatibility handling
- observability required for risky systems
- accessibility basics
- behavior validation for non-trivial logic

## Validation

Minimum validation for this phase:

```bash
node scripts/sync-skills.mjs
node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
hugo --quiet
git diff --check
```

Validation should confirm:

- new registry entries are valid
- reference links resolve
- generated mirror stays in sync
- the documentation site still builds
- no malformed markdown or formatting regressions are introduced

## Rollout Notes

This phase intentionally prioritizes behavioral reach over measurement. It should make Ponytail simplification cues present throughout the canonical skill catalog, but it does not by itself prove cost, speed, or safety gains.

A later benchmark phase should measure:

- diff size
- token usage
- completion time
- safety-preserving outcomes

## Success Criteria

- Ponytail doctrine exists as a canonical reusable reference under `.aw_registry/`
- users can invoke explicit Ponytail-native skills directly
- every canonical skill family in this repo carries a Ponytail simplification lens
- domain-specific rigor remains authoritative where needed
- canonical registry and generated mirror stay valid and in sync
