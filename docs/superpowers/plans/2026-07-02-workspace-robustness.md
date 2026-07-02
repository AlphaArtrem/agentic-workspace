# Workspace Robustness Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the workspace self-validating, portable, and regression-resistant through layered registry validation, skill quality checks, deterministic evals, portability smoke tests, optional reporting, lifecycle metadata, and consolidated CI.

**Architecture:** Keep `.aw_registry/` as the canonical source and `.agents/skills/` as generated output. Add thin CLI scripts over shared `scripts/lib/` utilities so registry loading, markdown parsing, and validation rules stay centralized while each validation layer remains independently runnable and easy to debug.

**Tech Stack:** Node.js 22, Node test runner, JSON Schema, Hugo, Markdown, existing `scripts/sync-skills.mjs`

---

### Task 1: Build The Shared Validation Foundation

**Files:**
- Create: `.aw_registry/registry.schema.json`
- Create: `scripts/lib/paths.mjs`
- Create: `scripts/lib/registry.mjs`
- Modify: `scripts/sync-skills.mjs`
- Test: `scripts/generic-workspace.test.mjs`

- [ ] **Step 1: Write the failing registry foundation tests**

Add targeted tests to `scripts/generic-workspace.test.mjs` for:
- schema file existence
- registry JSON parseability
- registry entries matching schema-required fields
- duplicate detection for `name`, `path`, and generated mirror slug
- canonical path existence for every registered entry

Use explicit test names so failures stay readable:

```js
test('registry schema exists', async () => {
  await assert.doesNotReject(readFile(join(registryRoot, 'registry.schema.json'), 'utf8'));
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test scripts/generic-workspace.test.mjs`
Expected: FAIL because `registry.schema.json` and shared loader logic do not exist yet.

- [ ] **Step 3: Create the schema and registry loader**

Add `.aw_registry/registry.schema.json` with:
- required `version`, `generatedAt`, `entries`
- entry object requiring `name`, `type`, `path`, `description`
- optional `mirrorSlug`, `status`, `replacement`, `reviewedAt`, `domain`
- enum validation for `type` and `status`

Add `scripts/lib/registry.mjs` with reusable helpers:

```js
export async function loadRegistry(root) {
  const registry = JSON.parse(await readFile(join(root, '.aw_registry', 'registry.json'), 'utf8'));
  return registry;
}

export function deriveMirrorSlug(entry) {
  return entry.mirrorSlug ?? entry.path.split('/').at(-2);
}
```

Add `scripts/lib/paths.mjs` for stable repository-root and join helpers used by all new scripts.

- [ ] **Step 4: Reuse the loader from `sync-skills`**

Replace local registry parsing in `scripts/sync-skills.mjs` with imports from `scripts/lib/registry.mjs` so slug derivation and duplicate checks are shared rather than reimplemented.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `node --test scripts/generic-workspace.test.mjs`
Expected: PASS for the new registry foundation tests and no regressions in existing checks.

- [ ] **Step 6: Commit**

```bash
git add .aw_registry/registry.schema.json scripts/lib/paths.mjs scripts/lib/registry.mjs scripts/sync-skills.mjs scripts/generic-workspace.test.mjs
git commit -m "feat: add shared registry validation foundation"
```

### Task 2: Replace Brittle Catalog Assumptions With Registry-Driven Invariants

**Files:**
- Modify: `scripts/generic-workspace.test.mjs`
- Modify: `content/agent-registry/_index.md`
- Modify: `README.md`
- Test: `scripts/generic-workspace.test.mjs`

- [ ] **Step 1: Write the failing documentation and invariant tests**

Add tests that verify:
- generated mirror contents derive from the registry rather than hardcoded phase lists
- agent-registry docs describe canonical-vs-generated behavior and registry contract without claiming catalogs not present in `registry.json`

Use assertions derived from real registry content:

```js
assert.match(agentRegistryDoc, /registry\.json.*source of truth/i);
assert.deepEqual(actualMirrorSlugs, expectedMirrorSlugs);
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test scripts/generic-workspace.test.mjs`
Expected: FAIL because current docs describe a larger catalog than the registry currently contains.

- [ ] **Step 3: Update repo docs to match the actual contract**

