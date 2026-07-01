# Phase 05 Platform SDET Implementation Plan

> **For agentic workers:** REQUIRED: Implement only the `platform/sdet` subtree in this phase. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore a generic testing and verification subtree under `.aw_registry/platform/sdet/` for test scenarios, quality gates, performance testing, end-to-end strategy, test data, and verification guidance.

**Architecture:** Preserve the `platform/sdet` subtree while translating org-specific quality governance into generic, reusable testing and quality patterns. Build on earlier core and review phases so testing integrates with the generic workspace validation model.

**Tech Stack:** Markdown skills and references, root registry metadata, generated `.agents/skills` mirror

---

### Task 1: Recreate the canonical subtree shape

**Files:**
- Create: `.aw_registry/platform/sdet/skills/`
- Create: `.aw_registry/platform/sdet/references/`
- Modify: `.aw_registry/registry.json`

- [ ] **Step 1: Create canonical directories**
- [ ] **Step 2: Register subtree entries**
- [ ] **Step 3: Keep the subtree generic and framework-flexible**

### Task 2: Port testing and quality skills

**Files:**
- Create: `.aw_registry/platform/sdet/skills/test-scenarios/SKILL.md`
- Create: `.aw_registry/platform/sdet/skills/quality-gates/SKILL.md`
- Create: `.aw_registry/platform/sdet/skills/performance-testing/SKILL.md`
- Create: `.aw_registry/platform/sdet/skills/testing-e2e/SKILL.md`
- Create: `.aw_registry/platform/sdet/skills/sdet-verification/SKILL.md`
- Create: `.aw_registry/platform/sdet/skills/test-management/SKILL.md`
- Create: `.aw_registry/platform/sdet/skills/test-data-annotations/SKILL.md`

- [ ] **Step 1: Port reusable test-scenario and quality-gate structures**
- [ ] **Step 2: Replace org-specific exception and escalation mechanics with generic governance guidance**
- [ ] **Step 3: Add missing industry-standard testing pyramid and reliability guidance**
- [ ] **Step 4: Regenerate `.agents/skills`**

### Task 3: Add testing references

**Files:**
- Create: `.aw_registry/platform/sdet/references/test-scenario-template.md`
- Create: `.aw_registry/platform/sdet/references/quality-gate-baseline.md`
- Create: `.aw_registry/platform/sdet/references/e2e-scope.md`
- Create: `.aw_registry/platform/sdet/references/test-data-guidelines.md`

- [ ] **Step 1: Keep references concise and execution-focused**
- [ ] **Step 2: Support both automated and manual verification paths**
- [ ] **Step 3: Link the references from the new SDET skills**

### Task 4: Update shared docs and verification

**Files:**
- Modify: `README.md`
- Modify: `content/agent-registry/_index.md`
- Modify: `scripts/generic-workspace.test.mjs`

- [ ] **Step 1: Document the restored `platform/sdet` subtree**
- [ ] **Step 2: Keep generic workspace validation aligned with the new subtree**
- [ ] **Step 3: Run the full verification set**

Run:
```bash
node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
hugo --quiet
git diff --check
```

### Task 5: Commit

- [ ] **Step 1: Review the diff for leaked org-specific governance terms**
- [ ] **Step 2: Commit**

```bash
git add .aw_registry/platform/sdet .aw_registry/registry.json .agents/skills README.md content/agent-registry/_index.md scripts/generic-workspace.test.mjs
git commit -m "feat: restore generic platform sdet registry subtree"
```
