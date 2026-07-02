# Workspace Robustness Design

## Goal

Make the agentic workspace self-validating, portable, and regression-resistant so future registry and skill changes are judged by behavior and quality instead of file presence alone.

## Context

The repository is a Hugo documentation site with a canonical registry in `.aw_registry/registry.json`, generated mirror skills in `.agents/skills/`, a sync script in `scripts/sync-skills.mjs`, and a broad repository test in `scripts/generic-workspace.test.mjs`.

The current shape has two important implications:

1. `registry.json` is the only reliable source of truth for what is registered.
2. Existing docs currently describe a larger catalog than the current registry actually contains, so new validation must anchor on registry contents rather than prose documentation.

## Scope

This design covers one cumulative branch that implements eight validation and reporting phases:

1. Registry schema and integrity
2. Skill quality rubric
3. Scenario-based skill evals
4. Source-fidelity report
5. Installability smoke test
6. Domain coverage matrix
7. Skill lifecycle metadata
8. CI consolidation

Generated reports are created during local validation and CI runs only. They must not be committed and must not be required for Hugo to build successfully.

## Non-Goals

- No model-backed eval execution
- No conversion of the registry into a database or service
- No change to the canonical-vs-generated skill architecture
- No requirement that every registered skill immediately has eval coverage
- No product- or company-specific restoration logic baked into portable CI

## Architecture

The implementation is organized as focused validation layers around the existing registry:

- `schema/integrity`: validates registry structure, entry uniqueness, file existence, mirror slug rules, and lifecycle metadata invariants.
- `quality`: validates each canonical `SKILL.md` against a reusable rubric and explicit exception rules.
- `evals`: runs deterministic checks against curated prompt fixtures for selected high-value skills.
- `installability`: verifies generated skills remain portable when copied into a clean target repository.
- `reporting`: generates optional fidelity and coverage reports from registry and validation data.

The architecture preserves the current repo model:

- `.aw_registry/` remains canonical.
- `.agents/skills/` remains generated output.
- `scripts/generic-workspace.test.mjs` remains the repo-level invariant test harness.
- New concerns are implemented as dedicated scripts rather than expanding the generic test into a monolith.

## File Structure

### New canonical data files

- `.aw_registry/registry.schema.json`
- `.aw_registry/quality/skill-rubric.json`
- `.aw_registry/quality/skill-exceptions.json`
- `.aw_registry/evals/fixtures/*.json`
- `.aw_registry/evals/expected/*.json`
- `.aw_registry/fidelity-map.json`

### New script entry points

- `scripts/validate-skill-quality.mjs`
- `scripts/run-skill-evals.mjs`
- `scripts/generate-fidelity-report.mjs`
- `scripts/installability-smoke-test.mjs`
- `scripts/generate-coverage-matrix.mjs`

### New shared utilities

- `scripts/lib/registry.mjs`
- `scripts/lib/markdown.mjs`
- `scripts/lib/quality.mjs`
- `scripts/lib/paths.mjs`
- `scripts/lib/reporting.mjs`

Exact utility file names may vary slightly during implementation, but the boundary is fixed: parsing and reusable validation logic belong in `scripts/lib/`, while scripts remain thin CLI entry points.

### Modified existing files

- `scripts/generic-workspace.test.mjs`
- `.github/workflows/validate.yml`
- `.githooks/pre-commit`
- `README.md`
- `content/agent-registry/_index.md`
- `content/quality-gates/_index.md`
- `.gitignore`

`scripts/sync-skills.mjs` should only change if sharing stricter registry-loading logic materially reduces duplication.

## Data Contracts

### Registry schema

Each registry entry must continue to support:

- `name`
- `type`
- `path`
- `description`

The schema also supports optional fields:

- `mirrorSlug`
- `status`
- `replacement`
- `reviewedAt`
- `domain`

The schema should validate field presence, value types, and constrained enums. Cross-entry and cross-field checks remain in code, not JSON Schema alone.

### Registry integrity rules

Script-level validation enforces:

- namespaced entry names using the existing domain prefix pattern
- valid entry types
- canonical files exist for every entry path
- unique names
- unique paths
- unique mirror slugs where present
- derived generated skill folders remain unique
- mirror slugs follow flat generated-folder naming rules
- deprecated entries include a replacement
- replacement names resolve to registered entries

### Skill rubric

The rubric defines reusable checks for every canonical `SKILL.md`:

- frontmatter exists
- description starts with actionable trigger language
- `Goal` section exists
- `Workflow` section exists
- `Output` section exists
- `Guardrails` section exists
- referenced relative files resolve
- banned private or company-coupled terms are absent unless explicitly excepted

Exceptions are allowlisted only in explicit config. There is no silent bypass in script code.

### Eval fixtures

Each eval fixture records:

- target skill name
- input prompt or scenario
- required concepts
- forbidden concepts
- optional required sections or references

