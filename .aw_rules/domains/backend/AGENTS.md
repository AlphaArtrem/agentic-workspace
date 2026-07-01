# Backend Rules

- Validate request bodies, query parameters, events, and job payloads at boundaries.
- Use typed service interfaces and explicit error mapping.
- Preserve trusted tenant, account, and user context across service calls, workers, and jobs.
- Use structured logging through the project-approved logger.
- Add timeouts, retry limits, and redacted logs around external integrations.

References:

- `references/trusted-tenant-context.md`
