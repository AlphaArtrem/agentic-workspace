# Ponytail Default Integration Design

## Goal

Integrate a Ponytail-style simplification ladder into the agentic workspace so AW agents default to the simplest correct implementation without weakening existing safety, quality, or domain-specific rules.

## Context

The repository already has two default instruction surfaces:

1. `AGENT.md` for repo-level agent guidance
2. `.aw_rules/AGENTS.md` for reusable downstream engineering rules

The `.aw_rules/` tree also contains domain-specific rule files and supporting references. The workspace already prefers concise, reusable guidance and keeps default rules separate from specialized domain rules.

## Scope

This design adds Ponytail as a default simplification policy in both default entrypoints while keeping the detailed ladder in one shared reusable reference.

The change covers:

- repo-level default guidance in `AGENT.md`
- reusable inherited guidance in `.aw_rules/AGENTS.md`
- one shared reference file for the detailed ladder and boundaries
- a light README update if needed so the new reference is discoverable
- a rule-manifest entry if needed so the reusable rule catalog reflects the new policy

## Non-Goals

- No new canonical skill under `.aw_registry/`
- No generated `.agents/skills/` changes
- No plugin, hook, or runtime integration
- No mass rewrite of domain rule files
- No hard override that forces every agent to prefer minimalism over domain rigor

## Architecture

The integration uses a layered rule structure:

- `AGENT.md` states the repo-default expectation in concise form
- `.aw_rules/AGENTS.md` states the reusable inherited version of the same expectation
- one shared reference file holds the full simplification ladder, examples, and hard boundaries

This keeps the default behavior visible at the top level while avoiding duplication of the detailed guidance.

## Behavior

The default Ponytail policy instructs agents to apply a simplification ladder before adding new code:

1. Skip speculative work when the requirement does not justify it
2. Reuse an existing helper, pattern, or module before adding a new one
3. Prefer standard library or runtime features over custom code
4. Prefer native platform capabilities over new dependencies where appropriate
5. Prefer already-installed dependencies over adding new ones
6. Prefer the smallest correct implementation that remains readable
7. Add abstraction only when repeated behavior or a real second use justifies it

This is a preferred default, not a hard override.

## Hard Boundaries

The simplification ladder must never be used to remove or weaken:

- trust-boundary validation
- authorization or other security controls
- redaction and safe logging practices
- error handling that prevents data loss or unsafe states
- accessibility basics
- non-trivial behavior validation
- code-path tracing needed to understand the real change surface

Domain rules remain authoritative when they require explicit contracts, migration safety, observability, rollback planning, or other non-negotiable rigor.

## File Structure

### Modified files

- `AGENT.md`
- `.aw_rules/AGENTS.md`
- `.aw_rules/README.md`
- `.aw_rules/rule-manifest.json`

### New file

- `.aw_rules/domains/universal/references/ponytail-simplification-ladder.md`

The detailed ladder lives under the universal domain reference tree because it is general reusable engineering guidance rather than a repo-only convention.

## Validation

The change should be validated with:

```bash
node --test scripts/generic-workspace.test.mjs
hugo --quiet
git diff --check
node scripts/sync-skills.mjs --check
```

## Success Criteria

- Repo-level agents see Ponytail as a default simplification policy
- Downstream consumers of `.aw_rules/` inherit the same default
- The detailed ladder exists in one shared reference instead of being duplicated
- Existing safety and domain rules remain intact
- No canonical skill or generated mirror churn is introduced
