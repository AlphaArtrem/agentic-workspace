# Rule Writing Guidelines

Use these principles when creating or auditing `.aw_rules` content.

## Evidence First

- Read code, docs, and existing rules before writing a new rule.
- Verify every command, path, and example against the repository.
- Prefer deleting stale rules over preserving inaccurate guidance.

## Narrow Scope

- One rule should capture one expectation or one recurring failure mode.
- State where the rule applies.
- Explain the reason in terms of reviewable consequences.

## Useful Examples

- Show a wrong pattern only when it clarifies the failure mode.
- Show a right pattern only if it is verified against the repository.
- Keep examples small enough to scan during active work.

## Common Failure Modes

- invented package or module names
- dead file paths
- commands that belong to a different toolchain
- vague advice that cannot be enforced
- examples copied from unrelated projects
