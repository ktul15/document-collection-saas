## Goal

Implement validated configuration and API/worker entry points.

Part of M1 — Foundation and authentication groundwork (specification section 17).

## Estimate

1.5 hours; planning target, not a guarantee.

## Dependencies

- https://github.com/ktul15/document-collection-saas/issues/2
- https://github.com/ktul15/document-collection-saas/issues/3

## Expected files

apps/api/src/config/; apps/api/src/app.ts; apps/api/src/server.ts; apps/api/src/worker/; apps/api/src/middleware/; .env.example

## Scope

- Validate M1 database, origin, applicable cookie/session, and worker settings at startup. SMTP/storage settings are introduced and required with their enabled M2/M4 workflows; do not require or connect to unimplemented services in M1, and fail clearly if an enabled feature has invalid configuration.
- Add /api/v1 routing, a consistent error envelope, request IDs, sanitized logging, and basic security middleware.
- Provide liveness/readiness endpoints and graceful database/process shutdown against the native/local PostgreSQL instance from #3; Docker is not required.
- Add a separate worker entry point with clean startup/shutdown; recurring processing belongs to M5.

## Acceptance criteria

- [ ] Invalid required configuration fails clearly without exposing secrets.
- [ ] Liveness works; readiness reports database unavailability accurately.
- [ ] Worker starts independently and does not claim unimplemented job processing.

## Verification

Use Vitest/Supertest for config and health/error behavior, including database unavailable; smoke-check both entry points.

## Completion evidence

Link the implementation PR, list exact checks and results, and document remaining limitations before moving this task to Done.
