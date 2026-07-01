# Generic Skill Restoration Implementation Plan

> **For agentic workers:** REQUIRED: Use canonical skills under `.aw_registry/workspace/skills/` as the source of truth. Keep `.agents/skills/` generated from canonical content.

**Goal:** Restore a minimal, high-value generic skill catalog and tool-native mirror without reintroducing company-specific content.

**Architecture:** Canonical skill content lives in `.aw_registry/workspace/skills`. Registry metadata advertises those skills. A sync script generates `.agents/skills` for tool-native discovery. Validation enforces skill count, metadata, mirror consistency, and banned-token hygiene.

**Tech Stack:** Markdown, Node.js test runner, Hugo, simple Node sync script

---

### Task 1: Expand validation to define the target behavior

**Files:**
- Modify: `scripts/generic-workspace.test.mjs`

- [ ] Add failing checks for canonical skill presence, minimum count, required frontmatter, banned-token scanning within skills, and generated mirror consistency.
- [ ] Run `node --test scripts/generic-workspace.test.mjs`.
- [ ] Confirm the new checks fail before implementation because the skill catalog and mirror do not exist yet.

### Task 2: Add canonical generic skills

**Files:**
- Create: `.aw_registry/workspace/skills/*/SKILL.md`
- Modify: `.aw_registry/registry.json`

- [ ] Create the first-pass generic skill set using rewritten content only.
- [ ] Keep every skill concise, tool-agnostic, and project-neutral.
- [ ] Register each skill in `.aw_registry/registry.json`.

### Task 3: Add mirror generation

**Files:**
- Create: `scripts/sync-skills.mjs`
- Create: `.agents/skills/*/SKILL.md`

- [ ] Implement a deterministic sync script that mirrors canonical skills into `.agents/skills`.
- [ ] Generate the mirror tree from canonical skills.
- [ ] Ensure the generated content exactly matches canonical source bodies.

### Task 4: Update docs

**Files:**
- Modify: `README.md`
- Modify: `AGENT.md`
- Modify: `CLAUDE.md`
- Modify: `content/agent-registry/_index.md`
- Create: `content/tooling/_index.md`

- [ ] Document the skill catalog and structure.
- [ ] Explain how Codex, Claude Code, and Cursor can consume the skills.
- [ ] Document the sync command and the canonical source policy.

### Task 5: Verify and commit

**Files:**
- Verify all changed files

- [ ] Run `node --test scripts/generic-workspace.test.mjs`.
- [ ] Run `node scripts/sync-skills.mjs --check` if implemented with a check mode.
- [ ] Run `hugo --quiet`.
- [ ] Run `git diff --check`.
- [ ] Review for banned company/internal tokens.
- [ ] Commit with a clear message.
