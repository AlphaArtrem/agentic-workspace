# Ponytail Simplification Ladder

This is the default engineering lens for the workspace: apply it unless the task
explicitly demands more structure, and always preserve domain rigor.

## Ladder

Check these in order and stop at the first rung that fits:

1. Does this need to exist at all, or is it speculative scope
2. Does an equivalent helper, pattern, or module already exist in the repo
3. Does the standard library or runtime already cover it
4. Does the platform, framework, or datastore already provide it natively
5. Does an already-installed dependency solve it clearly
6. What is the smallest correct implementation that stays readable
7. Only add abstraction when repeated behavior, a real second use, or a volatile boundary justifies it

## Prefer

- Reusing an existing parser, mapper, store, service helper, or UI primitive before adding a new one
- Using built-in language, runtime, framework, or datastore capabilities before custom utility code
- Keeping a change in the fewest files that still reflects the real code path
- Shipping the smallest vertical increment that proves the behavior

## Avoid

- Interfaces with one implementation and no active substitution need
- Config surfaces for values that do not vary
- Wrapper layers that only forward calls
- New dependencies for behavior already covered by the platform, runtime, or current repo
- “Future-proofing” abstractions without real duplication or change pressure

## Hard Boundaries

Never simplify away:

- trust-boundary validation
- authorization and other security controls
- tenant, account, or user isolation requirements
- migration, backfill, retention, or rollback safety
- explicit contracts and compatibility handling
- observability required for risky systems
- redaction and safe logging of sensitive data
- error handling that prevents data loss or unsafe states
- accessibility basics
- behavior validation for non-trivial logic
- reading the actual code path before changing it

## Interaction With Other AW Guidance

This reference complements, but does not replace:

- clarity over cleverness
- single responsibility
- DRY once duplication is real
- behavior-first testing
- domain-specific requirements for security, contracts, data safety, migrations, rollback, and observability

If a domain skill requires more explicit structure to preserve correctness or
operational safety, that domain rigor wins.
