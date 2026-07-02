# Review Evidence

Good review findings are anchored in proof that another engineer can verify quickly.

## Good Evidence Sources

- exact file and line references
- failing or missing test cases
- changed API or schema contracts
- build, lint, or runtime output
- screenshots or recordings for UI regressions
- query shape or dependency usage visible in code

## Weak Evidence Signals

- generic suspicion without a path
- hand-wavy "could break" statements
- severity claims without affected surface
- stale verification from a previous diff

## Writing Rule

Every important finding should make it obvious:

- what changed
- why that matters
- where the proof lives
- what would confirm the fix
