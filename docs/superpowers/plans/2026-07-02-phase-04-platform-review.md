# Phase 04 Platform Review Implementation Plan

> **For agentic workers:** REQUIRED: Implement only the `platform/review` subtree in this phase. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore a specialized review subtree under `.aw_registry/platform/review/` for architecture, maintainability, reliability, security, performance, and merge-readiness review.

**Architecture:** Build a generic review subtree on top of the earlier core, services, and design phases. Preserve the `platform/review` shape but rewrite review logic into portable findings-oriented skills rather than org-specific reviewer orchestration.

**Tech Stack:** Markdown skills and references, root registry metadata, generated `.agents/skills` mirror

---

### Task 1: Recreate the canonical subtree shape

**Files:**
- Create: `.aw_registry/platform/review/skills/`
- Create: `.aw_registry/platform/review/references/`
- Modify: `.aw_registry/registry.json`

- [ ] **Step 1: Create canonical directories**
- [ ] **Step 2: Register subtree entries**
- [ ] **Step 3: Keep orchestration generic and human-readable**

### Task 2: Port review skills

**Files:**
- Create: `.aw_registry/platform/review/skills/architecture-review/SKILL.md`
- Create: `.aw_registry/platform/review/skills/maintainability-review/SKILL.md`
- Create: `.aw_registry/platform/review/skills/reliability-review/SKILL.md`
- Create: `.aw_registry/platform/review/skills/security-review/SKILL.md`
- Create: `.aw_registry/platform/review/skills/performance-review/SKILL.md`
- Create: `.aw_registry/platform/review/skills/pr-merge-readiness/SKILL.md`
- Create: `.aw_registry/platform/review/skills/security-finding-format/SKILL.md`

- [ ] **Step 1: Port reusable review heuristics into generic skills**
- [ ] **Step 2: Remove org-specific reviewer fleets, phase names, and policy ids**
- [ ] **Step 3: Keep severity, evidence, and readiness framing precise**
- [ ] **Step 4: Regenerate `.agents/skills`**

### Task 3: Add review references

**Files:**
- Create: `.aw_registry/platform/review/references/findings-severity.md`
- Create: `.aw_registry/platform/review/references/review-evidence.md`
- Create: `.aw_registry/platform/review/references/reliability-checklist.md`
- Create: `.aw_registry/platform/review/references/merge-readiness-checklist.md`

- [ ] **Step 1: Keep references focused on review evidence and severity**
- [ ] **Step 2: Align terminology with the generic workspace review model**
- [ ] **Step 3: Link references from the review skills**

### Task 4: Update shared docs and verification

**Files:**
- Modify: `README.md`
- Modify: `content/agent-registry/_index.md`
- Modify: `scripts/generic-workspace.test.mjs`

- [ ] **Step 1: Document the restored `platform/review` subtree**
- [ ] **Step 2: Verify review docs do not reintroduce proprietary policy language**
- [ ] **Step 3: Run the full verification set**

Run:
```bash
node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
hugo --quiet
git diff --check
```

### Task 5: Commit

- [ ] **Step 1: Review the diff for leaked policy ids, reviewer names, or internal process language**
- [ ] **Step 2: Commit**

```bash
git add .aw_registry/platform/review .aw_registry/registry.json .agents/skills README.md content/agent-registry/_index.md scripts/generic-workspace.test.mjs
git commit -m "feat: restore generic platform review registry subtree"
```
