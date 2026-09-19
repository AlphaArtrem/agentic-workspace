# Summary

Describe the change and why it is needed.

## Docs

- [ ] The human docs this change affects are updated and the changelog has an entry, following `website/docs/contributing/writing-docs.md` (`node scripts/docs-impact.mjs --range origin/main...HEAD` passes). Or nothing a reader would notice changed, and the commit carries `Docs-Impact: none — <reason>`.

## Validation

- [ ] `node --test scripts/generic-workspace.test.mjs`
- [ ] `node scripts/sync-docs.mjs --check`
- [ ] `node scripts/docs-impact.mjs --references`
- [ ] `npm --prefix website ci && npm --prefix website run build`
- [ ] `git diff --check`

## Notes

List any project-specific assumptions or follow-up work.