Revise `content/agent-registry/_index.md` and `README.md` so they:
- describe the registry contract
- explain `mirrorSlug`
- describe generated reports as optional outputs
- avoid enumerating skills or references that are not present in the current registry snapshot

- [ ] **Step 4: Simplify the generic test around real invariants**

Remove or shrink the large hardcoded phase arrays in `scripts/generic-workspace.test.mjs`. Keep only:
- repository-wide banned term scanning
- registry-driven mirror checks
- required baseline file checks
- docs contract checks

- [ ] **Step 5: Run the tests to verify they pass**

Run: `node --test scripts/generic-workspace.test.mjs`
Expected: PASS with registry-driven assertions replacing stale catalog assumptions.

- [ ] **Step 6: Commit**

```bash
git add scripts/generic-workspace.test.mjs content/agent-registry/_index.md README.md
git commit -m "refactor: make registry tests and docs source-of-truth driven"
```

### Task 3: Add Skill Quality Validation

**Files:**
- Create: `.aw_registry/quality/skill-rubric.json`
- Create: `.aw_registry/quality/skill-exceptions.json`
- Create: `scripts/lib/markdown.mjs`
- Create: `scripts/lib/quality.mjs`
- Create: `scripts/validate-skill-quality.mjs`
- Modify: `scripts/generic-workspace.test.mjs`
- Modify: `content/quality-gates/_index.md`
- Test: `scripts/validate-skill-quality.mjs`

- [ ] **Step 1: Write the failing quality validation test and CLI expectation**

Add a generic test that shells out to `node scripts/validate-skill-quality.mjs` and expects success for the current registry once the rubric exists:

```js
const result = await execFile('node', ['scripts/validate-skill-quality.mjs']);
assert.equal(result.code, 0);
```

