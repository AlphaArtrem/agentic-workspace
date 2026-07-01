# Registry Restoration Roadmap Implementation Plan

> **For agentic workers:** REQUIRED: Execute exactly one phase file per chat. Do not mix subtree implementation across phases unless the active phase explicitly calls for a shared validation or mirror update. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore the legacy domain tree as a generic, decentralized agentic-engineering registry without reintroducing company-specific systems, private workflows, or proprietary naming.

**Architecture:** Preserve the major subtree layout under `.aw_registry/` and repopulate it in phases. Each phase ports one major subtree from backup source material into generic skills, references, and optional support artifacts while keeping `.agents/skills/` as a generated mirror and preserving shared validation in the root workspace.

**Tech Stack:** Markdown skills and references, Node.js sync/validation scripts, Hugo docs, generated `.agents/skills` mirror

---

### Task 1: Use this roadmap as the master contract

**Files:**
- Modify: `docs/superpowers/plans/2026-07-02-registry-restoration-roadmap.md`
- Read: `docs/superpowers/specs/2026-07-02-generic-skill-restoration-design.md`
- Read: `docs/superpowers/specs/2026-07-02-backup-registry-inventory.md`

- [ ] **Step 1: Confirm the operating rules before starting any phase**

Rules:
- Preserve the old major subtree layout under `.aw_registry/`
- Implement one phase per chat
- Treat backup material as source material, not copyable content
- Keep `.agents/skills/` generated from canonical registry content
- Maintain banned-token hygiene in every phase

- [ ] **Step 2: Use only the active phase file as the execution scope**

Expected: No future chat should attempt multiple major subtrees at once.

### Task 2: Phase order and boundaries

**Files:**
- Read: `docs/superpowers/plans/2026-07-02-phase-01-platform-core.md`
- Read: `docs/superpowers/plans/2026-07-02-phase-02-platform-services.md`
- Read: `docs/superpowers/plans/2026-07-02-phase-03-platform-design.md`
- Read: `docs/superpowers/plans/2026-07-02-phase-04-platform-review.md`
- Read: `docs/superpowers/plans/2026-07-02-phase-05-platform-sdet.md`
- Read: `docs/superpowers/plans/2026-07-02-phase-06-platform-frontend.md`
- Read: `docs/superpowers/plans/2026-07-02-phase-07-platform-data-common.md`
- Read: `docs/superpowers/plans/2026-07-02-phase-08-mobile-core-core.md`
- Read: `docs/superpowers/plans/2026-07-02-phase-09-mobile-core-flutter.md`
- Read: `docs/superpowers/plans/2026-07-02-phase-10-mobile-core-quality.md`
- Read: `docs/superpowers/plans/2026-07-02-phase-11-mobile-core-product-selective.md`

- [ ] **Step 1: Execute phases in this order unless a human explicitly reprioritizes**

1. platform/core
2. platform/services
3. platform/design
4. platform/review
5. platform/sdet
6. platform/frontend
7. platform/data/common
8. mobile/core/core
9. mobile/core/flutter
10. mobile/core/quality
11. mobile/core/product/selective

- [ ] **Step 2: Keep shared root files as cross-phase surfaces only**

Shared root surfaces:
- `.aw_registry/registry.json`
- `.agents/skills/`
- `scripts/sync-skills.mjs`
- `scripts/generic-workspace.test.mjs`
- shared docs under `README.md`, `AGENT.md`, `CLAUDE.md`, and `content/`

Expected: Shared root files may be updated in any phase, but only to support the active subtree.

### Task 3: Genericization rules for all phases

**Files:**
- Read: `docs/superpowers/specs/2026-07-02-generic-skill-restoration-design.md`

- [ ] **Step 1: Preserve reusable engineering patterns**

Keep patterns such as:
- design systems and tokens
- accessibility standards
- DTO validation and typed boundaries
- state management patterns
- model and serialization patterns
- service client abstractions
- structured logging
- multi-tenancy and trusted context
- rate limiting, retries, timeouts, and worker patterns
- testing, review, and release-readiness structures

- [ ] **Step 2: Replace centralized proprietary systems with generic abstractions**

Examples:
- centralized UI kit -> shared design system components
- org logger package -> structured logger abstraction
- org internal request wrapper -> internal service client abstraction
- org-specific tracker workflow -> generic task or release workflow template

- [ ] **Step 3: Exclude non-portable content**

Exclude:
- private URLs
- private org or team names
- product-specific assumptions
- private deployment/reporting flows
- vendor-managed stubs that add no reusable engineering guidance

### Task 4: Completion rules per phase

**Files:**
- Read: `scripts/generic-workspace.test.mjs`
- Read: `scripts/sync-skills.mjs`

- [ ] **Step 1: Require each phase to finish with a coherent subtree**

Each implemented subtree must:
- preserve the target path shape
- contain genericized canonical content
- update registry metadata if new skills or references are added
- regenerate `.agents/skills/` if mirror-visible skills changed
- document subtree usage if new tool-facing guidance was introduced

- [ ] **Step 2: Run the standard verification set at the end of each phase**

Run:
```bash
node scripts/sync-skills.mjs --check
node --test scripts/generic-workspace.test.mjs
hugo --quiet
git diff --check
```

Expected:
- all commands exit successfully
- no banned tokens re-enter the repo
- mirror and canonical skill trees remain synchronized

### Task 5: Future chat handoff

**Files:**
- Read: `docs/superpowers/plans/2026-07-02-phase-*.md`

- [ ] **Step 1: Start each future chat by naming the exact phase file**

Expected opener example:
`Execute docs/superpowers/plans/2026-07-02-phase-02-platform-services.md`

- [ ] **Step 2: Do not start implementation from this roadmap directly**

Expected: This file routes execution; the phase file defines the actual scope.
