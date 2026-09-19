---
title: "Workspace Structure"
sidebar_position: 10
---

# Workspace Structure

This repository separates reusable engineering guidance from project-specific implementation.

| Path | Purpose |
| --- | --- |
| `.aw_rules/` | Rule manifest (single source) compiled into generated instruction files |
| `.aw_registry/` | Shared workflow protocol and reference material |
| `website/` | Docusaurus documentation site; pages live in `website/docs/` |
| `repo/` | Optional location for target project checkouts |
| `scripts/` | Validation checks |

Consuming projects should add local overrides in their own repositories instead of editing this template for one-off needs.
