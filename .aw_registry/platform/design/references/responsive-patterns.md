# Responsive Patterns

Responsive systems should describe how structure changes, not just where breakpoints exist.

## Common Patterns

- stack to columns as space increases
- collapse secondary navigation or move it behind a trigger
- reduce visual density on narrow screens
- preserve reading order when layout changes
- keep actions reachable without horizontal scrolling

## Design-System Expectations

- Breakpoints should be named and consistently reused.
- Spacing and type scales may adapt, but should still come from shared tokens.
- Components should define how they behave in compact, regular, and expanded contexts.

## Review Questions

- What happens to this layout at the smallest supported viewport?
- Does the design preserve hierarchy when columns collapse?
- Are there overflow or tap-target problems in dense states?
