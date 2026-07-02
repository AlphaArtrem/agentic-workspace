# Universal Rules

- Write small, reviewable changes with clear intent.
- Prefer clarity over cleverness. Use straightforward control flow, predictable names, and comments for non-obvious logic.
- Follow Single Responsibility. Keep each function, class, or module centered on one responsibility.
- Follow DRY. Remove repeated behavior by extracting shared helpers once duplication is real.
- Add or update tests for behavior changes.
- Prefer behavior-first tests over private implementation assertions.
- Keep error handling explicit: handle, wrap, log with context, or rethrow.
- Avoid broad type suppressions and unbounded dynamic types.
- Update documentation when public contracts change.

References:

- `references/software-engineering-principles.md`
- `references/behavior-first-testing.md`
