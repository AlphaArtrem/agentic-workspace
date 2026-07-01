# Phase 07 Platform Data Common Implementation Plan

> **For agentic workers:** REQUIRED: Implement only the generic and common parts of the `platform/data` subtree in this phase. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore a generic data-engineering subtree under `.aw_registry/platform/data/` limited to reusable common patterns such as modeling, query hygiene, indexing awareness, migration planning, and data performance.

**Architecture:** Preserve the `platform/data` path shape but only repopulate the common, portable portions in this phase. Skip vendor-managed, narrowly product-coupled, or one-database-only material unless it can be rewritten into broadly useful guidance.

**Tech Stack:** Markdown skills and references, root registry metadata, generated `.agents/skills` mirror

---

### Task 1: Recreate the canonical subtree shape

**Files:**
- Create: `.aw_registry/platform/data/skills/common/`
- Create: `.aw_registry/platform/data/references/`
- Modify: `.aw_registry/registry.json`

- [ ] **Step 1: Create canonical common data directories**
- [ ] **Step 2: Register subtree entries**
- [ ] **Step 3: Limit scope to reusable common patterns**

### Task 2: Port generic data skills

**Files:**
- Create: `.aw_registry/platform/data/skills/common/modeling/SKILL.md`
- Create: `.aw_registry/platform/data/skills/common/query-hygiene/SKILL.md`
- Create: `.aw_registry/platform/data/skills/common/indexing-basics/SKILL.md`
- Create: `.aw_registry/platform/data/skills/common/data-migration-planning/SKILL.md`
- Create: `.aw_registry/platform/data/skills/common/data-performance-review/SKILL.md`

- [ ] **Step 1: Port only portable modeling, query, indexing, and migration patterns**
- [ ] **Step 2: Remove database-vendor lock-in where possible**
- [ ] **Step 3: Add missing industry-standard guidance for schema evolution, backfills, and query performance**
- [ ] **Step 4: Regenerate `.agents/skills`**

### Task 3: Add data references

**Files:**
- Create: `.aw_registry/platform/data/references/modeling-checklist.md`
- Create: `.aw_registry/platform/data/references/query-review-checklist.md`
- Create: `.aw_registry/platform/data/references/migration-safety.md`
- Create: `.aw_registry/platform/data/references/data-performance-baseline.md`

- [ ] **Step 1: Keep references generic and datastore-neutral**
- [ ] **Step 2: Support relational, document, and search-backed systems where feasible**
- [ ] **Step 3: Link references from the common data skills**

### Task 4: Update shared docs and verification

**Files:**
- Modify: `README.md`
- Modify: `content/agent-registry/_index.md`
- Modify: `scripts/generic-workspace.test.mjs`

- [ ] **Step 1: Document the restored generic portion of `platform/data`**
- [ ] **Step 2: Ensure the docs clearly note that only portable common patterns were restored in this phase**
- [ ] **Step 3: Run the full verification set**

Run:
```bash
node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
hugo --quiet
git diff --check
```

### Task 5: Commit

- [ ] **Step 1: Review the diff for vendor-locked or product-specific language**
- [ ] **Step 2: Commit**

```bash
git add .aw_registry/platform/data .aw_registry/registry.json .agents/skills README.md content/agent-registry/_index.md scripts/generic-workspace.test.mjs
git commit -m "feat: restore generic platform data common registry subtree"
```
