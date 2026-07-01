# Phase 01 Platform Core Implementation Plan

> **For agentic workers:** REQUIRED: Implement only the `platform/core` subtree in this phase. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore the generic shared core subtree under `.aw_registry/platform/core/` so later phases can build on common planning, decomposition, incident, rule-authoring, and architecture patterns.

**Architecture:** Port the reusable parts of legacy core workflows into generic canonical skills and references under `.aw_registry/platform/core/`. Keep company-neutral workflow guidance in this subtree and use `.aw_registry/workspace/` only for protocol-level cross-cutting material.

**Tech Stack:** Markdown skills and references, root registry metadata, generated `.agents/skills` mirror

---

### Task 1: Recreate the canonical subtree shape

**Files:**
- Create: `.aw_registry/platform/core/skills/`
- Create: `.aw_registry/platform/core/references/`
- Modify: `.aw_registry/registry.json`

- [ ] **Step 1: Create the canonical subtree directories**
- [ ] **Step 2: Register the subtree entries in `.aw_registry/registry.json`**
- [ ] **Step 3: Keep names generic and product-neutral**

### Task 2: Port the shared core skills

**Files:**
- Create: `.aw_registry/platform/core/skills/architecture-design/SKILL.md`
- Create: `.aw_registry/platform/core/skills/spec-writing/SKILL.md`
- Create: `.aw_registry/platform/core/skills/incremental-delivery/SKILL.md`
- Create: `.aw_registry/platform/core/skills/large-pr-splitter/SKILL.md`
- Create: `.aw_registry/platform/core/skills/stacked-pr/SKILL.md`
- Create: `.aw_registry/platform/core/skills/incident-report/SKILL.md`
- Create: `.aw_registry/platform/core/skills/aw-rules/SKILL.md`
- Create: `.aw_registry/platform/core/skills/skills-developer/SKILL.md`

- [ ] **Step 1: Write failing validation expectations for new canonical skills if root validation needs expansion**
- [ ] **Step 2: Port reusable planning, decomposition, incident, and rule-authoring guidance into generic skills**
- [ ] **Step 3: Replace proprietary workflow assumptions with generic engineering abstractions**
- [ ] **Step 4: Run mirror generation and verify the new skills appear in `.agents/skills/` if applicable**

### Task 3: Add core reference material

**Files:**
- Create: `.aw_registry/platform/core/references/plan-templates.md`
- Create: `.aw_registry/platform/core/references/task-sizing.md`
- Create: `.aw_registry/platform/core/references/incident-template.md`
- Create: `.aw_registry/platform/core/references/rule-writing-guidelines.md`

- [ ] **Step 1: Extract concise reusable references from legacy core material**
- [ ] **Step 2: Keep references short and directly supportive of the new skills**
- [ ] **Step 3: Link references from the corresponding core skills**

### Task 4: Update shared docs and verification

**Files:**
- Modify: `README.md`
- Modify: `content/agent-registry/_index.md`
- Modify: `scripts/generic-workspace.test.mjs`
- Modify: `scripts/sync-skills.mjs`

- [ ] **Step 1: Document the restored `platform/core` subtree**
- [ ] **Step 2: Extend validation only as needed for the new subtree paths**
- [ ] **Step 3: Run the full verification set**

Run:
```bash
node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
hugo --quiet
git diff --check
```

### Task 5: Commit

**Files:**
- Verify all phase changes

- [ ] **Step 1: Review the diff for banned terms and proprietary assumptions**
- [ ] **Step 2: Commit**

```bash
git add .aw_registry/platform/core .aw_registry/registry.json .agents/skills README.md content/agent-registry/_index.md scripts/generic-workspace.test.mjs scripts/sync-skills.mjs
git commit -m "feat: restore generic platform core registry subtree"
```
