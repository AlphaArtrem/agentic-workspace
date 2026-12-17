---
title: Architecture
description: How canonical sources flow through the sync scripts into generated files, user-level links, and the docs site.
sidebar_position: 2
---

# Architecture

Everything an agent reads is generated from a small set of canonical sources. You edit the sources; scripts produce the rest.

## Hand off by reference

Sessions, agents, apps and models on one project share `.aw/memory/`, so work moves between them by id, not by pasted text: the sender writes the brief with `aw-memory thread note <id>` (or `handoff`, `record`) and sends `aw-memory resume <id>`; the receiver answers with a `thread note` and a one-line reply. This is a universal rule in `global.md` (one line, under the 4,300-byte cap) with the steps in the `aw-workspace-subagent-orchestration` skill. Secrets never go into notes.

## The flow

```mermaid
flowchart TB
  registry["registry.json + skill and reference files"]
  instructions["instructions/agent-workspace.md"]
  manifest["rule-manifest.json"]

  registry --> syncSkills["sync-skills.mjs"]
  instructions --> syncInstr["sync-instructions.mjs"]
  manifest --> syncInstr
  manifest --> syncRules["sync-rules.mjs"]
  registry --> syncDocs["sync-docs.mjs"]
  manifest --> syncDocs

  syncSkills --> mirror[".agents/skills + .agents/references"]
  syncInstr --> instrFiles["AGENTS.md, CLAUDE.md, AGENT.md, Cursor rule"]
  syncRules --> digest[".aw_rules/AGENTS.md (committed)"]
  syncDocs --> catalog["Docs catalog pages"]

  mirror -- "installer links / skills.json" --> homeSkills["~/.agents, ~/.claude, ~/.cursor, ~/.gemini/config"]
  instrFiles -- "installer links" --> homeInstr["~/.claude/CLAUDE.md, ~/.codex/AGENTS.md, ~/.gemini/config/AGENTS.md"]
```

The top row is canonical and committed (under `.aw_registry/` and `.aw_rules/`). Everything below the scripts is generated; only `.aw_rules/AGENTS.md` is committed. The last row is symbolic links in your home directory. The rules and instruction scripts also read the registry, to resolve the reference names that rules point at.

## The pieces

Each script, what it reads, and what it writes:

- **`scripts/sync-skills.mjs`** reads `.aw_registry/registry.json` and the files it lists, and writes `.agents/skills/<aw-slug>/SKILL.md`, `.agents/skills/README.md`, and `.agents/references/*.md`. Not committed. Check: `node scripts/sync-skills.mjs --check`.
- **`scripts/sync-instructions.mjs`** reads `.aw_registry/workspace/instructions/agent-workspace.md`, `global.md`, and the rule manifest, and writes `AGENTS.md`, `CLAUDE.md`, `AGENT.md`, `.cursor/rules/agentic-workspace.mdc`, `.agents/global/{CLAUDE,AGENTS,GEMINI}.md`, `.agents/rules/`, `.agents/antigravity-rules/`, `.agents/agents/`, `.agents/claude-agents/`, `.agents/codex-agents/`, `.agents/copilot-agents/`, `.agents/cursor-agents/`, `.agents/opencode-agents/`, `.agents/copilot-instructions/`, and `.agents/rules-compact.json`. Agent `tier:` values become each app's model through `scripts/lib/model-tiers.mjs`. Not committed. Check: `node scripts/sync-instructions.mjs --check`.
- **`scripts/sync-rules.mjs`** reads `.aw_rules/rule-manifest.json` and writes `.aw_rules/AGENTS.md`. Committed. Check: `node scripts/sync-rules.mjs --check`.
- **`scripts/sync-docs.mjs`** reads the registry, the rule manifest, the memory CLI usage, and the memory MCP tool definitions, and writes `website/docs/catalog/`, `website/docs/reference/generated/`, and `website/generated/edit-sources.json`. Not committed. Check: `node scripts/sync-docs.mjs --check`.

Some details worth knowing:

- **The instruction files are one text with four headers.** `sync-instructions.mjs` appends the compiled rules digest to the canonical instructions and writes the same body to `AGENTS.md`, `CLAUDE.md`, and `AGENT.md`; the Cursor rule adds front matter with `alwaysApply: true`. The script refuses to run if the compiled rules digest grows beyond 8 KiB, which keeps the always-loaded context small.
- **Rules reach agents without a lookup.** Because the digest is inside the instruction files, an agent that loads its instructions already has the rules. See [Rules system](./rules-system.md).
- **The mirror renames skills.** Canonical skills are named `<domain>:<slug>`; mirror folders are named `aw-<category>-<slug>`, and the mirror rewrites each skill's `name:` and its links to other skills and references to match. See [Skills and naming](./skills-and-naming.md).
- **References are flattened.** `.agents/references/` holds every reference in one flat folder (a reference is renamed after its path only when two references share a file name), which is why skill links read `../../references/<name>.md`, and why the installer links a `references` folder next to every `skills` folder.
- **The installer is a thin wrapper.** `scripts/install-aw-unix.sh` and `scripts/install-aw-windows.ps1` run `sync-rules`, `sync-instructions`, and `sync-skills`, then create the user-level links, role files, skill manifests, and hooks across Claude Code, Codex, Antigravity, and Cursor. See [Install](../getting-started/install.mdx).
- **The docs catalog is another generated view.** `sync-docs.mjs` builds one page per skill and reference, category and phase pages, and the rules, memory CLI, and MCP tool reference pages. `npm --prefix website run start` and `run build` run it first.

## Why generate instead of commit

- **One edit, every tool.** A skill fix lands in Claude Code, Codex, Antigravity, Cursor, and the docs site at once.
- **No drift.** The `--check` modes run in the pre-commit hook and CI, so a stale skill mirror, rules digest, or docs catalog fails the check instead of quietly misleading an agent.
- **Small diffs.** Pull requests change canonical files (plus the small committed rules digest); reviewers do not read generated copies.

The cost is one step after every clone or pull: run the installer or the sync scripts. See [Update](../getting-started/update.md).

## Where project memory fits

Project memory is separate from this flow. It lives inside each consuming project under `.aw/memory/` and is driven by `scripts/aw-memory.mjs` (CLI) and `scripts/aw-memory-mcp.mjs` (optional MCP server) from this workspace. The installer does not set it up. See [Project Memory](../project-memory/index.md).
