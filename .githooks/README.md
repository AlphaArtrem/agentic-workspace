# Git Hooks

Install hooks with:

```bash
./.githooks/install.sh
```

The pre-commit hook runs workspace validation and whitespace checks. It does not build the docs site; the full `npm --prefix website run build` runs in CI.
