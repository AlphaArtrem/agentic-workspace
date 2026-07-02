---
name: mobile-core-quality:dummy-dataset
description: Use when creating realistic sample data for mobile QA, demos, or local verification without exposing real user information.
---

# Mobile Dummy Dataset

## Goal

Generate realistic, safe test data that supports mobile QA flows, state coverage, and reproducible demos.

## Workflow

1. Define the dataset purpose.
   Clarify whether the data supports onboarding, messaging, transactions, offline sync, search, or another app flow.
2. Choose the important fields.
   Include only the identifiers, names, statuses, timestamps, and relationships the flow actually needs.
3. Model realistic variation.
   Add enough diversity to exercise empty states, edge values, sorting, filtering, and long-content layouts.
4. Keep constraints believable.
   Respect business rules, enum relationships, and data shape expectations so the data behaves like a real system.
5. Avoid sensitive or production-linked values.
   Dummy datasets should never depend on real secrets, real user data, or private identifiers.
6. Make reuse easy.
   The dataset should be understandable, portable, and adjustable for future test runs.

## Output

Produce:

- dataset purpose
- field definitions
- constraints or relationships
- volume guidance
- export format or generation approach

## Guardrails

- Realistic does not mean copied from production.
- Too little variation weakens test coverage; too much noise weakens readability.
- If a dataset cannot explain which scenarios it supports, it needs restructuring.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../references/ponytail-simplification-ladder.md).

## References

- [test-data-guidelines](../../references/mobile-core-quality-test-data-guidelines.md)