If the test file does not currently use subprocess helpers, add a small helper rather than inline shell code everywhere.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node scripts/validate-skill-quality.mjs`
Expected: FAIL because the script and rubric files do not exist yet.

- [ ] **Step 3: Define the rubric and exceptions contract**

Create `.aw_registry/quality/skill-rubric.json` with checks like:

```json
{
  "requiredSections": ["Goal", "Workflow", "Output", "Guardrails"],
  "descriptionPrefixes": ["Use when", "Trigger when", "Apply when"],
  "bannedTerms": ["InternalBrandName", "InternalConnectorName", "LegacyWorkspaceName"]
}
```

Create `.aw_registry/quality/skill-exceptions.json` as an explicit allowlist keyed by skill name or path.

- [ ] **Step 4: Implement shared markdown and quality helpers**

Add `scripts/lib/markdown.mjs` to parse frontmatter, headings, and relative markdown references.

Add `scripts/lib/quality.mjs` to evaluate:
- frontmatter presence
- description prefix compliance
- required section presence
- reference resolution
- banned-term scanning with exceptions

- [ ] **Step 5: Implement the quality CLI and wire it into generic tests**

Create `scripts/validate-skill-quality.mjs` that:
- loads the registry
- filters canonical skill entries
- validates each `SKILL.md`
- prints actionable failures with file paths
- exits non-zero on violations

Add a minimal integration assertion in `scripts/generic-workspace.test.mjs` so the repository test suite exercises the script.

- [ ] **Step 6: Update quality gate docs**

Revise `content/quality-gates/_index.md` to describe the rubric expectations and the new local command:

Run: `node scripts/validate-skill-quality.mjs`

- [ ] **Step 7: Run validation to verify it passes**

Run:
- `node scripts/validate-skill-quality.mjs`
- `node --test scripts/generic-workspace.test.mjs`

Expected: PASS, with any legacy skills adjusted only if required by the rubric or explicitly excepted.

- [ ] **Step 8: Commit**

```bash
git add .aw_registry/quality scripts/lib/markdown.mjs scripts/lib/quality.mjs scripts/validate-skill-quality.mjs scripts/generic-workspace.test.mjs content/quality-gates/_index.md
git commit -m "feat: add canonical skill quality validation"
```

### Task 4: Add Deterministic Scenario Evals

**Files:**
- Create: `.aw_registry/evals/fixtures/store-integration.json`
- Create: `.aw_registry/evals/fixtures/mobx-patterns.json`
- Create: `.aw_registry/evals/fixtures/api-design.json`
- Create: `.aw_registry/evals/fixtures/multi-tenancy.json`
- Create: `.aw_registry/evals/fixtures/frontend-security-audit.json`
- Create: `.aw_registry/evals/fixtures/sdet-verification.json`
- Create: `.aw_registry/evals/fixtures/pr-merge-readiness.json`
- Create: `.aw_registry/evals/expected/store-integration.json`
- Create: `.aw_registry/evals/expected/mobx-patterns.json`
- Create: `.aw_registry/evals/expected/api-design.json`
- Create: `.aw_registry/evals/expected/multi-tenancy.json`
- Create: `.aw_registry/evals/expected/frontend-security-audit.json`
- Create: `.aw_registry/evals/expected/sdet-verification.json`
- Create: `.aw_registry/evals/expected/pr-merge-readiness.json`
- Create: `scripts/run-skill-evals.mjs`
- Modify: `.github/workflows/validate.yml`
- Modify: `README.md`
- Test: `scripts/run-skill-evals.mjs`

- [ ] **Step 1: Write the failing eval harness contract**

Document and test that `scripts/run-skill-evals.mjs` must:
- discover fixtures
- map them to registered skills
- validate required concepts and forbidden concepts
- exit non-zero on missing coverage files or failed checks

Use a representative fixture shape:

```json
{
  "skill": "platform-services:multi-tenancy",
  "prompt": "Review a tenant-scoped caching design.",
  "requiredConcepts": ["tenant isolation", "cache keys"],
  "forbiddenConcepts": ["global cache without tenant scope"]
}
```

- [ ] **Step 2: Run the eval command to verify it fails**

Run: `node scripts/run-skill-evals.mjs`
Expected: FAIL because fixtures and the runner do not exist yet.

- [ ] **Step 3: Create the curated fixture and expected data set**

Add one fixture and one expected file for each approved high-value skill. Keep checks deterministic and concept-based; do not encode full model outputs.

- [ ] **Step 4: Implement the eval runner**

Create `scripts/run-skill-evals.mjs` to:
- load fixture and expected JSON files
- resolve target canonical skill files
- verify required concepts exist in the skill content
- verify forbidden concepts do not appear
- report per-fixture pass/fail

Keep the first version intentionally simple and deterministic.

- [ ] **Step 5: Add CI and README wiring**

Update `.github/workflows/validate.yml` and `README.md` so evals are a first-class validation step:

Run: `node scripts/run-skill-evals.mjs`

- [ ] **Step 6: Run the evals to verify they pass**

Run: `node scripts/run-skill-evals.mjs`
Expected: PASS with seven curated fixtures.

- [ ] **Step 7: Commit**

```bash
git add .aw_registry/evals scripts/run-skill-evals.mjs .github/workflows/validate.yml README.md
git commit -m "feat: add deterministic scenario skill evals"
```

### Task 5: Add Installability Smoke Testing

**Files:**
- Create: `scripts/fixtures/empty-target-repo/README.md`
- Create: `scripts/installability-smoke-test.mjs`
- Modify: `.github/workflows/validate.yml`
- Test: `scripts/installability-smoke-test.mjs`

- [ ] **Step 1: Write the failing smoke test contract**

Define the smoke test behavior:
- create a temp repo
- copy `.agents/skills/` into it
- verify readable `SKILL.md` files
- verify no broken relative links
- verify no absolute workspace paths like `/Users/alphaartrem/`
- verify no duplicate skill folders or banned tokens

Add a small fixture target repo README so the copy target shape is explicit.

- [ ] **Step 2: Run the smoke test command to verify it fails**

Run: `node scripts/installability-smoke-test.mjs`
Expected: FAIL because the script does not exist yet.

- [ ] **Step 3: Implement the portability smoke test**

Create `scripts/installability-smoke-test.mjs` with a temp-dir flow like:

```js
const tempRoot = await mkdtemp(join(tmpdir(), 'aw-installability-'));
await cp(generatedSkillsDir, join(tempRoot, '.agents', 'skills'), { recursive: true });
```

Validate copied files rather than source files to ensure portability of the generated artifact.

- [ ] **Step 4: Wire the smoke test into CI**

Add a workflow step:

Run: `node scripts/installability-smoke-test.mjs`

- [ ] **Step 5: Run the smoke test to verify it passes**

Run: `node scripts/installability-smoke-test.mjs`
Expected: PASS with a clean temp target and no absolute-path leakage.

- [ ] **Step 6: Commit**

```bash
git add scripts/fixtures/empty-target-repo/README.md scripts/installability-smoke-test.mjs .github/workflows/validate.yml
git commit -m "feat: add generated-skill installability smoke test"
```

### Task 6: Add Optional Reporting And Generated Artifact Handling

**Files:**
- Create: `.aw_registry/fidelity-map.json`
- Create: `scripts/lib/reporting.mjs`
- Create: `scripts/generate-fidelity-report.mjs`
- Create: `scripts/generate-coverage-matrix.mjs`
- Modify: `.gitignore`
- Modify: `content/agent-registry/_index.md`
- Modify: `README.md`
- Test: `scripts/generate-fidelity-report.mjs`

- [ ] **Step 1: Write the failing reporting behavior checks**

Define tests or scripted assertions for:
- coverage matrix generation without requiring prior files in git
- fidelity report generation only when `--backup` is supplied
- clean no-op or portable skip behavior when backup is missing

- [ ] **Step 2: Run the reporting commands to verify they fail**

Run:
- `node scripts/generate-coverage-matrix.mjs`
- `node scripts/generate-fidelity-report.mjs`

Expected: FAIL because the scripts and fidelity map do not exist yet.

- [ ] **Step 3: Add the fidelity map and reporting helpers**

Create `.aw_registry/fidelity-map.json` as a stable source-lineage mapping file, even if initially sparse.

Add `scripts/lib/reporting.mjs` helpers for:
- writing generated markdown into `content/agent-registry/`
- computing word counts
- rendering summary tables

- [ ] **Step 4: Implement coverage matrix generation**

Create `scripts/generate-coverage-matrix.mjs` to compute per-domain counts for:
- skills
- references
- eval fixtures
- quality status

Write the result to `content/agent-registry/coverage-matrix.md`.

- [ ] **Step 5: Implement optional fidelity report generation**

Create `scripts/generate-fidelity-report.mjs` to:
- accept `--backup <path>`
- compare mapped files when the backup exists
- write `content/agent-registry/fidelity-report.md`
- skip cleanly when no backup argument is provided

- [ ] **Step 6: Exclude generated reports from git and document the behavior**

Update `.gitignore`, `README.md`, and `content/agent-registry/_index.md` so generated report files are clearly documented as ephemeral validation artifacts.

- [ ] **Step 7: Run reporting validation to verify it passes**

Run:
- `node scripts/generate-coverage-matrix.mjs`
- `node scripts/generate-fidelity-report.mjs`
- `hugo --quiet`

Expected:
- coverage matrix generated successfully
- fidelity report skipped cleanly without backup input
- Hugo build passes whether or not the generated files exist

- [ ] **Step 8: Commit**

```bash
git add .aw_registry/fidelity-map.json scripts/lib/reporting.mjs scripts/generate-fidelity-report.mjs scripts/generate-coverage-matrix.mjs .gitignore README.md content/agent-registry/_index.md
git commit -m "feat: add optional registry fidelity and coverage reporting"
```

### Task 7: Add Lifecycle Metadata Validation

**Files:**
- Modify: `.aw_registry/registry.json`
- Modify: `.aw_registry/registry.schema.json`
- Modify: `scripts/lib/registry.mjs`
- Modify: `scripts/generic-workspace.test.mjs`
- Modify: `content/agent-registry/_index.md`
- Test: `scripts/generic-workspace.test.mjs`

- [ ] **Step 1: Write the failing lifecycle metadata tests**

Add tests for:
- valid `status` values
- deprecated entries requiring `replacement`
- replacement names resolving to existing entries
- stable entries passing quality validation when lifecycle metadata is present

Use focused examples:

```js
assert.equal(entry.status, 'stable');
assert.ok(registryNames.has(entry.replacement));
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test scripts/generic-workspace.test.mjs`
Expected: FAIL because lifecycle fields are not yet defined in schema or data.

- [ ] **Step 3: Extend schema and registry data**

Update `.aw_registry/registry.schema.json` to include lifecycle metadata fields and any enum constraints.

Update `.aw_registry/registry.json` with initial metadata values. Keep the first pass minimal and defensible:
- default active skills and references to `stable` only where confidence is high
- use `experimental` where review confidence is lower
- avoid `deprecated` unless a real replacement exists

- [ ] **Step 4: Extend registry validation logic**

Update `scripts/lib/registry.mjs` to validate cross-field lifecycle rules and expose any domain-grouping data used by coverage reporting.

- [ ] **Step 5: Update docs**

Revise `content/agent-registry/_index.md` to describe the new metadata fields and what `stable`, `experimental`, and `deprecated` mean in this repository.

- [ ] **Step 6: Run the tests to verify they pass**

Run:
- `node --test scripts/generic-workspace.test.mjs`
- `node scripts/validate-skill-quality.mjs`

Expected: PASS with lifecycle rules enforced and no invalid deprecated entries.

- [ ] **Step 7: Commit**

```bash
git add .aw_registry/registry.json .aw_registry/registry.schema.json scripts/lib/registry.mjs scripts/generic-workspace.test.mjs content/agent-registry/_index.md
git commit -m "feat: add registry lifecycle metadata validation"
```

### Task 8: Consolidate CI, Hooks, And Final Validation

**Files:**
- Modify: `.github/workflows/validate.yml`
- Modify: `.githooks/pre-commit`
- Modify: `README.md`
- Test: `.github/workflows/validate.yml`

- [ ] **Step 1: Write the failing workflow and hook expectations**

Define the final validation contract:
- CI runs sync check, generic tests, quality validation, evals, installability, optional reporting, Hugo, and whitespace
- pre-commit runs sync check, generic tests, and banned-token scanning only

- [ ] **Step 2: Update the GitHub Actions workflow**

Revise `.github/workflows/validate.yml` to run, in order:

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

Do not require a backup path for fidelity generation in CI.

- [ ] **Step 3: Update the pre-commit hook**

Revise `.githooks/pre-commit` to keep local iteration light while still enforcing the foundation:

```bash
node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
```

If a banned-token scan already exists in the generic test, avoid duplicating it in a separate script unless duplication is intentional and justified.

- [ ] **Step 4: Update the README validation section**

Document the full validation stack and the lighter pre-commit scope.

- [ ] **Step 5: Run the final validation suite**

Run:
- `node scripts/sync-skills.mjs --check`
- `node --test scripts/generic-workspace.test.mjs`
- `node scripts/validate-skill-quality.mjs`
- `node scripts/run-skill-evals.mjs`
- `node scripts/installability-smoke-test.mjs`
- `node scripts/generate-coverage-matrix.mjs`
- `node scripts/generate-fidelity-report.mjs`
- `hugo --quiet`
- `git diff --check`

Expected: PASS across the full stack, with fidelity generation skipping cleanly if no backup path is supplied.

- [ ] **Step 6: Commit**

```bash
git add .github/workflows/validate.yml .githooks/pre-commit README.md
git commit -m "chore: consolidate workspace validation pipeline"
```

### Task 9: Final Branch Readiness Check

**Files:**
- Modify: none
- Test: repository-wide validation commands

- [ ] **Step 1: Verify generated artifacts are not staged unintentionally**

Run: `git status --short`
Expected: no generated `content/agent-registry/fidelity-report.md` or `content/agent-registry/coverage-matrix.md` staged for commit.

- [ ] **Step 2: Re-run the final validation suite from a clean shell**

Run the same commands from Task 8, Step 5.
Expected: repeatable PASS from a clean repository state.

- [ ] **Step 3: Inspect the final diff for scope control**

Run: `git diff --stat HEAD~8..HEAD`
Expected: changes limited to registry data, validation scripts, docs, workflow, hooks, and generated-skill portability support.

- [ ] **Step 4: Commit any last corrective change if needed**

```bash
git add -A
git commit -m "chore: finalize workspace robustness rollout"
```

Only do this if a corrective change was required after the full-suite verification.
