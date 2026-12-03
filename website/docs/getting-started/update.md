---
title: Update
description: Pull new skills, rules, and instructions, then regenerate the files your agents read.
sidebar_position: 5
---

# Update

**What you'll do:** pull the latest workspace and regenerate the files your agents read.

## Why a pull alone is not enough

The files your agents actually read (`AGENTS.md`, `CLAUDE.md`, `AGENT.md`, `.cursor/rules/agentic-workspace.mdc`, `.agents/skills/`, `.agents/references/`, `.agents/global/`, and `.agents/rules/`) are generated and gitignored. `git pull` updates their canonical sources under `.aw_registry/` and `.aw_rules/`, but leaves the generated copies as they were until a sync script runs.

The links in your home directory point at those generated paths inside the clone, so they do not need to change. The sync scripts rewrite the files in place: `sync-skills.mjs` deletes and recreates `.agents/skills/` and `.agents/references/` at the same paths, and the existing links keep working.

## Steps

1. Pull from the clone:

   ```bash
   cd <path-to-your-clone>
   git pull
   ```

2. Regenerate. The simplest way is to run the installer again; it runs all three sync scripts and recreates the eight links, so it also repairs links that were removed or that point to an old location of the clone:

   ```bash
   bash scripts/install-aw-unix.sh                                          # macOS and Linux
   powershell -ExecutionPolicy Bypass -File .\scripts\install-aw-windows.ps1  # Windows
   ```

   Use the installer, not the sync scripts alone. Besides the three sync scripts, it updates the Claude Code skill listing (`aw-skills apply --user`) and the user-level hooks (`aw-memory hooks install --user`), and that is where every release puts the setup it needs, so an update never asks you for anything else.

   :::caution
   A re-run of the installer leaves links that already point into the clone unchanged. If you put your own files at any of the eight paths since the last install, the installer moves them to `<path>.aw-backup-<UTC timestamp>` and prints a `Backed up` line (see the check in [Install](./install.mdx#2-check-what-would-be-moved-aside)).
   :::

3. Start a new agent session. Agents read instructions and the skill list when a session starts, so an open session keeps what it loaded before.

## Verify

```bash
node scripts/sync-rules.mjs --check    # .aw_rules/AGENTS.md matches rule-manifest.json.
node scripts/sync-skills.mjs --check   # Skill mirror is in sync.
```

Both exit 0 when the generated files match the sources. `sync-instructions.mjs` has no `--check` mode; running it again is always safe.

## If you also build the docs site

When `website/package-lock.json` changed in the pull, reinstall the site's dependencies before building:

```bash
npm --prefix website ci
npm --prefix website run build   # also regenerates the catalog pages first
```

## Next

- [Find and use skills](../guides/find-and-use-skills.md) to see what is new in the catalog.
- [Uninstall](./uninstall.mdx) if you want to remove the workspace.
