---
name: platform-review:pr-scope-analysis
description: Use when a pull request needs boundary and blast-radius analysis so changed symbols, affected consumers, and unresolved unknowns are surfaced before review conclusions.
---

# PR Scope Analysis

## Goal

Turn a raw changed-file list into a realistic review scope so reviewers know which boundaries moved, which downstream surfaces may be affected, and where evidence is still missing.

## Workflow

1. Classify the changed surface.
   Separate controllers, UI entry points, services, data access, shared packages, configuration, tests, migrations, and generated files.
2. Identify boundary-bearing changes.
   Look for routes, exported APIs, events, schemas, contracts, shared types, and configuration seams that affect more than one local file.
3. Trace likely consumers where possible.
   Use available code search, graph tools, import paths, or established repo knowledge to find callers, subscribers, or dependent modules.
4. Compare against prior art.
   Find nearby existing implementations that establish conventions for security, performance, multitenancy, retries, testing, or error handling.
5. Separate confirmed impact from inferred impact.
   Mark what is directly proven by code evidence and what remains a plausible but unconfirmed blast-radius guess.
6. Produce a review scope map.
   Summarize the high-risk files, affected boundaries, likely reviewers, and unresolved unknowns before deeper specialist review starts.

## Scope Analysis Surface

- changed layers and boundaries
- exported or externally consumed contracts
- likely callers, subscribers, or dependents
- prior-art examples
- confirmed vs inferred impact
- unresolved unknowns

## Output

Produce:

- changed-surface classification
- affected boundaries
- likely consumer map
- prior-art notes
- unknowns and proof gaps
- recommended specialist review focus

## Guardrails

- Do not overstate blast radius when you only have a local diff and no confirmed consumer evidence.
- Unknowns should stay visible; they are part of scope, not an inconvenience to hide.
- Prior art should guide review, not override direct evidence from the current change.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).