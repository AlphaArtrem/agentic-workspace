---
title: Reference
description: Lookup pages for the engineering rules, the memory CLI and MCP tools, memory configuration, scripts, generated outputs, and reports.
sidebar_label: Overview
---

# Reference

Exact, lookup-style pages. For explanations and walkthroughs, start from [Concepts](../concepts/index.mdx), [Guides](../guides/index.mdx), or [Project Memory](../project-memory/index.md).

## Generated from the source

These pages are rebuilt by `node scripts/sync-docs.mjs` on every docs build, so they always match the code.

| Page | Contents | Source |
| --- | --- | --- |
| [Engineering rules](./generated/rules.md) | Every rule in the manifest by domain, with severity, statement, and a link to its reference. Each rule has a stable anchor (its id). | `.aw_rules/rule-manifest.json` |
| [Memory CLI](./generated/memory-cli.md) | Every `aw-memory` command and option. | `scripts/aw-memory.mjs` |
| [Memory MCP tools](./generated/memory-mcp-tools.md) | Every tool of the memory MCP server with its arguments and input schema. | `packages/mnema/lib/memory/mcp-tools.mjs` |

## Written by hand, checked against the source

| Page | Contents |
| --- | --- |
| [Memory configuration](./memory-config.md) | Every file under `.aw/memory/`, every `policy.yaml` section with keys, types, defaults, and validation rules, the user config file, and the environment variables. A test compares its defaults with the code. |
| [Claude Code reference](./claude-code-reference.md) | Exact Claude Code baseline contract (hooks, settings, global links, upkeep, health checks) and the per-app parity matrix across Codex, Antigravity, Cursor, Gemini CLI, OpenCode, and VS Code Copilot. |
| [Scripts](./scripts.md) | Every script in `scripts/` and `.githooks/`: what it does, when to run it, and what it reads and writes. |
| [Generated outputs](./generated-outputs.md) | Every generated file with its source, generator, whether it is committed, and its check command. |

## Reports

[Reports](./reports/index.md) covers the optional coverage matrix and fidelity report, which appear in the sidebar once generated.

## Also in the catalog

The [Catalog](../catalog/index.md) has one page per skill and reference, including the canonical project memory references: [project-memory-model](../catalog/references/workspace/project-memory-model.md), [project-memory-policy](../catalog/references/workspace/project-memory-policy.md), and [project-memory-sharing](../catalog/references/workspace/project-memory-sharing.md).
