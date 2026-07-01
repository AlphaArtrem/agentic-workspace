# Phase 03 Platform Design Implementation Plan

> **For agentic workers:** REQUIRED: Implement only the `platform/design` subtree in this phase. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore a generic design-system subtree under `.aw_registry/platform/design/` covering tokens, shared components, accessibility, responsive patterns, implementation-from-design, and design review.

**Architecture:** Replace legacy centralized UI-kit assumptions with a generic design-system model. Preserve the `platform/design` path shape while repopulating it with transferable skills and references for web and app teams.

**Tech Stack:** Markdown skills and references, root registry metadata, generated `.agents/skills` mirror

---

### Task 1: Recreate the canonical subtree shape

**Files:**
- Create: `.aw_registry/platform/design/skills/`
- Create: `.aw_registry/platform/design/references/`
- Modify: `.aw_registry/registry.json`

- [ ] **Step 1: Create canonical directories**
- [ ] **Step 2: Register subtree entries**
- [ ] **Step 3: Keep this subtree focused on generic design-system practice**

### Task 2: Port generic design-system skills

**Files:**
- Create: `.aw_registry/platform/design/skills/system/SKILL.md`
- Create: `.aw_registry/platform/design/skills/review/SKILL.md`
- Create: `.aw_registry/platform/design/skills/branding/SKILL.md`
- Create: `.aw_registry/platform/design/skills/figma-implement/SKILL.md`
- Create: `.aw_registry/platform/design/skills/pixel-fidelity-review/SKILL.md`

- [ ] **Step 1: Port reusable design-system and accessibility guidance**
- [ ] **Step 2: Replace centralized component-library rules with generic shared UI kit guidance**
- [ ] **Step 3: Add missing industry-standard references for tokens, WCAG, responsive systems, and implementation review**
- [ ] **Step 4: Regenerate `.agents/skills`**

### Task 3: Add design references

**Files:**
- Create: `.aw_registry/platform/design/references/design-tokens.md`
- Create: `.aw_registry/platform/design/references/component-inventory.md`
- Create: `.aw_registry/platform/design/references/accessibility-baseline.md`
- Create: `.aw_registry/platform/design/references/responsive-patterns.md`
- Create: `.aw_registry/platform/design/references/design-review-rubric.md`

- [ ] **Step 1: Keep references generic and reusable across frameworks**
- [ ] **Step 2: Include token, component, accessibility, and review guidance**
- [ ] **Step 3: Link references from the relevant design skills**

### Task 4: Update shared docs and verification

**Files:**
- Modify: `README.md`
- Modify: `content/agent-registry/_index.md`
- Modify: `content/tooling/_index.md`
- Modify: `scripts/generic-workspace.test.mjs`

- [ ] **Step 1: Document the restored `platform/design` subtree**
- [ ] **Step 2: Keep root docs neutral and vendor-free**
- [ ] **Step 3: Run the full verification set**

Run:
```bash
node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
hugo --quiet
git diff --check
```

### Task 5: Commit

- [ ] **Step 1: Review the diff for legacy UI-kit names or non-generic token language**
- [ ] **Step 2: Commit**

```bash
git add .aw_registry/platform/design .aw_registry/registry.json .agents/skills README.md content/agent-registry/_index.md content/tooling/_index.md scripts/generic-workspace.test.mjs
git commit -m "feat: restore generic platform design registry subtree"
```
