# Ponytail Default Integration Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a repo-default Ponytail simplification policy to the workspace and reusable rule layer while keeping the detailed ladder in one shared reference.

**Architecture:** Update the two default instruction entrypoints, add a single shared universal-domain reference for the full Ponytail ladder, and register the reusable rule in the manifest. Keep domain-specific rules intact so simplification stays a default lens rather than a replacement for safety or specialization.

**Tech Stack:** Markdown, JSON, Hugo docs, existing workspace rule structure

---

### Task 1: Add The Shared Ponytail Reference

**Files:**
- Create: `.aw_rules/domains/universal/references/ponytail-simplification-ladder.md`

- [ ] **Step 1: Write the reference content**

Document:
- the simplification ladder
- examples of acceptable simplification
- explicit hard boundaries
- how the ladder interacts with existing AW rules

- [ ] **Step 2: Review for duplication and drift**

Check that the reference does not restate unrelated domain rules and does not contradict the existing clarity, testing, or security guidance.

- [ ] **Step 3: Commit**

```bash
git add .aw_rules/domains/universal/references/ponytail-simplification-ladder.md
git commit -m "docs: add ponytail simplification ladder reference"
```

### Task 2: Add Repo-Level And Reusable Defaults

**Files:**
- Modify: `AGENT.md`
- Modify: `.aw_rules/AGENTS.md`

- [ ] **Step 1: Update the repo-level default**

Add a concise Ponytail-default section in `AGENT.md` that:
- tells agents to prefer the simplest correct implementation
- points to the shared reference for the full ladder
- names the key safety boundaries in short form

- [ ] **Step 2: Update the reusable default**

Add a matching reusable section in `.aw_rules/AGENTS.md` with downstream-facing phrasing and a link to the shared reference.

- [ ] **Step 3: Review for overlap**

Ensure the new sections complement rather than replace existing clarity, DRY, SRP, testing, and validation rules.

- [ ] **Step 4: Commit**

```bash
git add AGENT.md .aw_rules/AGENTS.md
git commit -m "docs: add ponytail defaults to agent instructions"
```

### Task 3: Register And Document The Reusable Rule

**Files:**
- Modify: `.aw_rules/README.md`
- Modify: `.aw_rules/rule-manifest.json`

- [ ] **Step 1: Add a manifest entry**

Add a `SHOULD`-level universal rule describing the Ponytail simplification default.

- [ ] **Step 2: Update rule-loading docs**

Adjust `.aw_rules/README.md` so the new simplification reference is discoverable from the existing loading model.

- [ ] **Step 3: Review JSON and wording**

Validate that the manifest remains well-formed JSON and the README language stays project-agnostic.

- [ ] **Step 4: Commit**

```bash
git add .aw_rules/README.md .aw_rules/rule-manifest.json
git commit -m "docs: register ponytail simplification guidance"
```

### Task 4: Validate The Workspace

**Files:**
- Test: `scripts/generic-workspace.test.mjs`

- [ ] **Step 1: Run repo validation**

Run:

```bash
node --test scripts/generic-workspace.test.mjs
hugo --quiet
git diff --check
node scripts/sync-skills.mjs --check
```

Expected:
- tests pass
- Hugo build passes
- no diff formatting errors
- no skill mirror drift

- [ ] **Step 2: Inspect the final diff**

Confirm the change only touches docs and rules, with no unintended canonical-skill or generated-mirror edits.

- [ ] **Step 3: Commit**

```bash
git add AGENT.md .aw_rules/AGENTS.md .aw_rules/README.md .aw_rules/rule-manifest.json .aw_rules/domains/universal/references/ponytail-simplification-ladder.md
git commit -m "feat: add ponytail default simplification guidance"
```
