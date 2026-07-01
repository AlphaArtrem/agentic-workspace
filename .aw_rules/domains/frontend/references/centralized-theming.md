# Centralized Theming

Design tokens should define the visual contract for the application. Components should consume semantic tokens such as `color.background`, `color.text.default`, `space.4`, and `radius.control`.

Do not scatter raw color values, arbitrary spacing, or custom focus styles across feature code. Add tokens when a new reusable design decision is needed, then document the intended use.
