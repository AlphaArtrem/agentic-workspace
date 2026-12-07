---
title: Other agents
description: Use the workspace skills and instructions with an agent that has no dedicated guide.
sidebar_position: 5
---

# Other agents

**What you'll do:** point an agent that is not Claude Code, Codex, Antigravity, or Cursor at the workspace skills and instructions.

The workspace produces plain files, so any agent that can read a folder of `SKILL.md` files or an instruction file can use them. The installer covers the locations those supported agents read; for anything else you link or copy the files yourself.

## What is available

| Need | Use | Notes |
| --- | --- | --- |
| Skills | `~/.agents/skills` (installer link) or `<clone>/.agents/skills` | One folder per skill, `aw-<category>-<slug>/SKILL.md`, in the Agent Skills format: front matter with `name` and `description`, then Markdown. `README.md` in the same folder is a catalog, not a skill. |
| References | `~/.agents/references` (installer link) or `<clone>/.agents/references` | Must sit next to the skills folder under the same parent, because skills link to them as `../../references/<name>.md`. |
| Instructions | `<clone>/AGENTS.md` | Workspace instructions plus the compiled engineering rules. |
| Instructions, singular file name | `<clone>/AGENT.md` | The same content, for tools that look for `AGENT.md`. |

## Steps

1. **Find where your agent reads skills and instructions.** Check its documentation for a user-level skills folder and a global instructions file. Many agents that support Agent Skills read `~/.agents/skills`, which the installer already links.
2. **Link the skills and references as a pair.** Keep the two folders siblings so the relative reference links resolve. For an agent that reads `~/.example-agent/skills`:

   ```bash
   ln -s <clone>/.agents/skills     ~/.example-agent/skills
   ln -s <clone>/.agents/references ~/.example-agent/references
   ```

   Link rather than copy: links follow every [update](../getting-started/update.md) automatically. The uninstaller does not know about links you create, so remove them yourself.
3. **Link or import the instructions.** If the agent reads a global instructions file, link `<clone>/AGENTS.md` (or `AGENT.md`) to it. If it only reads project files, most agents that support `AGENTS.md` read it from the project root, so add the workspace text to the project's own `AGENTS.md`.
4. **Invoke a skill.** Use the agent's skill syntax with the mirror name, for example `aw-workspace-codebase-discovery`. If the agent has no skill support, point it at the file: "Follow `~/.agents/skills/aw-workspace-codebase-discovery/SKILL.md` for this task."

## Confirm it loaded

- Ask the agent to list the skills it can use; the `aw-` skills should appear.
- Answers end with a `---` separator and a **Summary** when the workspace instructions are active (the "Answer Shape" rule).

## See also

- [Tooling integration](./tool-integration.md): every canonical and generated path.
- [Skills and naming](../concepts/skills-and-naming.md)
- For MCP-capable agents, the optional [project memory MCP server](../project-memory/project-memory-mcp.md#cursor-and-other-clients).
