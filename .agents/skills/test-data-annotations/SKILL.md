---
name: platform-sdet:test-data-annotations
description: Use when capturing runtime test data, identifiers, or setup details so failures are easier to understand and reproduce.
---

# Test Data Annotations

## Goal

Expose the most useful runtime test data in a safe, structured way so failures can be diagnosed quickly.

## Workflow

1. Choose the important values.
   Capture identifiers, inputs, or setup parameters that explain the failure when a test goes wrong.
2. Record only after data exists.
   Runtime annotations should reflect the actual executed values, not placeholders or guessed future state.
3. Keep names stable and specific.
   Annotation keys should describe the value clearly enough for later debugging.
4. Avoid secret or unsafe content.
   Do not record credentials, sensitive tokens, or production-only secrets in test output.
5. Group related data logically.
   Add enough context to understand a failure without flooding the report.
6. Keep the annotation tied to the test intent.
   Record what matters for debugging, not every available variable.

## Output

For each annotated test, capture:

- key identifiers
- scenario-specific inputs
- created resource references where useful
- safe reproduction hints

## Guardrails

- Do not annotate before the value is real.
- Avoid generic labels like `data` or `id` when a more precise name exists.
- More annotations are not better if they do not improve diagnosis.

## References

- [test-data-guidelines](../../references/platform-sdet-test-data-guidelines.md)
