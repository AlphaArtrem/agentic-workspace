---
title: Writing docs
description: How to write the human docs, and the check that makes every change to scripts, hooks, CI, or canonical sources update them in the same change.
sidebar_position: 8
keywords: [docs style, writing docs, docs impact, changelog, Docs-Impact trailer, stale references, stop hook]
---

# Writing docs

The pages in `website/docs/` are for people. Agents working in a project take its facts from project memory, not from these pages (see [How agents use memory and docs](../project-memory/memory-and-docs.md)), so write for a reader who wants to get something done.

## Style

- **Clear, concise, to the point.** Lead with what the reader can do or needs to know. Cut background that does not change what they do.
- **Task-oriented.** Organize by what people are trying to do (install, add a rule, fix a failing check), not by how the code is laid out.
- **Verify every command.** Run each command, path, option, and output you show, from the repository root, before you commit. `node scripts/docs-impact.mjs --references` catches scripts, options, `aw-memory` commands, and repository paths that no longer exist, but not wrong behaviour.
- **No instructions for agents.** Agent instructions live in `.aw_registry/workspace/instructions/agent-workspace.md` and the rule manifest; see [Edit the agent instructions](./edit-instructions.md). A docs page never tells an agent what to do.
- **Update the changelog.** Every change a reader would notice gets an entry in the [changelog](../changelog.md#adding-an-entry).
- **Project-neutral.** No company, product, or private names; the neutrality scan checks these pages too.

Page mechanics (Markdown or MDX, links, sidebars, the generated pages) are in [Docs site](./docs-site.md).

## Docs travel with the change

A change to a script, hook, workflow, or canonical source must update at least one page that describes it, and the changelog, in the same change. `scripts/docs-impact.mjs` checks this at three points:

| Where | Command | What it checks |
| --- | --- | --- |
| `commit-msg` Git hook | `node scripts/docs-impact.mjs --staged --message-file <file>` | The staged change and its commit message. |
| CI, pull request | `node scripts/docs-impact.mjs --range <base>...<head>` | Every commit in the pull request, from the merge base. |
| CI, push to `main` | `node scripts/docs-impact.mjs --range <before>..<after>` | The pushed commits. |

Run it yourself before committing. With no options it checks your uncommitted changes, including new files:

```bash
node scripts/docs-impact.mjs
```

When docs are missing it exits 1 and lists, for each changed area, the pages to consider (pages that already mention a changed file come first) and whether the changelog needs an entry:

```text
docs-impact: this change needs its human docs updated in the same change.

  Git hooks: .githooks/pre-commit
    update at least one of:
      .githooks/README.md  (mentions pre-commit)
      website/docs/contributing/validation-and-ci.md  (mentions pre-commit)
      website/docs/reference/scripts.md  (mentions pre-commit)
      website/docs/contributing/index.md
  Changelog: add an entry to website/docs/changelog.md

If nothing a reader of the docs would notice changed, add this trailer to the commit message:
  Docs-Impact: none — <reason>
See website/docs/contributing/writing-docs.md.
```

### The map

`.aw_registry/quality/docs-impact-map.json` maps each area of the repository to the pages that describe it. The first area whose `paths` match a changed file owns it, so specific areas come before broad ones.

| Area | Changed files | Pages |
| --- | --- | --- |
| Docs impact check | `scripts/docs-impact.mjs`, its library and map, `.claude/settings.json`, `.codex/hooks.json`, `.agents/hooks.json` | This page, Validation and CI, Scripts |
| Project memory | `scripts/aw-memory*.mjs`, `scripts/lib/memory/`, the doc-extract eval | Any Project Memory page, Memory configuration, Onboard a project |
| Installers | `scripts/install-aw-*`, `scripts/uninstall-aw-*` | Install, Update, Uninstall, Scripts, `README.md` |
| Docs generator | `scripts/sync-docs.mjs`, `scripts/lib/docs-catalog.mjs` | Docs site, Generated outputs, Scripts |
| Rules compiler | `scripts/sync-rules.mjs`, `scripts/lib/rules.mjs` | Rules system, Add a rule, Scripts |
| Rule content | `.aw_rules/rule-manifest.json` | None: the rules page is generated, so only the changelog |
| Agent instructions | `.aw_registry/workspace/instructions/`, `scripts/sync-instructions.mjs` | Edit the agent instructions, How agents use memory and docs, Architecture |
| Skill quality | `.aw_registry/quality/`, the registry schema, the quality, eval, and smoke-test scripts | Quality gates, Add a skill, Validation and CI, Scripts |
| Reports | the report generators, `.aw_registry/fidelity-map.json` | Reports, Scripts |
| Sync scripts and shared modules | `scripts/sync-*.mjs`, `scripts/lib/*.mjs` | Architecture, Scripts, Generated outputs |
| CI | `.github/workflows/` | Validation and CI, Docs site |
| Git hooks | `.githooks/` | Validation and CI, Contributing, Scripts, `.githooks/README.md` |
| Docs site configuration | `website/docusaurus.config.js`, `website/package.json`, `website/src/` | Docs site |
| Other scripts | anything else in `scripts/` | Scripts, Architecture |

Skills, references, and the registry are not in the map: their catalog pages are generated, and `sync-docs` already fails on a new category or phase without a description. Add an area when you add a new kind of file that a page describes; `--references` fails when a glob in the map matches no file, so renamed pages and paths must be updated there too.

### What needs no docs

- **Tests and fixtures**: `scripts/*.test.mjs` and `scripts/fixtures/`.
- **Whitespace-only edits**: a file whose diff is empty when whitespace and blank lines are ignored.
- **Unmapped files**: anything the map does not list, including the docs themselves.
- **A commit marked as having no reader-visible effect**: add this trailer to the commit message, with a reason:

  ```text
  Docs-Impact: none — internal refactor, no change in behaviour or output
  ```

  A trailer without a reason is ignored. In a pull request or push, a file is exempt only when every commit that changed it carries the trailer, so one exempt commit cannot cover another's change.

The check skips merge commits in the `commit-msg` hook; their changes were checked where they were made. In CI, when the previous commit of a push is unknown (a new branch, a force-push, or the zero SHA GitHub sends), it checks from the merge base or, failing that, the last commit alone, and says so.

### Stale references

`node scripts/docs-impact.mjs --references` reads the hand-written pages (not the changelog or the design history) and fails when one names:

- a repository path under `scripts/`, `.githooks/`, `.github/`, `.aw_rules/`, `.aw_registry/`, or `website/` that does not exist (gitignored, generated paths are fine);
- a `node scripts/<file>` command whose script is gone, or an option the script does not contain;
- an `aw-memory` command or subcommand the CLI usage does not list, or an option it does not know;
- a script on the [Scripts](../reference/scripts.md) page that does not exist.

It also fails when a script in `scripts/` is missing from the Scripts page, so a new script always gets a docs entry. The Project Memory pages describe other repositories, so their paths and `node scripts/` commands are not checked; their `aw-memory` commands are.

The pre-commit hook and CI run this check. Paths that only appear as examples are listed under `references.ignorePaths` in the map.

## Agent hooks

This repository commits three Stop hooks: Claude Code (`.claude/settings.json`), Codex (`.codex/hooks.json`), and Antigravity (`.agents/hooks.json`). When an agent is about to finish with uncommitted changes that need docs, the hook asks it, once per session, to update the pages the check names and the changelog. It is only an early reminder: the Git hooks and CI enforce the rule for every agent and every person. The hook stays silent when the harness is already continuing after a Stop hook (`stop_hook_active` or `continuationActive`), and on any error it lets the session finish.

Codex asks you to trust a project's hooks before it runs them. Personal Claude Code settings go in `.claude/settings.local.json`, which is gitignored.
