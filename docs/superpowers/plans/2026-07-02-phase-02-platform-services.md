# Phase 02 Platform Services Implementation Plan

> **For agentic workers:** REQUIRED: Implement only the `platform/services` subtree in this phase. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore a generic backend and service-engineering subtree under `.aw_registry/platform/services/` covering service architecture, multi-tenancy, service communication, logging, worker patterns, and related backend standards.

**Architecture:** Preserve the `platform/services` subtree and repopulate it with generic service-engineering skills and references. Replace organization-specific package names with neutral abstractions while keeping strong industry-standard backend guidance.

**Tech Stack:** Markdown skills and references, root registry metadata, generated `.agents/skills` mirror

---

### Task 1: Recreate the canonical subtree shape

**Files:**
- Create: `.aw_registry/platform/services/skills/`
- Create: `.aw_registry/platform/services/references/`
- Modify: `.aw_registry/registry.json`

- [ ] **Step 1: Create canonical subtree directories**
- [ ] **Step 2: Register subtree entries**
- [ ] **Step 3: Preserve service-focused path structure**

### Task 2: Port generic backend service skills

**Files:**
- Create: `.aw_registry/platform/services/skills/development/SKILL.md`
- Create: `.aw_registry/platform/services/skills/multi-tenancy/SKILL.md`
- Create: `.aw_registry/platform/services/skills/inter-service-communication/SKILL.md`
- Create: `.aw_registry/platform/services/skills/structured-logging/SKILL.md`
- Create: `.aw_registry/platform/services/skills/rate-limiting/SKILL.md`
- Create: `.aw_registry/platform/services/skills/worker-patterns/SKILL.md`
- Create: `.aw_registry/platform/services/skills/authentication-authorization/SKILL.md`
- Create: `.aw_registry/platform/services/skills/circuit-breaker/SKILL.md`
- Create: `.aw_registry/platform/services/skills/api-design/SKILL.md`

- [ ] **Step 1: Write or update failing validation only if new subtree rules need test coverage**
- [ ] **Step 2: Port service patterns using generic technology framing**
- [ ] **Step 3: Add missing industry-standard guidance for auth, resilience, logging, rate limiting, and tenant isolation**
- [ ] **Step 4: Regenerate the `.agents/skills` mirror**

### Task 3: Add service references

**Files:**
- Create: `.aw_registry/platform/services/references/service-module-structure.md`
- Create: `.aw_registry/platform/services/references/tenant-context.md`
- Create: `.aw_registry/platform/services/references/internal-client-pattern.md`
- Create: `.aw_registry/platform/services/references/logging-and-observability.md`
- Create: `.aw_registry/platform/services/references/reliability-basics.md`

- [ ] **Step 1: Keep references practical and framework-neutral where possible**
- [ ] **Step 2: Prefer patterns that fit Node, TypeScript, Java, Go, and similar service stacks**
- [ ] **Step 3: Link each reference from at least one service skill**

### Task 4: Update shared docs and verification

**Files:**
- Modify: `README.md`
- Modify: `content/agent-registry/_index.md`
- Modify: `scripts/generic-workspace.test.mjs`

- [ ] **Step 1: Document the restored `platform/services` subtree**
- [ ] **Step 2: Extend validation only as needed for this subtree**
- [ ] **Step 3: Run the full verification set**

Run:
```bash
node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
hugo --quiet
git diff --check
```

### Task 5: Commit

- [ ] **Step 1: Review the diff for proprietary package names or leaked assumptions**
- [ ] **Step 2: Commit**

```bash
git add .aw_registry/platform/services .aw_registry/registry.json .agents/skills README.md content/agent-registry/_index.md scripts/generic-workspace.test.mjs
git commit -m "feat: restore generic platform services registry subtree"
```
