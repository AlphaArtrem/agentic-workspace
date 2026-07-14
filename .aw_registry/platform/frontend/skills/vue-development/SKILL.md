---
name: platform-frontend:vue-development
description: Use when building or reviewing Vue 3 code: component boundaries, composables, state flow, and framework conventions.
---

# Vue Development

## Goal

Build Vue applications with clear boundaries between components, composables, state, and services so UI code remains testable and predictable.

## Workflow

1. Start from the layer boundary.
   Decide what belongs in pages, components, composables, stores, services, and shared types before writing reactive code.
2. Keep data flow one-directional.
   Let components trigger actions, composables coordinate UI logic, stores hold client state, and services own network or persistence calls.
3. Place state deliberately.
   Keep local form or view state close to the component, shared client state in stores, and server state in a query or service boundary rather than duplicating it everywhere.
4. Keep SFC structure readable.
   Use a predictable component shape so imports, reactive state, computed values, methods, watchers, and lifecycle hooks are easy to scan.
5. Treat routing and i18n as first-class concerns.
   Route through named router definitions instead of hardcoded paths, and keep user-facing strings in localization files rather than templates.
6. Verify behavior at the right layer.
   Prefer unit tests for composables and component logic, and broader tests only where integration behavior actually matters.

## Vue Review Surface

- page, component, composable, store, and service boundaries
- reactive state placement and ownership
- computed and watcher discipline
- navigation and route-coupling behavior
- localization readiness
- verification surface

## Output

Produce:

- boundary map
- state placement decision
- component and composable expectations
- routing and i18n notes
- verification plan

## Guardrails

- Do not let components accumulate service, routing, and business logic without an explicit reason.
- Avoid duplicating server-derived state in client stores when a narrower boundary would be clearer.
- If a watcher or side effect is hard to explain, the boundary is probably wrong.
