# Generic Engineering Rules

Use this as the first rules file for any project that adopts this workspace.

## Always

- Keep changes small, reviewed, tested, and reversible.
- Prefer clarity over cleverness. Choose simple, predictable control flow and readable naming over dense or "smart" shortcuts.
- Prefer the simplest correct implementation that satisfies the requirement.
- Reuse an existing project pattern, helper, or module before adding a new one.
- Prefer standard library, runtime, and native platform features before adding custom code or new dependencies.
- Add abstraction only when repeated behavior, a real second use, or a volatile boundary justifies it.
- Follow Single Responsibility. Keep functions, classes, and modules focused on one responsibility at a time.
- Follow DRY. Eliminate real duplication by extracting shared logic instead of copying and pasting behavior.
- Validate external input at system boundaries.
- Use structured logging through the project-approved logger.
- Keep tenant, account, and user context from trusted authentication/session sources.
- Add or update tests for behavior changes.
- Test observable behavior and stable contracts.
- Update docs or examples when public contracts change.
- Use centralized design tokens and shared components for user interfaces.

## Authoring Guidance

- When code would be difficult for a human reviewer to audit quickly, add explanatory comments that clarify intent, invariants, or non-obvious control flow.
- Prefer explicit helper functions over repeated inline condition chains once a pattern appears more than once.
- Split orchestration, transformation, I/O, and policy logic when combining them would make the unit harder to explain in one sentence.
- Use `.aw_rules/domains/universal/references/ponytail-simplification-ladder.md` when the task needs the full simplification ladder, examples, and guardrails.

## Never

- Never commit secrets, credentials, private keys, or internal tokens.
- Never trust tenant or account identifiers from client payloads without server-side authorization.
- Never leave catch blocks empty.
- Never hide type errors with broad suppressions.
- Never merge with failing required checks.
- Never use simplification as a reason to remove trust-boundary validation, authorization, safe error handling, accessibility basics, or required behavior checks.

## Discovery

Load one domain file from `.aw_rules/domains/<domain>/AGENTS.md` for the active task, then load references only when deeper examples are needed.
