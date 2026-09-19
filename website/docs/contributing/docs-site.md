---
title: Docs site
description: How the Docusaurus documentation site is built, previewed, and authored.
sidebar_position: 90
keywords: [docs site, docusaurus, documentation, search, mermaid]
---

# Docs site

The workspace documentation is a [Docusaurus](https://docusaurus.io/) 3 site that lives in `website/`. Pages are Markdown files under `website/docs/`; the site runs in docs-only mode, so `website/docs/index.mdx` is the home page.

## Layout

| Path | Purpose |
| --- | --- |
| `website/package.json` | Pinned Docusaurus and search plugin versions plus the npm scripts. |
| `website/docusaurus.config.js` | Site configuration: URLs from environment variables, Markdown parsing, broken-link policy, search. |
| `website/sidebars.js` | Sidebar definitions. |
| `website/src/css/custom.css` | Theme tokens (primary color scale for light and dark mode). |
| `website/static/img/` | Static images such as the navbar logo. |
| `website/docs/` | Documentation pages. Each folder has a `_category_.json` that sets its sidebar label and order. |
| `website/docs/reference/reports/` | Optional generated reports (gitignored) beside a tracked `index.md`. |

`website/node_modules/`, `website/build/`, `website/.docusaurus/`, and `website/generated/` are build output and are gitignored.

## Generated pages

`node scripts/sync-docs.mjs` generates part of the site from the canonical sources. The generated pages are gitignored, and `npm run start` and `npm run build` run the generator first (`prestart` and `prebuild` in `website/package.json`).

| Output | Source |
| --- | --- |
| `website/docs/catalog/` | `.aw_registry/registry.json` and the registered skill and reference files: one page per skill and reference, category pages, phase pages. |
| `website/docs/reference/generated/rules.md` | `.aw_rules/rule-manifest.json` |
| `website/docs/reference/generated/memory-cli.md` | The usage text of `node scripts/aw-memory.mjs` |
| `website/docs/reference/generated/memory-mcp-tools.md` | The tool definitions in `scripts/lib/memory/mcp-tools.mjs` |
| `website/generated/edit-sources.json` | Maps each generated page to its canonical file so "Edit this page" opens that file. |

Do not edit generated pages; change the source and rerun the generator. `node scripts/sync-docs.mjs --check` exits 1 when the generated files are missing, stale, or changed, and the generator fails on a registry path that does not exist, a skill without frontmatter, a canonical link that does not resolve to a registered entry, a category without a blurb, or a phase that is not defined. Category blurbs live in `CATEGORY_BLURBS` in `scripts/lib/docs-catalog.mjs`.

## Run it locally

Node.js 20 or newer is required.

```bash
npm --prefix website ci          # install the locked dependencies
npm --prefix website run start   # live-reloading dev server on http://localhost:3000
npm --prefix website run build   # production build into website/build
npm --prefix website run serve   # serve the production build
```

The build fails on broken links, broken Markdown links, broken images, and broken anchors, so fix a reported link instead of loosening the setting.

## Environment variables

| Variable | Default | Effect |
| --- | --- | --- |
| `DOCS_SITE_URL` | `http://localhost:3000` | Site origin used for canonical URLs and the sitemap. |
| `DOCS_BASE_URL` | `/` | Path the site is served under. A trailing slash is added when missing. |
| `DOCS_REPO_URL` | unset | Repository URL. When set, pages get "Edit this page" links and the navbar gets a repository link. |

No owner, organization, or hosting URL is hardcoded in the repository; deployments pass these values in.

## Markdown or MDX

The site uses `markdown.format: 'detect'`:

- `.md` files are parsed as CommonMark. Use this for ordinary pages. Text such as `<id>` or `{value}` is safe here.
- `.mdx` files are parsed as MDX. Use this only when a page needs React components such as tabs or card lists. In MDX, bare `<` and `{` in prose must be escaped or placed in code.

Docusaurus features that are plain Markdown syntax keep working in `.md` files, including admonitions and Mermaid diagrams. The callout and diagram below were checked when the site was set up (Docusaurus 3.10.2): the built page contains the styled tip admonition, and the diagram renders as an SVG in the browser. Mermaid diagrams are drawn client-side, so the static HTML alone does not contain the SVG.

:::tip Admonitions work in .md files

This callout is written with `:::tip` in a `.md` file.

:::

```mermaid
flowchart LR
  source[website/docs/*.md] --> build[docusaurus build]
  build --> site[website/build]
  build --> index[search index]
```

## Links

Link between pages with relative file paths, for example `[Docs site](./docs-site.md)` or `[Home](../index.mdx)`. Docusaurus resolves file links to the right URL for any base path. Do not use site-absolute routes such as `/concepts/registry`; they break when the site is served under a sub-path.

## Search

Search is provided by `@easyops-cn/docusaurus-search-local`, which builds an offline index of the docs. The index is only produced by a production build, so search does not work under `npm run start`. To try it:

```bash
npm --prefix website run build
npm --prefix website run serve
```
