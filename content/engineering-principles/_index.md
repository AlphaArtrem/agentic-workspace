---
title: "Engineering Principles"
weight: 20
draft: false
---

# Engineering Principles

These principles apply across project types and technology stacks.

## Core Practices

- Keep changes small, reviewable, and reversible.
- Test observable behavior and stable contracts.
- Centralize configuration, logging, error handling, and theming.
- Prefer typed boundaries for external inputs, API responses, queues, events, and storage.
- Treat tenant, account, and user context as trusted only when derived from authenticated server-side context.
- Document public contracts when APIs, workflows, configuration, or user-visible behavior changes.

## Design System

Frontend and mobile projects should use a centralized theming system:

- Semantic color tokens, not one-off hex values.
- Shared spacing, radius, typography, and elevation tokens.
- Accessible contrast and focus states.
- Component-level variants instead of duplicated style blocks.
- A documented process for adding or changing tokens.
