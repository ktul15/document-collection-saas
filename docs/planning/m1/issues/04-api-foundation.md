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

- Validate required configuration at startup; provide database, origin, cookie/session, storage, SMTP, and worker settings.
- Add /api/v1 routing, a consistent error envelope, request IDs, sanitized logging, and basic security middleware.
- Provide liveness/readiness endpoints and graceful database/process shutdown.
- Add a separate worker entry point with clean startup/shutdown; recurring processing belongs to M5.

## Acceptance criteria

- [ ] Invalid required configuration fails clearly without exposing secrets.
- [ ] Liveness works; readiness reports database unavailability accurately.
- [ ] Worker starts independently and does not claim unimplemented job processing.

## Verification

Use Vitest/Supertest for config and health/error behavior, including database unavailable; smoke-check both entry points.

## Completion evidence

Link the implementation PR, list exact checks and results, and document remaining limitations before moving this task to Done.
