# Phase 09 Mobile Core Flutter Implementation Plan

> **For agentic workers:** REQUIRED: Implement only the `mobile/core/flutter` subtree in this phase. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore a generic Flutter and mobile-app-engineering subtree under `.aw_registry/mobile/core/flutter/` covering state management, model patterns, service layers, navigation, testing, accessibility, and shared design-system usage.

**Architecture:** Preserve the `mobile/core/flutter` path shape while porting the broadly reusable engineering patterns inside it. Replace centralized UI system rules with generic shared design-system language and keep framework-specific advice limited to Flutter-relevant patterns that remain industry-standard.

**Tech Stack:** Markdown skills and references, root registry metadata, generated `.agents/skills` mirror

---

### Task 1: Recreate the canonical subtree shape

**Files:**
- Create: `.aw_registry/mobile/core/flutter/skills/`
- Create: `.aw_registry/mobile/core/flutter/references/`
- Modify: `.aw_registry/registry.json`

- [ ] **Step 1: Create canonical directories**
- [ ] **Step 2: Register subtree entries**
- [ ] **Step 3: Keep the phase focused on reusable Flutter patterns**

### Task 2: Port generic Flutter engineering skills

**Files:**
- Create: `.aw_registry/mobile/core/flutter/skills/state-management-patterns/SKILL.md`
- Create: `.aw_registry/mobile/core/flutter/skills/model-pattern/SKILL.md`
- Create: `.aw_registry/mobile/core/flutter/skills/network-service-pattern/SKILL.md`
- Create: `.aw_registry/mobile/core/flutter/skills/navigation-args-pattern/SKILL.md`
- Create: `.aw_registry/mobile/core/flutter/skills/store-integration/SKILL.md`
- Create: `.aw_registry/mobile/core/flutter/skills/flutter-unit-tests/SKILL.md`
- Create: `.aw_registry/mobile/core/flutter/skills/flutter-integration-tests/SKILL.md`
- Create: `.aw_registry/mobile/core/flutter/skills/semantics-audit/SKILL.md`
- Create: `.aw_registry/mobile/core/flutter/skills/design-system-ui/SKILL.md`

- [ ] **Step 1: Port reusable state, model, networking, navigation, testing, and accessibility patterns**
- [ ] **Step 2: Preserve useful framework-specific patterns such as observable state and generated models where they remain broadly valid**
- [ ] **Step 3: Replace centralized UI kit references with generic shared design-system component language**
- [ ] **Step 4: Add missing industry-standard mobile accessibility and architecture guidance**
- [ ] **Step 5: Regenerate `.agents/skills`**

### Task 3: Add Flutter references

**Files:**
- Create: `.aw_registry/mobile/core/flutter/references/state-management-basics.md`
- Create: `.aw_registry/mobile/core/flutter/references/model-serialization-basics.md`
- Create: `.aw_registry/mobile/core/flutter/references/network-client-pattern.md`
- Create: `.aw_registry/mobile/core/flutter/references/mobile-design-system.md`
- Create: `.aw_registry/mobile/core/flutter/references/mobile-testing-baseline.md`

- [ ] **Step 1: Keep references practical and Flutter-relevant**
- [ ] **Step 2: Prefer framework documentation-aligned guidance over local convention alone**
- [ ] **Step 3: Link references from the corresponding Flutter skills**

### Task 4: Update shared docs and verification

**Files:**
- Modify: `README.md`
- Modify: `content/agent-registry/_index.md`
- Modify: `content/tooling/_index.md`
- Modify: `scripts/generic-workspace.test.mjs`

- [ ] **Step 1: Document the restored `mobile/core/flutter` subtree**
- [ ] **Step 2: Keep tool-facing docs generic while acknowledging Flutter-specific usage**
- [ ] **Step 3: Run the full verification set**

Run:
```bash
node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
hugo --quiet
git diff --check
```

### Task 5: Commit

- [ ] **Step 1: Review the diff for leaked proprietary component-system names or private package references**
- [ ] **Step 2: Commit**

```bash
git add .aw_registry/mobile/core/flutter .aw_registry/registry.json .agents/skills README.md content/agent-registry/_index.md content/tooling/_index.md scripts/generic-workspace.test.mjs
git commit -m "feat: restore generic mobile flutter registry subtree"
```
