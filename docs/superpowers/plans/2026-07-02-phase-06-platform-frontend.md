# Phase 06 Platform Frontend Implementation Plan

> **For agentic workers:** REQUIRED: Implement only the `platform/frontend` subtree in this phase. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore a generic frontend-engineering subtree under `.aw_registry/platform/frontend/` for accessibility, frontend architecture, UI testing hooks, design review integration, and framework-neutral frontend quality patterns.

**Architecture:** Build this subtree after the design and SDET phases so frontend skills can depend on the generic design-system and testing baseline instead of restating them. Preserve the `platform/frontend` path shape while keeping the contents framework-flexible.

**Tech Stack:** Markdown skills and references, root registry metadata, generated `.agents/skills` mirror

---

### Task 1: Recreate the canonical subtree shape

**Files:**
- Create: `.aw_registry/platform/frontend/skills/`
- Create: `.aw_registry/platform/frontend/references/`
- Modify: `.aw_registry/registry.json`

- [ ] **Step 1: Create canonical directories**
- [ ] **Step 2: Register subtree entries**
- [ ] **Step 3: Keep the subtree aligned with the generic design and SDET phases**

### Task 2: Port reusable frontend skills

**Files:**
- Create: `.aw_registry/platform/frontend/skills/accessibility/SKILL.md`
- Create: `.aw_registry/platform/frontend/skills/design-review/SKILL.md`
- Create: `.aw_registry/platform/frontend/skills/code-reviewer/SKILL.md`
- Create: `.aw_registry/platform/frontend/skills/core-review/SKILL.md`
- Create: `.aw_registry/platform/frontend/skills/bdd-unit-testing/SKILL.md`
- Create: `.aw_registry/platform/frontend/skills/frontend-security-audit/SKILL.md`
- Create: `.aw_registry/platform/frontend/skills/i18n-review/SKILL.md`

- [ ] **Step 1: Port reusable frontend quality and review skills**
- [ ] **Step 2: Remove vendor-specific component-library assumptions and reuse the generic design-system language from Phase 03**
- [ ] **Step 3: Keep accessibility and i18n guidance grounded in broad web standards**
- [ ] **Step 4: Regenerate `.agents/skills`**

### Task 3: Add frontend references

**Files:**
- Create: `.aw_registry/platform/frontend/references/accessibility-checklist.md`
- Create: `.aw_registry/platform/frontend/references/i18n-baseline.md`
- Create: `.aw_registry/platform/frontend/references/frontend-review-checklist.md`
- Create: `.aw_registry/platform/frontend/references/testing-hooks.md`

- [ ] **Step 1: Keep references framework-agnostic where possible**
- [ ] **Step 2: Align the references with the generic design and SDET layers**
- [ ] **Step 3: Link references from the relevant frontend skills**

### Task 4: Update shared docs and verification

**Files:**
- Modify: `README.md`
- Modify: `content/agent-registry/_index.md`
- Modify: `scripts/generic-workspace.test.mjs`

- [ ] **Step 1: Document the restored `platform/frontend` subtree**
- [ ] **Step 2: Keep root docs neutral and stack-agnostic**
- [ ] **Step 3: Run the full verification set**

Run:
```bash
node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
hugo --quiet
git diff --check
```

### Task 5: Commit

- [ ] **Step 1: Review the diff for legacy UI-library assumptions or proprietary frontend package names**
- [ ] **Step 2: Commit**

```bash
git add .aw_registry/platform/frontend .aw_registry/registry.json .agents/skills README.md content/agent-registry/_index.md scripts/generic-workspace.test.mjs
git commit -m "feat: restore generic platform frontend registry subtree"
```
