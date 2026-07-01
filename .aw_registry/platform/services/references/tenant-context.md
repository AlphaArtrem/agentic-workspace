# Tenant Context

Tenant-aware services need one trusted context model that moves across request, job, and event boundaries.

## Core Fields

- tenant identifier
- actor identifier when relevant
- auth source or service identity
- request or trace identifier

## Rules

- Derive tenant identity from trusted auth or validated internal metadata.
- Include tenant context in cache keys, storage filters, and async payloads.
- Validate administrative cross-tenant access explicitly.
- Redact tenant-linked secrets and sensitive personal data from logs.

## Failure Modes

- missing tenant filter on one query path
- shared cache key without tenant prefix
- worker retries that lose tenant context
- response aggregation across mixed tenants
