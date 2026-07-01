# Design Tokens

Tokens are the shared language for visual decisions that should remain consistent across teams and implementations.

## Core Token Families

- color
- typography
- spacing
- radius
- elevation
- motion
- breakpoint

## Guidelines

- Prefer semantic tokens for interface usage, such as `surface-default` or `text-muted`, over raw palette values.
- Keep component styling mapped back to tokens instead of inventing local one-off values.
- Use tokens for state styling too, not just the resting state.

## Review Questions

- Can this visual value be explained as part of the shared system?
- Is the token name describing intent rather than a one-screen implementation detail?
- Are light and dark surfaces both represented where needed?
