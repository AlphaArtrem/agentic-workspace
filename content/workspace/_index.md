---
title: "Workspace Structure"
weight: 10
draft: false
---

# Workspace Structure

This repository separates reusable engineering guidance from project-specific implementation.

| Path | Purpose |
| --- | --- |
| `.aw_rules/` | Concise domain rules for developers and AI agents |
| `.aw_registry/` | Shared workflow protocol and reference material |
| `content/` | Hugo documentation pages |
| `docs/` | Operational templates and onboarding notes |
| `repo/` | Optional location for target project checkouts |
| `scripts/` | Validation checks |

Consuming projects should add local overrides in their own repositories instead of editing this template for one-off needs.
