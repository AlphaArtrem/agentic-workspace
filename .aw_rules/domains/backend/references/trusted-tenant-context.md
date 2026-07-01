# Trusted Tenant Context

Tenant and account identifiers should come from authenticated server-side context or a verified internal token. Do not trust identifiers supplied directly by clients unless the server authorizes the caller for that scope.

Propagate trusted context through service clients, jobs, events, cache keys, and database queries so cross-tenant reads and writes cannot occur silently.
