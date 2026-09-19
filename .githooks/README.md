# Git Hooks

Install hooks with:

```bash
./.githooks/install.sh
```

The pre-commit hook runs workspace validation, the docs catalog drift check (`node scripts/sync-docs.mjs --check`), the stale docs reference check (`node scripts/docs-impact.mjs --references`), and whitespace checks. It does not build the docs site; the full `npm --prefix website run build` runs in CI.

The commit-msg hook runs `node scripts/docs-impact.mjs --staged --message-file <file>`. A commit that changes scripts, hooks, CI, or canonical sources must also change a docs page that describes them and `website/docs/changelog.md`, or carry a `Docs-Impact: none — <reason>` trailer. It prints the pages to update. See `website/docs/contributing/writing-docs.md`.

The generated docs pages are gitignored, so the drift check fails until you have generated them once. Run `node scripts/sync-docs.mjs` (or `npm --prefix website run build`, which runs it first) after changing a skill, reference, rule, or the memory CLI or MCP tools.
