# Ponytail Simplification Ladder

Use this as a default engineering lens when the task does not explicitly demand
more structure.

## Ladder

Check these in order and stop at the first rung that fits:

1. Does this need to exist at all, or is it speculative scope
2. Does an equivalent helper, pattern, or module already exist in the repo
3. Does the standard library or runtime already cover it
4. Does the platform or framework already provide it natively
5. Does an already-installed dependency solve it clearly
6. What is the smallest correct implementation that stays readable
7. Only add abstraction when repeated behavior, a real second use, or a volatile boundary justifies it

## Prefer

- Reusing an existing request parser before adding a new utility
- Using a built-in date, URL, collection, or formatting API before custom helpers
- Using a native form control or framework primitive before adding a dependency
- Keeping a change in the fewest files that still reflects the real code path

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
- redaction and safe logging practices
- error handling that prevents data loss or unsafe states
- accessibility basics
- required behavior checks for non-trivial logic
- reading the actual code path before changing it

## Relationship To Existing AW Rules

This guidance complements, but does not replace:

- clarity over cleverness
- single responsibility
- DRY once duplication is real
- behavior-first testing
- domain-specific requirements for contracts, migrations, rollback, observability, or security

If a domain rule requires more explicit structure, the domain rule wins.
