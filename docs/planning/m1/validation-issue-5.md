# Issue #5 validation — identity and tenancy persistence

Validated locally on macOS on 2026-12-23 with Node 24.21.0, npm 11.19.0, PostgreSQL 18.1, and Prisma CLI/client/adapter 7.10.1. No production database or real documents were used.

## Automated checks

- `npm ci`: clean install succeeded, generated the ignored client through `postinstall`, and reported zero vulnerabilities. Scoped Effect/mysql2 overrides survived the clean install.
- `npm run prisma:validate`: schema valid. `DATABASE_URL='' npm run prisma:generate` also succeeded without connecting to a database.
- `npm run build`, `npm run lint`, `npm run typecheck`, and `npm run format:check`: passed.
- `npm test`: 5 infrastructure guard tests and 34 API tests passed. These tests need no database; real integration tests are excluded deliberately.
- `npm run test:integration`: 26 real PostgreSQL tests passed. The guarded runner rebuilt only the marked test schema, applied the initial committed migration, reapplied it with no pending migrations, and verified unchanged migration history. Tests cover UUID/timestamp/default behavior, unique email/membership/session keys, null/check/enum/FK constraints, restrictive deletion, session chronology, required indexes, restricted test-login access, and typed Prisma transaction rollback. Synthetic fixtures did not persist.
- `npm run prisma:deploy` and `npm run prisma:status`: initial migration applied to the managed development database; status is current. No development reset was performed.

## Runtime and safety checks

- `npm run db:prepare-tests`: provisioned separately marked test/shadow databases and restricted test login. Private generated credentials remain ignored; root `.env` was preserved.
- `npm run prisma:new -- verify_identity`: exercised dedicated shadow replay with the non-CREATEDB development login. Inspected and removed the resulting empty, unapplied validation draft; only the real initial migration remains.
- A temporary compiled-client probe ran readiness and `client.user.count()` against the test database, confirmed zero persisted users, and closed cleanly.
- Real runner calls with production mode, a development TEST_DATABASE_URL, or an explicitly supplied development DATABASE_URL all failed before reset. Development table counts and migration-history count were unchanged across these negative probes.
- Re-ran the #4 temporary runtime checks against source and compiled API/worker: authenticated readiness, liveness during unavailable/stalled PostgreSQL, safe errors/logging, invalid-config failure, occupied-port failure, graceful shutdown, forced HTTP drain deadline, and worker cancellation during startup all passed.

## Limits and follow-up

These results cover one macOS/native PostgreSQL environment. Linux CI, full API/browser test orchestration, and registration acceptance are deferred to #9, #8, and #6 respectively. No authentication endpoint, password hashing, tenant authorization service, email delivery, or domain workflow is implemented here. The schema stores password/session hashes but does not generate them. The local wrappers deliberately support only the marked development/test/shadow targets; production migration deployment needs a separate authorized workflow.
