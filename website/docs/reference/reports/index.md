---
title: Reports
description: Optional registry reports generated during validation and how to produce them.
sidebar_label: Overview
sidebar_position: 1
---

# Reports

Two optional reports summarize the state of the registry. They are generated files: they are not committed, and the docs site builds whether or not they exist. When they have been generated, they appear in this section of the sidebar.

| Report | Generator | Output |
| --- | --- | --- |
| Coverage matrix: skills, references, eval fixtures, and quality passes per domain | `node scripts/generate-coverage-matrix.mjs` | `website/docs/reference/reports/coverage-matrix.md` |
| Fidelity report: how canonical skills compare with a backup copy | `node scripts/generate-fidelity-report.mjs --backup <path>` | `website/docs/reference/reports/fidelity-report.md` |

The fidelity report is skipped when no `--backup` path is given. It compares the entries listed in `.aw_registry/fidelity-map.json`.

To include the reports in a local preview, run the generators from the repository root and then start or build the site:

```bash
node scripts/generate-coverage-matrix.mjs
npm --prefix website run build
```
