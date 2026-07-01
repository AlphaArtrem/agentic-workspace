# Accessibility Baseline

Every shared design pattern should clear a basic accessibility bar before teams build on top of it.

## Baseline Checks

- sufficient color contrast for text and controls
- visible focus states
- keyboard reachability for interactive elements
- semantic structure and labels
- meaningful alt text where imagery conveys information
- error and status messaging not conveyed by color alone
- touch targets large enough for coarse pointers

## System Implications

- Tokens should support accessible contrast pairs.
- Components should expose labels, descriptions, and error text slots or props.
- Motion should respect reduced-motion preferences when animations are meaningful.

## Review Questions

- Can the component be used without a pointer device?
- Does the design communicate state in more than one way?
- Would a team need custom accessibility fixes every time they use this pattern?