Expected-output files encode the deterministic checks instead of complete generated prose. Evals remain string- and concept-based to avoid model dependency and flakiness.

### Fidelity mapping

The fidelity map records current registry items and their corresponding backup-relative source paths when lineage is known. The report generator can compare the current content with backup content only when a backup root is supplied at runtime.

## Phase Behavior

### Phase 1: Registry schema and integrity

Add a registry JSON Schema and integrate it into shared registry-loading logic. The phase establishes the base validation used by every later script.

The repo-level tests should stop hardcoding large expected catalogs in prose form and instead validate real registry invariants and key required baseline content from the canonical source of truth.

### Phase 2: Skill quality rubric

Add rubric-driven validation of canonical skills. This phase must operate on `.aw_registry/**/skills/**/SKILL.md`, not on generated mirror files, because quality should be enforced at the source.

### Phase 3: Scenario-based skill evals

Add deterministic fixtures for a curated subset of high-value skills:

- Flutter store integration
- MobX patterns
- API design
- multi-tenancy
- frontend security audit
- SDET verification
- PR merge readiness

Coverage is required only for explicitly curated eval targets, not the full registry.

### Phase 4: Source-fidelity report

Generate a report only when a backup path is supplied with `--backup`. Missing backup input is not an error. The script should either skip generation cleanly or emit a short portable notice without failing CI.

### Phase 5: Installability smoke test

Simulate a clean target repo, copy generated skills into it, and verify:

- every skill file is readable
- relative links resolve
- no absolute workspace path dependency exists
- no banned private tokens exist
- no duplicate skill folders exist

This phase validates portability of the generated mirror instead of just the canonical tree.

### Phase 6: Domain coverage matrix

Generate a non-committed matrix grouped by domain and namespace. It should report counts for:

- skills
- references
- eval fixtures
- quality status

It should also flag thin or uncovered domains based on missing quality success or eval coverage.

### Phase 7: Skill lifecycle metadata

Extend registry support for lifecycle fields:

- `status`: `stable`, `experimental`, `deprecated`
- `replacement`
- `reviewedAt`
- `domain`

Validation rules:

- deprecated entries require `replacement`
- replacement must resolve to a registered entry
- stable entries must pass quality validation
- eval coverage requirements apply only where explicitly configured

### Phase 8: CI consolidation

CI runs the full validation stack. Pre-commit remains intentionally lighter to keep local iteration fast.

## Validation Flow

### Pre-commit

Pre-commit should run:

- `node scripts/sync-skills.mjs --check`
- `node --test scripts/generic-workspace.test.mjs`
- a banned-token scan

### CI

CI should run:

- sync check
- generic workspace tests
- skill quality validation
- scenario evals
- installability smoke test
- optional report generation
- Hugo build
- whitespace check

The fidelity report must not fail CI when no backup path is available.

## Reporting And Generated Artifacts

Generated-only outputs:

- `content/agent-registry/fidelity-report.md`
- `content/agent-registry/coverage-matrix.md`

Requirements:

- excluded from git
- safe to overwrite
- absent by default in a clean checkout
- not required by Hugo templates or navigation
- regenerated on demand in CI or local validation

## Portability Rules

All new scripts must remain portable across machines and repos:

- no user-specific absolute path assumptions
- no required local backup paths unless provided explicitly by CLI
- temp directories created and cleaned predictably
- path checks must work from repository root on CI runners and local shells

## Testing Strategy

Validation needs layered confidence:

1. `scripts/generic-workspace.test.mjs` verifies registry integrity, generated mirror invariants, and repository-wide constraints.
2. Dedicated scripts validate quality, evals, installability, and generated reporting.
3. `hugo --quiet` verifies generated docs remain optional and the site still builds.
4. `git diff --check` protects whitespace and malformed patch output.

## Risks And Controls

### Risk: hardcoded expectations drift from the registry

Control: centralize registry loading and compute expectations from the canonical file rather than duplicating catalog assumptions in docs or tests.

### Risk: generated reports break clean checkouts

Control: keep reports out of git, make generation optional, and ensure Hugo works without them.

### Risk: quality checks become too rigid for portable skills

Control: use explicit exception config with narrow scope rather than weakening defaults globally.

### Risk: eval coverage becomes performative

Control: enforce curated deterministic concepts on selected high-value skills instead of claiming full semantic coverage.

### Risk: CI becomes too slow or noisy

Control: keep scripts focused, make pre-commit lighter than CI, and keep fidelity reporting optional.

## Open Decisions Resolved

- Implement the full program in a single branch.
- Use phase-aligned validators with a small shared library.
- Generate report markdown only during validation and CI.
- Leave generated reports out of git.

## Implementation Readiness

This design is ready for implementation planning. The next step is to convert it into a concrete, file-scoped execution plan that sequences foundational validation work before downstream reporting and lifecycle checks.
