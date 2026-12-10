---
title: Contributing
description: Set up a clone for development, learn the canonical-source workflow, and find the guide for the change you want to make.
sidebar_label: Overview
sidebar_position: 1
keywords: [contributing, development setup, githooks, validation, workflow]
---

# Contributing

This workspace is a template: skills, references, rules, and instructions written once and generated into the files each agent reads. Contributions change the **canonical sources** and regenerate the rest.

## Set up a clone

You need Git and Node.js 20 or newer (CI uses Node 22). Nothing is installed from npm except the docs site's dependencies.

```bash
git clone <repository-url> agentic-workspace
cd agentic-workspace
bash scripts/install-aw-unix.sh
./.githooks/install.sh
node scripts/sync-docs.mjs
npm --prefix website ci
```

In order: the installer (or its Windows version) generates the instruction files and mirror and links them into your home; the optional Git hooks run the fast checks before every commit and check that the commit updates its docs; `sync-docs` generates the docs catalog once, which the hook checks; and `npm ci` installs the docs site's dependencies.

Running the installer on your development clone means your own agents use your working copy, which is the quickest way to try a change. If you would rather not replace your user-level links, run the three sync scripts instead of the installer: `node scripts/sync-rules.mjs`, `node scripts/sync-instructions.mjs`, `node scripts/sync-skills.mjs`. See [Install](../getting-started/install.mdx) for what the installer replaces.

## The workflow

1. Change a canonical source: a file in `.aw_registry/`, `.aw_registry/registry.json`, `.aw_rules/rule-manifest.json`, the instruction source, a script, or a hand-written page in `website/docs/`.
2. Regenerate what depends on it. [Generated outputs](../reference/generated-outputs.md#when-to-regenerate) lists which command follows which change.
3. Update the human docs the change affects and add a changelog entry, in the same commit. `node scripts/docs-impact.mjs` lists the pages; see [Writing docs](./writing-docs.md).
4. Validate with the stack in [Validation and CI](./validation-and-ci.md).
5. Open a pull request with the template filled in. Keep it small and about one thing.
6. Release it: review, merge on green checks, install on your machine, and record the stage. See [Release procedure](./release-procedure.md).

Never edit a generated file (`AGENTS.md`, `CLAUDE.md`, `.agents/`, `website/docs/catalog/`, `website/docs/reference/generated/`); the next sync overwrites it.

## Guides

| I want to | Read |
| --- | --- |
| Add or change a skill | [Add a skill](./add-a-skill.md) |
| Add a checklist, template, or contract that skills point to | [Add a reference](./add-a-reference.md) |
| Add or change an engineering rule | [Add a rule](./add-a-rule.md) |
| Change what every agent is told at session start | [Edit the agent instructions](./edit-instructions.md) |
| Understand the checks and CI | [Validation and CI](./validation-and-ci.md) |
| Ship a tested change: pull request, review, merge, install here, changelog | [Release procedure](./release-procedure.md) |
| Write or restructure docs pages | [Docs site](./docs-site.md) |
| Write clear docs, and know which pages a change must update | [Writing docs](./writing-docs.md) |
| Pick up a skill still to be restored | [Portable Restoration Backlog](./portable-restoration-backlog.md) |
| Record a notable change | [Changelog](../changelog.md#adding-an-entry) |

The [Scripts](../reference/scripts.md) reference describes every script in `scripts/` and `.githooks/`.

## Ground rules

- **Project-neutral.** No company, product, customer, or private host names, cloud project ids, or secrets anywhere in the template. The neutrality scan in the workspace tests enforces the patterns in `.aw_registry/quality/neutrality-patterns.json`; your judgement covers the rest. Project-specific forks belong in their own repository.
- **Verified facts.** Commands, paths, and behavior in skills and docs must match the code. Run what you document.
- **Small, reversible changes**, with tests for behavior changes. These are also rules in the manifest the workspace compiles for itself.

Project memory lives in the standalone `mnema` submodule (`packages/mnema/lib/memory/`), exposed here via compatibility shims (`scripts/aw-memory.mjs` and `scripts/aw-memory-mcp.mjs`); start from the [design history](../project-memory/design/project-memory-system-plan.md) and the `packages/mnema/test/` suite. Lessons shared between projects can be exported as standalone markdown drafts through `aw-memory share export`; see [Federation](../project-memory/federation.md).
