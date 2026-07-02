---
name: workspace:project-onboarding
description: Use when starting work in an unfamiliar repository and you need a fast, reliable onboarding pass before planning or coding.
---

# Project Onboarding

## Goal

Understand how the repository works before proposing changes.

## Workflow

1. Read the top-level entry points first.
   Check `README`, agent instructions, package manifests, build files, and test config.
2. Map the repo shape.
   Identify app directories, libraries, docs, scripts, infrastructure, and generated content.
3. Find the main run and validation commands.
   Prefer the documented commands; if they are missing, infer them from package scripts or build files.
4. Identify active constraints.
   Look for coding rules, architecture notes, deployment boundaries, and domain-specific docs.
5. Inspect recent history.
   Read a few recent commits or merged changes to understand the current style and change cadence.
6. Summarize the onboarding result.
   Capture the product surface, main technologies, validation path, and obvious risk areas before moving into discovery or planning.

## Output

Provide a short onboarding summary covering:

- repository purpose
- major directories
- core technologies
- local validation commands
- notable constraints or unknowns

## Guardrails

- Do not assume the README is complete.
- Prefer repository evidence over guesswork.
- Record uncertainty explicitly when the project structure is ambiguous.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../references/ponytail-simplification-ladder.md).