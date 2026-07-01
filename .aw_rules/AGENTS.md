# Generic Engineering Rules

Use this as the first rules file for any project that adopts this workspace.

## Always

- Keep changes small, reviewed, tested, and reversible.
- Validate external input at system boundaries.
- Use structured logging through the project-approved logger.
- Keep tenant, account, and user context from trusted authentication/session sources.
- Add or update tests for behavior changes.
- Test observable behavior and stable contracts.
- Update docs or examples when public contracts change.
- Use centralized design tokens and shared components for user interfaces.

## Never

- Never commit secrets, credentials, private keys, or internal tokens.
- Never trust tenant or account identifiers from client payloads without server-side authorization.
- Never leave catch blocks empty.
- Never hide type errors with broad suppressions.
- Never merge with failing required checks.

## Discovery

Load one domain file from `.aw_rules/domains/<domain>/AGENTS.md` for the active task, then load references only when deeper examples are needed.
