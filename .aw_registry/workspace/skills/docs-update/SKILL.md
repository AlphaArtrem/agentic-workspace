---
name: workspace:docs-update
description: Use when a code or workflow change should also update documentation, examples, onboarding, or operational notes.
---

# Documentation Update

## Goal

Keep docs aligned with the code and workflows people actually use.

## Workflow

1. Identify the changed contract.
   Look for API shape changes, new setup steps, changed commands, new failure modes, or updated screenshots and examples.
2. Distinguish built product docs (`product_docs`) from internal `human_docs`.
   - Built documentation surfaces (`product_docs` detected by `detectBuiltDocSurfaces` or listed in
     `context.product_docs`: Docusaurus, Astro Starlight, Fumadocs/Nextra, VitePress, MkDocs,
     Sphinx/Breathe, mdBook, Antora, DocFX, Sandcastle, Mintlify/Fern, TypeDoc, Doxygen,
     OpenAPI/Swagger/Redoc/Scalar, Storybook, Widgetbook, and inline source code doc comments) are
     product artifacts — prefer the closest built doc surface and update it normally alongside the
     code change.
   - Internal/agent `human_docs` (`docs/` without a built framework, `HANDOFF*.md`, `TRACKER*.md`,
     `TODO*.md`) are governed by `context.docs_access: "block"` (symmetric read and write block
     unless the user explicitly asked in the current turn). Do NOT read, write, or dual-write
     internal docs on your own; record durable learnings in project memory instead, and only sync
     internal docs (including `aw-memory project docs --sync-blocks` for `aw-memory:`/`mnema:`
     marker blocks) when the user explicitly asks.
3. Update examples along with prose.
   Commands, paths, and config examples should remain executable or obviously adaptable.
4. Remove stale guidance.
   Delete outdated behavior instead of layering new instructions on top of it.
5. Verify the doc path.
   Make sure readers can still find the updated information from the normal entry points.

## Output

Document:

- what changed
- which docs were updated
- what readers should do differently now

## Guardrails

- Do not leave built product/API docs (`product_docs`) outdated when the repo exposes changed behavior publicly.
- Do not read or edit internal `human_docs` (`docs/` without a built framework, handoff/tracker/todo files) unless the user explicitly asks in the current turn.
- Prefer short, concrete updates over long explanatory rewrites.
