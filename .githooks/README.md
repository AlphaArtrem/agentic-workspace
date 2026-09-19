# Git Hooks

Install hooks with:

```bash
./.githooks/install.sh
```

The pre-commit hook runs workspace validation, the docs catalog drift check (`node scripts/sync-docs.mjs --check`), and whitespace checks. It does not build the docs site; the full `npm --prefix website run build` runs in CI.

The generated docs pages are gitignored, so the drift check fails until you have generated them once. Run `node scripts/sync-docs.mjs` (or `npm --prefix website run build`, which runs it first) after changing a skill, reference, rule, or the memory CLI or MCP tools.
