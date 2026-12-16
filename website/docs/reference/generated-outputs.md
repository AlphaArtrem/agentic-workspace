---
title: Generated outputs
description: Every file the workspace generates, with its source, the script that writes it, whether it is committed, and the command that checks it.
keywords: [generated files, gitignore, sync-skills, sync-rules, sync-instructions, sync-docs, check, mirror, AGENTS.md, CLAUDE.md]
---

# Generated outputs

Generated files are never edited by hand. Change the source, rerun the generator, and let the check command confirm the result. Most generated files are gitignored, so a fresh clone does not have them until the installer or the generator runs.

## Outputs

Outputs are grouped by the command that writes them.

### `node scripts/sync-rules.mjs`

| Output | Source | Committed |
| --- | --- | --- |
| `.aw_rules/AGENTS.md` | `.aw_rules/rule-manifest.json` | Yes |

Check: `node scripts/sync-rules.mjs --check`. It is the only output of the workspace's own generators that is committed, so a pull request that changes a rule shows the compiled digest next to the manifest change.

### `node scripts/sync-instructions.mjs`

The instruction sources are `.aw_registry/workspace/instructions/agent-workspace.md` and `global.md`.

| Output | Source | Committed |
| --- | --- | --- |
| `AGENTS.md`, `CLAUDE.md`, `AGENT.md` | Both instruction sources and the rule manifest | No |
| `.cursor/rules/agentic-workspace.mdc` | Same | No |
| `.agents/global/CLAUDE.md`, `.agents/global/GEMINI.md`, `.agents/global/AGENTS.md` | `global.md` and the rule manifest | No |
| `.agents/rules/aw-<domain>.md`, `.agents/antigravity-rules/aw-<domain>.md` | `domainPaths` and domain rules in `.aw_rules/rule-manifest.json` | No |
| `.agents/claude-agents/<name>.md`, `.agents/agents/<name>.md`, `.agents/codex-agents/<name>.toml`, `.agents/copilot-agents/<name>.agent.md`, `.agents/cursor-agents/<name>.md`, `.agents/opencode-agents/<name>.md` | `.aw_registry/workspace/agents/*.md` | No |
| `.agents/copilot-instructions/aw-<domain>.instructions.md`, `.agents/rules-compact.json` | `domainPaths` and domain rules in `.aw_rules/rule-manifest.json` | No |

Check: `node scripts/sync-instructions.mjs --check`; the workspace tests also verify that the rules digest reaches every repo instruction file.

### `node scripts/sync-skills.mjs`

| Output | Source | Committed |
| --- | --- | --- |
| `.agents/skills/`: one `aw-<category>-<slug>/SKILL.md` per skill, plus `README.md` | `.aw_registry/registry.json` and the registered `SKILL.md` files | No |
| `.agents/references/` | The registered reference files | No |

Check: `node scripts/sync-skills.mjs --check`.

Mirrored `SKILL.md` files rewrite two frontmatter fields: `name` becomes the folder name, and a `description` that holds `: ` or ` #` is double-quoted, because Copilot CLI reads frontmatter as strict YAML and skips a skill it cannot parse.

`.agents/skills/synced/` belongs to another tool (the Claude desktop app syncs organization skills there). `sync-skills` never deletes it, `--check` ignores it, and the installability smoke test leaves it out of the copy it checks, so it never reaches a new install.

### `node scripts/sync-docs.mjs`

Output paths are relative to `website/`.

| Output | Source | Committed |
| --- | --- | --- |
| `docs/catalog/` | The registry and its files; category blurbs in `scripts/lib/docs-catalog.mjs` | No |
| `docs/reference/generated/rules.md` | `.aw_rules/rule-manifest.json` | No |
| `docs/reference/generated/memory-cli.md` | The full usage printed by `node scripts/aw-memory.mjs --help --all` | No |
| `docs/reference/generated/memory-mcp-tools.md` | `packages/mnema/lib/memory/mcp-tools.mjs` | No |
| `generated/edit-sources.json` | The generated pages and their canonical files | No |

Check: `node scripts/sync-docs.mjs --check`.

### Report generators

| Output | Generator | Committed |
| --- | --- | --- |
| `website/docs/reference/reports/coverage-matrix.md` | `node scripts/generate-coverage-matrix.mjs` | No |
| `website/docs/reference/reports/fidelity-report.md` | `node scripts/generate-fidelity-report.mjs --backup <dir>` | No |

Check: none; both are optional. See [Reports](./reports/index.md).

### The docs site build

| Output | Generator | Committed |
| --- | --- | --- |
| `website/build/` | `npm --prefix website run build` | No |
| `website/.docusaurus/`, `website/node_modules/` | `npm --prefix website ci`, `run start`, `run build` | No |
| `website/package-lock.json` | `npm --prefix website install` | Yes |

Check: the build fails on broken links, anchors, and images; `npm ci` fails when the lockfile disagrees with `package.json`.

### The installers

The installers write user-level links and config entries under `~/.agents`, `~/.claude`, `~/.codex`, `~/.cursor`, and `~/.gemini/config`, pointing at the generated files above. They live outside the repository. List them with `ls -l ~/.agents/skills ~/.claude/CLAUDE.md ~/.gemini/config/AGENTS.md`.

## When to regenerate

| You changed | Run |
| --- | --- |
| A rule in `.aw_rules/rule-manifest.json` | `node scripts/sync-rules.mjs`, `node scripts/sync-instructions.mjs`, `node scripts/sync-docs.mjs` |
| `.aw_registry/workspace/instructions/agent-workspace.md` | `node scripts/sync-instructions.mjs`, `node scripts/sync-skills.mjs` (the instruction source is also a registered reference), `node scripts/sync-docs.mjs` |
| A skill, a reference, or `registry.json` | `node scripts/sync-skills.mjs`, `node scripts/sync-docs.mjs` |
| The `aw-memory` usage text or the MCP tool definitions | `node scripts/sync-docs.mjs` |
| A hand-written page in `website/docs/` | Nothing; `npm --prefix website run build` to check links |

The installer runs `sync-rules`, `sync-instructions`, and `sync-skills`. The docs site's `start` and `build` scripts run `sync-docs` first.

## Where the checks run

| Check | Pre-commit hook | CI (`.github/workflows/validate.yml`) |
| --- | --- | --- |
| `sync-rules --check` | Yes | Yes |
| `sync-skills --check` | Yes | Yes, after `sync-skills` |
| `sync-docs --check` | Yes | Yes, after `sync-docs` |
| Docs site build | No | Yes |

See [Validation and CI](../contributing/validation-and-ci.md) for every step and why it exists.
