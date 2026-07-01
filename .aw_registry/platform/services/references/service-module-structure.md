# Service Module Structure

Use a module shape that keeps transport, domain logic, and persistence easy to reason about.

## Typical Layout

```text
feature/
  feature.controller.ts      transport or handler boundary
  feature.service.ts         domain or orchestration logic
  feature.repository.ts      storage-specific access
  dto/                       input and output contracts
  workers/                   async processors for the same domain
  __tests__/                 focused unit and integration coverage
```

## Boundary Rules

- Transport code should validate and translate, not own business rules.
- Services should coordinate use cases and dependency calls.
- Repositories should hide storage-specific query behavior.
- Shared helpers belong in explicit common modules, not in random feature folders.

## Review Questions

- Can a reviewer tell where domain logic lives?
- Are storage concerns leaking into transport handlers?
- Are contracts colocated with the boundary that owns them?
