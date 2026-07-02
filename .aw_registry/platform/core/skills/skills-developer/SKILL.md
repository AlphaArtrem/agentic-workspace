---
name: platform-core:skills-developer
description: Use when creating or updating canonical registry skills so they stay concise, registered, mirrored, and validated.
---

# Skills Developer

## Goal

Maintain reusable skills as clean canonical assets instead of ad hoc prompt files.

## Workflow

1. Choose the canonical home first.
   Put the skill in the subtree that matches its long-term domain.
2. Write frontmatter and purpose clearly.
   Every skill needs a stable name, a precise description, and a focused operating scope.
3. Keep the main file concise.
   Put durable supporting detail in shared references when the body starts to sprawl.
4. Register the skill.
   Add the canonical path and description to `.aw_registry/registry.json`.
5. Regenerate the mirror.
   Run the sync script so `.agents/skills/` reflects canonical registry content.
6. Validate the whole path.
   Check banned-token hygiene, mirror sync, docs build, and diff cleanliness before finishing.

## Output

For each skill change, provide:

- canonical path
- registry entry
- linked references
- mirror status
- verification commands run

## Guardrails

- Do not treat generated mirror files as source of truth.
- Keep skill instructions actionable and repository-neutral.
- If a skill depends on unavailable private tools, rewrite or remove that dependency.

- Apply a Ponytail lens by preferring reuse, standard library or runtime capabilities, native platform features, and the smallest correct implementation before adding new code or abstraction. When security, contracts, migrations, observability, accessibility, isolation, or other domain rigor require more structure, keep that structure. See [ponytail-simplification-ladder](../../../../workspace/references/ponytail-simplification-ladder.md).

## References

- [plan-templates](../../references/plan-templates.md)
- [rule-writing-guidelines](../../references/rule-writing-guidelines.md)
