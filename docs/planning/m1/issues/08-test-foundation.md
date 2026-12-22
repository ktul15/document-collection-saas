## Goal

Establish isolated unit and PostgreSQL integration testing.

Part of M1 — Foundation and authentication groundwork (specification section 17).

## Estimate

2 hours; planning target, not a guarantee.

## Dependencies

- https://github.com/ktul15/document-collection-saas/issues/5
- https://github.com/ktul15/document-collection-saas/issues/6
- https://github.com/ktul15/document-collection-saas/issues/7

## Expected files

Vitest configuration; apps/api test helpers and *.test.ts; apps/web tests; Playwright configuration/smoke spec

## Scope

- Provide dedicated test-database setup, committed migration application, deterministic cleanup, and guards against production targets.
- Consolidate meaningful tests from preceding issues into reproducible root commands.
- Cover registration atomicity, relational constraints, configuration failures, and frontend form behavior.
- Add a minimal Playwright registration smoke path using synthetic data; full owner/client lifecycle E2E remains M6.

## Acceptance criteria

- [ ] Unit/integration tests run repeatedly without contaminating development data.
- [ ] Test setup refuses unsafe targets and fails if PostgreSQL is unavailable.
- [ ] No success is reported from skipped or mocked persistence tests.
- [ ] Browser smoke verifies real persisted registration while full lifecycle remains deferred.

## Verification

Run npm test against a fresh migrated test database, repeat to verify cleanup, and run the documented browser smoke command.

## Completion evidence

Link the implementation PR, list exact checks and results, and document remaining limitations before moving this task to Done.
