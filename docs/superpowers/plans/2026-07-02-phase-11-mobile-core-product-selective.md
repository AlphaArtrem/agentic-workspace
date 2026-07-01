# Phase 11 Mobile Core Product Selective Implementation Plan

> **For agentic workers:** REQUIRED: Implement only the selective reusable portion of the `mobile/core/product` subtree in this phase. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore only the engineering-adjacent, reusable subset of the `mobile/core/product` subtree under `.aw_registry/mobile/core/product/`, such as PRD, user-story, assumption, and testable feature-planning support.

**Architecture:** Preserve the `mobile/core/product` path shape but restore only the subset that directly supports engineering discovery and planning. Do not rebuild the broad strategy-library surface unless a future human explicitly asks for it.

**Tech Stack:** Markdown skills and references, root registry metadata, generated `.agents/skills` mirror

---

### Task 1: Recreate the canonical subtree shape

**Files:**
- Create: `.aw_registry/mobile/core/product/skills/`
- Create: `.aw_registry/mobile/core/product/references/`
- Modify: `.aw_registry/registry.json`

- [ ] **Step 1: Create canonical directories**
- [ ] **Step 2: Register subtree entries**
- [ ] **Step 3: Limit scope to engineering-adjacent planning content**

### Task 2: Port only the selective reusable product skills

**Files:**
- Create: `.aw_registry/mobile/core/product/skills/create-prd/SKILL.md`
- Create: `.aw_registry/mobile/core/product/skills/user-stories/SKILL.md`
- Create: `.aw_registry/mobile/core/product/skills/identify-assumptions/SKILL.md`
- Create: `.aw_registry/mobile/core/product/skills/prioritize-features/SKILL.md`
- Create: `.aw_registry/mobile/core/product/skills/pre-mortem/SKILL.md`

- [ ] **Step 1: Port only the subset that improves engineering planning and scoping**
- [ ] **Step 2: Exclude broad market-strategy libraries, growth frameworks, and business analysis content unless it is directly execution-relevant**
- [ ] **Step 3: Keep the skills concise and grounded in buildable outcomes**
- [ ] **Step 4: Regenerate `.agents/skills`**

### Task 3: Add selective product references

**Files:**
- Create: `.aw_registry/mobile/core/product/references/prd-template.md`
- Create: `.aw_registry/mobile/core/product/references/user-story-template.md`
- Create: `.aw_registry/mobile/core/product/references/assumption-mapping.md`
- Create: `.aw_registry/mobile/core/product/references/pre-mortem-template.md`

- [ ] **Step 1: Keep references narrowly supportive of engineering planning**
- [ ] **Step 2: Avoid turning this subtree into a general business-strategy library**
- [ ] **Step 3: Link references from the product-selective skills**

### Task 4: Update shared docs and verification

**Files:**
- Modify: `README.md`
- Modify: `content/agent-registry/_index.md`
- Modify: `scripts/generic-workspace.test.mjs`

- [ ] **Step 1: Document the restored selective `mobile/core/product` subtree**
- [ ] **Step 2: Make the docs explicit that this phase is intentionally selective**
- [ ] **Step 3: Run the full verification set**

Run:
```bash
node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
hugo --quiet
git diff --check
```

### Task 5: Commit

- [ ] **Step 1: Review the diff for strategy-only or organization-specific content that should remain excluded**
- [ ] **Step 2: Commit**

```bash
git add .aw_registry/mobile/core/product .aw_registry/registry.json .agents/skills README.md content/agent-registry/_index.md scripts/generic-workspace.test.mjs
git commit -m "feat: restore selective generic mobile product registry subtree"
```
