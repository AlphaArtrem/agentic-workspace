# Task Sizing

Use these heuristics to keep slices reviewable and executable.

## Preferred Shape

- `XS`: one file or one boundary clarification
- `S`: one focused change with one proof path
- `M`: one vertical slice across a few files
- `L`: too broad unless the boundaries are unusually clean
- `XL`: planning failure; split again

## Sizing Checks

- If the title needs "and", it is probably more than one task.
- If verification changes halfway through, split the task.
- If one slice depends on future code to make sense, split or reorder it.

## Decomposition Patterns

- Read before write when the display path validates the model.
- Contracts before consumers when shared interfaces are involved.
- Core path before edge cases when the happy path proves the direction.
- Vertical slices before technical layers when user-visible value matters.

## Review Signals

- A reviewer should understand the slice purpose from the title and file scope.
- The diff should have one dominant reason to exist.
- The validation step should fit in one short command or one clear manual check.
