# Phase 10 Mobile Core Quality Implementation Plan

> **For agentic workers:** REQUIRED: Implement only the `mobile/core/quality` subtree in this phase. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore a generic mobile quality subtree under `.aw_registry/mobile/core/quality/` for mobile test scenarios, datasets, validation coverage, and quality review patterns.

**Architecture:** Preserve the `mobile/core/quality` path shape and repopulate it with generic mobile QA guidance that complements the platform SDET subtree instead of duplicating it unnecessarily.

**Tech Stack:** Markdown skills and references, root registry metadata, generated `.agents/skills` mirror

---

### Task 1: Recreate the canonical subtree shape

**Files:**
- Create: `.aw_registry/mobile/core/quality/skills/`
- Create: `.aw_registry/mobile/core/quality/references/`
- Modify: `.aw_registry/registry.json`

- [ ] **Step 1: Create canonical directories**
- [ ] **Step 2: Register subtree entries**
- [ ] **Step 3: Keep this subtree clearly mobile-focused**

### Task 2: Port reusable mobile quality skills

**Files:**
- Create: `.aw_registry/mobile/core/quality/skills/test-scenarios/SKILL.md`
- Create: `.aw_registry/mobile/core/quality/skills/dummy-dataset/SKILL.md`
- Create: `.aw_registry/mobile/core/quality/skills/mobile-validation-checklist/SKILL.md`

- [ ] **Step 1: Port the reusable mobile quality content**
- [ ] **Step 2: Keep it complementary to `platform/sdet` instead of duplicative**
- [ ] **Step 3: Regenerate `.agents/skills`**

### Task 3: Add mobile quality references

**Files:**
- Create: `.aw_registry/mobile/core/quality/references/mobile-test-scenario-template.md`
- Create: `.aw_registry/mobile/core/quality/references/test-data-guidelines.md`
- Create: `.aw_registry/mobile/core/quality/references/mobile-quality-checklist.md`

- [ ] **Step 1: Create short execution-focused references**
- [ ] **Step 2: Link them from the mobile quality skills**
- [ ] **Step 3: Keep the language generic and app-team portable**

### Task 4: Update shared docs and verification

**Files:**
- Modify: `README.md`
- Modify: `content/agent-registry/_index.md`
- Modify: `scripts/generic-workspace.test.mjs`

- [ ] **Step 1: Document the restored `mobile/core/quality` subtree**
- [ ] **Step 2: Keep validation aligned with the new subtree**
- [ ] **Step 3: Run the full verification set**

Run:
```bash
node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
hugo --quiet
git diff --check
```

### Task 5: Commit

- [ ] **Step 1: Review the diff for product-specific QA assumptions**
- [ ] **Step 2: Commit**

```bash
git add .aw_registry/mobile/core/quality .aw_registry/registry.json .agents/skills README.md content/agent-registry/_index.md scripts/generic-workspace.test.mjs
git commit -m "feat: restore generic mobile quality registry subtree"
```
