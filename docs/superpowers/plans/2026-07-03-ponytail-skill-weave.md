# Ponytail Skill Weave Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add canonical Ponytail doctrine, explicit Ponytail-native skills, and a preferred Ponytail simplification lens across all canonical `workspace`, `platform`, and `mobile` skills.

**Architecture:** Keep the detailed Ponytail ladder in one canonical `.aw_registry` reference, add a small explicit Ponytail skill set in the `workspace` namespace, and weave a uniform short Ponytail lens into every canonical skill file. Update the registry once, regenerate `.agents/skills/` from canonical sources, and verify the repo stays structurally valid.

**Tech Stack:** Markdown, JSON, Node.js workspace scripts, existing registry and mirror sync tooling

---

### Task 1: Add Canonical Ponytail Reference And Skills

**Files:**
- Create: `.aw_registry/workspace/references/ponytail-simplification-ladder.md`
- Create: `.aw_registry/workspace/skills/ponytail/SKILL.md`
- Create: `.aw_registry/workspace/skills/ponytail-review/SKILL.md`
- Create: `.aw_registry/workspace/skills/ponytail-audit/SKILL.md`
- Modify: `.aw_registry/registry.json`

- [ ] **Step 1: Add the Ponytail reference entry to the registry**

Update `.aw_registry/registry.json` with one new `reference` entry in the `workspace` domain for the canonical Ponytail ladder reference, keeping the existing naming and metadata conventions intact.

- [ ] **Step 2: Add the Ponytail skill entries to the registry**

Add three new `skill` entries:
- `workspace:ponytail`
- `workspace:ponytail-review`
- `workspace:ponytail-audit`

Use stable metadata:
- `status: "stable"`
- `domain: "workspace"`
- `reviewedAt: "2026-07-03"`

- [ ] **Step 3: Write the canonical Ponytail reference**

Create `.aw_registry/workspace/references/ponytail-simplification-ladder.md` with:
- the simplification ladder
- examples of acceptable simplification
- hard boundaries around security, contracts, migrations, data safety, accessibility, and testing
- the statement that domain rigor wins when needed

- [ ] **Step 4: Write the explicit Ponytail skill**

Create `.aw_registry/workspace/skills/ponytail/SKILL.md` with frontmatter and required sections that:
- trigger on requests for simplification, YAGNI, or “do less”
- direct the agent to prefer the simplest correct implementation
- point to the canonical Ponytail reference for full details

- [ ] **Step 5: Write the explicit Ponytail review skill**

Create `.aw_registry/workspace/skills/ponytail-review/SKILL.md` that reviews code primarily for over-engineering and unnecessary complexity while preserving the repository’s standard skill structure.

- [ ] **Step 6: Write the explicit Ponytail audit skill**

Create `.aw_registry/workspace/skills/ponytail-audit/SKILL.md` that supports broader over-engineering audits and simplification opportunities across a code area or repo.

- [ ] **Step 7: Validate registry structure and naming**

Run:

```bash
node --test scripts/generic-workspace.test.mjs
```

Expected: the registry still parses, all new entries resolve to real files, and frontmatter names match registry names.

### Task 2: Define The Uniform Ponytail Lens Pattern

**Files:**
- Modify: representative canonical skill files for pattern definition before bulk weave-in:
  - `.aw_registry/workspace/skills/implementation-planning/SKILL.md`
  - `.aw_registry/platform/services/skills/development/SKILL.md`
  - `.aw_registry/platform/data/skills/common/modeling/SKILL.md`
  - `.aw_registry/mobile/core/flutter/skills/store-integration/SKILL.md`

- [ ] **Step 1: Choose the insertion point**

Decide a uniform placement for the Ponytail lens in canonical skills. Preferred order:
- a short bullet in `Workflow`, or
- a short bullet in `Guardrails`

Use the same pattern everywhere unless a skill’s structure requires the alternate placement.

- [ ] **Step 2: Draft the standard lens wording**

Use wording equivalent to:

```md
- Apply a Ponytail lens by preferring reuse, standard library, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../references/ponytail-simplification-ladder.md).
```

Adjust only the relative link path per skill location.

- [ ] **Step 3: Apply the pattern to four representative skills**

Update the representative files listed above so they cover:
- workspace
- platform services
- platform data
- mobile

This establishes the exact mechanical pattern before applying it broadly.

- [ ] **Step 4: Run validation on the representative pattern**

Run:

```bash
node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
```

Expected: links still resolve and the representative wording does not break rubric or mirror assumptions.

### Task 3: Weave The Ponytail Lens Across All Canonical Skills

**Files:**
- Modify: every canonical `SKILL.md` under:
  - `.aw_registry/workspace/skills/**`
  - `.aw_registry/platform/**/skills/**`
  - `.aw_registry/mobile/**/skills/**`

- [ ] **Step 1: Build the target file list**

Use:

```bash
find .aw_registry/workspace/skills .aw_registry/platform .aw_registry/mobile -path '*/skills/*/SKILL.md' | sort
```

Confirm the list matches the intended scope and excludes references or generated files.

- [ ] **Step 2: Apply the standardized Ponytail lens to every skill**

For each canonical skill:
- add one short Ponytail lens bullet
- keep the skill’s main purpose intact
- use the correct relative link to the canonical Ponytail reference
- avoid duplicating the full ladder inline

- [ ] **Step 3: Preserve domain-specific rigor language**

Where a skill already emphasizes domain constraints, keep those constraints and avoid wording that suggests Ponytail overrides them.

- [ ] **Step 4: Re-read a sample from each family**

Spot-check at least one skill from:
- workspace
- platform core
- platform frontend
- platform services
- platform data
- platform review
- platform sdet
- platform design
- mobile core
- mobile flutter
- mobile product
- mobile quality

Expected: the inserted lens is present, short, and consistent without distorting the skill’s purpose.

### Task 4: Regenerate The Mirror And Fix Drift

**Files:**
- Modify: `.agents/skills/**` via sync only

- [ ] **Step 1: Regenerate the generated mirror**

Run:

```bash
node scripts/sync-skills.mjs
```

Expected: `.agents/skills/` updates to match the canonical skill changes exactly.

- [ ] **Step 2: Verify mirror sync**

Run:

```bash
node scripts/sync-skills.mjs --check
```

Expected: `Skill mirror is in sync.`

- [ ] **Step 3: Inspect generated additions**

Confirm the new Ponytail-native skills appear in `.agents/skills/` with the expected mirrored names and the updated existing skills reflect the canonical weave-in.

### Task 5: Run Full Validation

**Files:**
- Test: `scripts/generic-workspace.test.mjs`

- [ ] **Step 1: Run repository tests**

Run:

```bash
node --test scripts/generic-workspace.test.mjs
```

Expected: PASS.

- [ ] **Step 2: Run documentation build**

Run:

```bash
hugo --quiet
```

Expected: exit code 0.

- [ ] **Step 3: Run diff formatting check**

Run:

```bash
git diff --check
```

Expected: no output.

- [ ] **Step 4: Inspect final scope**

Run:

```bash
git diff --stat
git status --short
```

Expected:
- changes are limited to canonical registry files, canonical skills, the new reference, the new Ponytail-native skills, generated mirror files, and the spec/plan docs
- no unrelated files changed

- [ ] **Step 5: Prepare execution handoff**

If validation passes, execution can proceed using `superpowers:subagent-driven-development` when explicit delegation is authorized, otherwise `superpowers:executing-plans`.
