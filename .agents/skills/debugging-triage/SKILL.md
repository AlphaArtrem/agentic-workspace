---
name: workspace:debugging-triage
description: Use when a bug, regression, alert, or failing test needs reproduction, narrowing, and evidence-backed next steps before broad fixes are attempted.
---

# Debugging Triage

## Goal

Replace speculative fixes with a concrete fault surface and the next confirming step.

## Workflow

1. Capture the signal.
   Record expected behavior, actual behavior, trigger conditions, and blast radius.
2. Reproduce or isolate.
   Prefer the smallest reliable signal: a failing test, log pattern, command, route, or runtime probe.
3. Narrow the surface.
   Identify the smallest plausible layer, component, handler, or dependency boundary involved.
4. Form a falsifiable hypothesis.
   State what you think is wrong and what evidence would confirm or reject it.
5. Run the next probe.
   Choose the smallest action that can move the hypothesis from guess to evidence.
6. Decide the handoff.
   Continue debugging, move to implementation, or stop with an explicit blocker and next probe.

## Output

Summarize:

- failure signal
- reproduction status
- likely fault surface
- confirmed or rejected hypotheses
- recommended next action

## Guardrails

- Do not apply repeated speculative patches without new evidence.
- If the issue stays unclear after one probe round, deepen the reproduction loop instead of widening the patch.
- Treat "cannot reproduce" as a result that still needs evidence and containment guidance.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../references/ponytail-simplification-ladder.md).