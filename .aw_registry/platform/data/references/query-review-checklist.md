# Query Review Checklist

Use this checklist when reviewing production or product queries.

## Checks

- query is scoped by relevant tenant, time, or identifier boundaries
- limits or pagination are explicit
- timeout or execution bound exists where needed
- returned fields are constrained
- scan-heavy patterns are justified or avoided

## Review Question

- What keeps this query from becoming a broad scan under normal use?
