# Software Engineering Principles

Prefer simple, composable units with explicit boundaries. A unit should be easy to describe, test, and replace without surprising its consumers.

Clarity over cleverness: prefer simple, predictable control flow and readable naming. If logic would be hard for a human to audit quickly, comment the intent, invariants, or decision points directly.

Single Responsibility Principle: functions, classes, and modules should do one thing well. If a unit mixes orchestration, transformation, I/O, and policy, split it until its role is easy to explain in one sentence.

DRY: extract shared behavior when repetition is real and stable. Avoid copy-paste logic across nearby files, but do not introduce abstraction so early that it hides straightforward code.

Use abstractions only when they remove real duplication, isolate volatile behavior, or match an established project pattern.

Keep commits and pull requests small enough to review with confidence. Include tests and documentation in the same change when behavior or public contracts change.
