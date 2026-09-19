---
title: "Agent Registry"
sidebar_position: 40
---

# Agent Registry

The `.aw_registry/` directory captures reusable workflow protocol, references, and canonical skills for AI-assisted engineering.

It is intentionally generic. Project-specific agents, commands, and skills should live in the consuming repository or in a private extension package.

## Canonical vs Generated

- Canonical skills: `.aw_registry/workspace/skills/`
- Core shared platform skills: `.aw_registry/platform/core/skills/`
- Service platform skills: `.aw_registry/platform/services/skills/`
- Design platform skills: `.aw_registry/platform/design/skills/`
- Review platform skills: `.aw_registry/platform/review/skills/`
- SDET platform skills: `.aw_registry/platform/sdet/skills/`
- Frontend platform skills: `.aw_registry/platform/frontend/skills/`
- Common data platform skills: `.aw_registry/platform/data/skills/common/`
- Mobile Flutter skills: `.aw_registry/mobile/core/flutter/skills/`
- Mobile quality skills: `.aw_registry/mobile/core/quality/skills/`
- Mobile product-selective skills: `.aw_registry/mobile/core/product/skills/`
- Generated mirror: `.agents/skills/`
- Generated docs catalog: `website/docs/catalog/` and `website/docs/reference/generated/`, built by `node scripts/sync-docs.mjs`

`.aw_registry/registry.json` is the source of truth for registered skills and references. Edit the canonical files referenced there, then regenerate the mirror with `node scripts/sync-skills.mjs`.

Canonical skill names stay namespaced by domain. The generated mirror is flat, and every folder in it is named `aw-<category>-<slug>` so one prefix selects the whole workspace in a tool's skill picker and a category prefix narrows it to one area. Categories are derived from the entry's `domain`; `mirrorSlug` overrides only the segment after the category prefix, which is how stuttering names are shortened and same-domain collisions are broken. `.agents/skills/README.md` is a generated catalog of every skill, grouped by category and by task phase.

## Registry Contract

- `registry.json` is the source of truth for the catalog.
- `registry.schema.json` defines the required entry shape and optional lifecycle metadata.
- Every registered path must resolve to a canonical file under `.aw_registry/`.
- Generated mirror folders are derived from registry entries as `aw-<category>-<slug>`, using `mirrorSlug` to override the segment after the category prefix.
- Validation scripts should compute expectations from the registry rather than maintaining a second hand-written catalog snapshot.

## Lifecycle Metadata

- `status` communicates whether an entry is `stable`, `experimental`, or `deprecated`.
- `domain` records the namespace family used for coverage, reporting, and the mirror category prefix.
- `phases` records which task phases a skill serves: `plan`, `build`, `review`, `ship`, or `operate`. A skill may serve several.
- `reviewedAt` records the last registry review date for the entry.
- Deprecated entries must declare a `replacement` that resolves to another registered entry.

## Generated Reports

- `website/docs/reference/reports/coverage-matrix.md`
- `website/docs/reference/reports/fidelity-report.md`

These files are generated during validation or CI runs when requested. They are optional artifacts, excluded from git, and the docs site must still build successfully when they are absent. See [Reports](../reference/reports/index.md) for how to produce them.

## Restoration Backlog

Portable restoration candidates from the local backup are tracked in [portable-restoration-backlog](../contributing/portable-restoration-backlog.md). The goal is to recover reusable capability, not to reproduce every private or product-coupled original skill.

## Browse the Catalog

The docs site catalog is generated from `registry.json` by `node scripts/sync-docs.mjs`, so it never drifts from the registry and there is no hand-maintained list to update:

- [Skills](../catalog/skills/index.md), by category, with the mirror slug to type in your harness.
- [Skills by phase](../catalog/skills/phases/index.md): plan, build, review, ship, and operate.
- [References](../catalog/references/index.md), by category, with the skills that use each one.
- [Engineering rules](../reference/generated/rules.md), compiled from `.aw_rules/rule-manifest.json`.

Each skill and reference page shows the canonical path under `.aw_registry/`, and its edit link points at that canonical file.

## Scope Notes

- `platform/data` includes generic and portable data guidance. Vendor-managed or datastore-specific packs remain out of scope here.
- `mobile/core/flutter` includes reusable Flutter engineering patterns. Product-specific app workflows and private package conventions remain out of scope here.
- `mobile/core/quality` includes portable mobile QA guidance. It complements the broader SDET layer rather than replacing it.
- `mobile/core/product` includes engineering-adjacent planning content. Broader market-strategy and business-analysis material remains intentionally excluded.
