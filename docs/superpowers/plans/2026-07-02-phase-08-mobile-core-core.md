# Phase 08 Mobile Core Core Implementation Plan

> **For agentic workers:** REQUIRED: Implement only the `mobile/core/core` subtree in this phase. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore a generic mobile shared-workflows subtree under `.aw_registry/mobile/core/core/` covering PR splitting, release notes, retrospectives, sprint planning, and other reusable delivery patterns.

**Architecture:** Preserve the `mobile/core/core` path shape while porting only the broadly reusable delivery and collaboration skills. Exclude tracker-specific or org-specific operational flows that do not generalize cleanly.

**Tech Stack:** Markdown skills and references, root registry metadata, generated `.agents/skills` mirror

---

### Task 1: Recreate the canonical subtree shape

**Files:**
- Create: `.aw_registry/mobile/core/core/skills/`
- Create: `.aw_registry/mobile/core/core/references/`
- Modify: `.aw_registry/registry.json`

- [ ] **Step 1: Create canonical directories**
- [ ] **Step 2: Register subtree entries**
- [ ] **Step 3: Keep this subtree focused on reusable mobile-adjacent workflows**

### Task 2: Port generic workflow skills

**Files:**
- Create: `.aw_registry/mobile/core/core/skills/large-pr-splitter/SKILL.md`
- Create: `.aw_registry/mobile/core/core/skills/stacked-pr/SKILL.md`
- Create: `.aw_registry/mobile/core/core/skills/release-notes/SKILL.md`
- Create: `.aw_registry/mobile/core/core/skills/retro/SKILL.md`
- Create: `.aw_registry/mobile/core/core/skills/sprint-plan/SKILL.md`
- Create: `.aw_registry/mobile/core/core/skills/summarize-meeting/SKILL.md`

- [ ] **Step 1: Port only reusable delivery and collaboration skills**
- [ ] **Step 2: Exclude tracker-bound or proprietary workflow variants**
- [ ] **Step 3: Keep these skills usable by mobile and non-mobile teams alike**
- [ ] **Step 4: Regenerate `.agents/skills`**

### Task 3: Add mobile-core shared references

**Files:**
- Create: `.aw_registry/mobile/core/core/references/release-notes-template.md`
- Create: `.aw_registry/mobile/core/core/references/retro-template.md`
- Create: `.aw_registry/mobile/core/core/references/sprint-planning-template.md`

- [ ] **Step 1: Add concise templates that support the new skills**
- [ ] **Step 2: Keep references generic and tool-neutral**
- [ ] **Step 3: Link references from the corresponding skills**

### Task 4: Update shared docs and verification

**Files:**
- Modify: `README.md`
- Modify: `content/agent-registry/_index.md`
- Modify: `scripts/generic-workspace.test.mjs`

- [ ] **Step 1: Document the restored `mobile/core/core` subtree**
- [ ] **Step 2: Keep the root documentation clear that this phase restores reusable workflow skills, not product strategy content**
- [ ] **Step 3: Run the full verification set**

Run:
```bash
node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
hugo --quiet
git diff --check
```

### Task 5: Commit

- [ ] **Step 1: Review the diff for tracker-specific or org-specific workflow language**
- [ ] **Step 2: Commit**

```bash
git add .aw_registry/mobile/core/core .aw_registry/registry.json .agents/skills README.md content/agent-registry/_index.md scripts/generic-workspace.test.mjs
git commit -m "feat: restore generic mobile core workflow registry subtree"
```
