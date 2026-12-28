# Prisma and migration workflow

Use the pinned **Prisma 7.10.1** CLI/client/adapter family. Prisma 8 uses a different API/configuration family; do not upgrade only one package or follow an unrelated latest-version banner. The pinned Node/TypeScript toolchain and existing `pg` version are retained.

## Setup and generated client

```sh
npm ci
npm run db:setup
npm run db:prepare-tests
npm run prisma:validate
npm run prisma:deploy
npm run prisma:status
```

`npm ci` runs `postinstall` code generation without connecting to PostgreSQL. The ignored client is generated under `apps/api/src/generated/prisma/` from the committed schema; compile/build includes its ESM code, while lint/format skip generated source. Never commit the client or substitute `db push` for migrations. After changing the schema, run `npm run prisma:format` and `npm run prisma:generate` before checks/builds. Code generation can run without DATABASE_URL; real runtime/migration operations cannot.

CLI configuration lives in `apps/api/prisma7.config.ts`, which selects schema/migration paths and reads root `.env` with explicit process overrides. It does not require unrelated API origin/session settings. Root tooling scripts resolve paths from their module location and invoke the pinned workspace CLI. They sanitize known URL/password values in output. Real `.env`, management state, verification state, and `.local/postgres/prisma.env` remain ignored/private.

## Local resources and permissions

`db:prepare-tests` verifies the marked local cluster from #3 and creates only:

| Resource | Owner/use |
|---|---|
| `document_collection_dev` | Existing `dcs_dev` database; never reset by integration tests. |
| `document_collection_shadow` | `dcs_dev`; dedicated disposable shadow DB for create-only migration development. |
| `document_collection_test` | Separate `dcs_test` login; disposable schema for integration checks. |

The helper marks the new role/databases for this checkout, refuses conflicting ownership/markers, preserves existing data on repeated preparation, and writes generated connection settings to private `.local/postgres/prisma.env`. The local administrator performs only management/provisioning and identity checks; Prisma/app/test data access uses the appropriate non-admin login. Neither development nor test login receives CREATEDB or role-management/superuser privileges. `dcs_test` cannot connect to the development database.

The shadow database is reserved exclusively for Prisma replay/reset. Do not store work there. Root `.env` is preserved, not populated with test/shadow credentials. The application does not need those URLs. Test/shadow preparation must precede migration development/integration commands; missing prerequisites fail rather than creating arbitrary databases.

## Reviewed migrations

- `npm run prisma:deploy` applies pending committed migrations to the verified local development target without resetting data.
- `npm run prisma:status` checks that same target.
- `npm run prisma:new -- add_invitations` runs `migrate dev --create-only` with the verified dedicated shadow URL. It may replay migrations/reset the shadow and apply pending history to the local development DB; it does not apply the newly created draft. Inspect the SQL before applying. It can produce an empty draft for custom SQL; remove an unused, unapplied draft deliberately rather than committing it accidentally.
- `npm run prisma:generate` refreshes types/client; `prisma:validate` validates schema; `prisma:format` formats the schema. None of those three commands migrates data.

Local migration wrappers refuse an application DATABASE_URL different from the marked development URL and reject a foreign explicit shadow URL. They never select targets from command-line URL arguments. They are not production deployment tooling; a later authorized deployment must explicitly design its target/secrets/approval workflow. Do not bypass the local guards with raw reset/dev CLI commands against an unrelated database.

The initial migration adds four tables, enums, indexes, and FK/text/date checks inside a transaction. Raw SQL checks are required because the Prisma schema cannot express them all. Keep the reviewed SQL alongside schema edits, and preserve applied migration history; add a new migration rather than editing a shared/applied file. The API/worker never applies migrations automatically. Startup readiness remains a schema-independent connectivity probe.

## Real PostgreSQL integration tests

**`npm run test:integration` destroys/recreates the `public` schema of the separately owned, marked local test database.** It never resets development or shadow data. Only synthetic test data belongs in that test DB.

The runner rejects production mode, wrong database/user/host/port/query overrides, foreign explicit TEST_DATABASE_URL, and an explicitly supplied application DATABASE_URL. It verifies actual managed-cluster and database ownership/markers before destructive setup, holds a test-database advisory lock to prevent overlapping runs, then applies the committed migrations from fresh state and reapplies them to verify no-op history. Constraint/Prisma transaction tests run afterward using the restricted test login. Fixtures roll back or use shared cleanup; the runner clears current identity data before releasing its lock.

```sh
npm run db:prepare-tests
npm run test:integration
npm test
npm run lint
npm run typecheck
npm run build
```

Use `npm run test:unit` for deterministic suites without a database. `npm test` now runs those suites followed by guarded real PostgreSQL integration. The separate browser command shares the same exclusive lifecycle; both fail if prerequisites/PostgreSQL are missing rather than skipping. See [the test guide](../testing/README.md). CLI overrides/guards are also covered by maintained Node tests.

## M2 demo seed

`npm run demo:setup` explicitly provisions a separately owned, checkout-marked demo target and deploys committed migrations there. `demo:seed` uses the existing Prisma/pg connection factory and Argon2id profile; it never invokes migrations or email producers. Reset retains migration history. It is separate from Prisma's implicit seed hooks and the guarded test lifecycle. See [demo commands and accounts](demo-data.md). The fixture's persistence, rollback, repeat/reset and concurrency tests run only through the existing marked integration runner.

## Runtime pool ownership

`createDatabase` returns readiness/close methods plus a typed `.client`. That Prisma client uses `PrismaPg` with the existing bounded `pg.Pool` and `disposeExternalPool: false`; there is no second unmanaged pool. Cleanup disconnects Prisma first and always ends the owned pool, even if disconnect fails. Importing the factory opens no connection. Services must finish using the client before shutdown; do not reuse it after close.

Readiness still uses bounded SELECT 1 and preserves #4's HTTP behavior. New services in #6 use the client for explicit transactions; password hashing belongs outside retryable DB transactions. Registration is implemented by #6; session endpoints remain M2.

## Dependency maintenance

The CLI dependency tree initially pinned vulnerable Effect/mysql2 versions. Scoped overrides select compatible Effect 3.22.6 and mysql2 3.27.0; generation, schema validation, migration deploy, shadow replay, and integration tests validate the exercised paths. These CLI-only fixes do not add a MySQL service. Keep the overrides documented until upstream removes the need; verify audit and workflows when changing versions. See [the validation record](../planning/m1/validation-issue-5.md) for exact results and platform limitations.

## Client schema upgrade verification — issue #29

The shared guarded integration/browser lifecycle now checks clean migration replay and unchanged redeploy, then reconstructs historical M1 in the same exclusively locked marked test schema. It inserts a synthetic owner/organization/membership/session, records the applied M1 migration via Prisma resolve, deploys the remaining committed migrations, and verifies identity/session preservation and NULL owner client scope before tests. Development/shadow databases are not reset by this phase. Failure exits before running application tests; a subsequent guarded run rebuilds the disposable test schema.

Cleanup includes clients: delete sessions, memberships, clients, then users/organizations; the runner explicitly truncates all five feature tables without CASCADE. Client constraint tests cover same-tenant references, role/client pairing, revoked-row uniqueness, restrictive deletion, transaction rollback and competing membership writes. Scoped API authorization remains #31; client CRUD/archive endpoints remain #32.

## Audit schema and transactional verification — issue #30

The new additive audit migration leaves applied M1/#29 SQL unchanged. The shared exclusive guarded runner now also reconstructs a populated pre-audit #29 schema, including archived client/revoked contact/session data, deploys remaining history and compares every existing row/field. No historical audit rows are backfilled. Existing clean replay, no-op deploy and populated-M1 checks remain. Test cleanup deletes audit events before referenced users/organizations; explicit final TRUNCATE includes all six feature tables without CASCADE.

Audit suites cover strict metadata/actor validation, tenant attribution, safe failed-login operational logging, real trigger-induced registration/login/logout audit failures, transactional rollback, zero-membership accounts, cross-account session replacement, contended repeated logout and crossed-account lock ordering. Existing login/credential-reset lock simulations remain. Chromium confirms exact persisted registration/login/replacement/logout events as well as the working mobile registration/session flow. These checks do not replace #31/#40 scoped authorization tests. Audit rows are append-only through application code, not protected from privileged SQL/test cleanup.

## Queue migration and UTC runtime — issue #16

The new additive queue migration adds tenant/account jobs and minimal account reset-token persistence, with reviewed SQL checks/partial indexes. The exclusive runner now also upgrades a populated pre-queue #30 identity/audit baseline and verifies unchanged rows; final cleanup includes both job lanes and reset tokens. Native Mailpit is required by queue integration tests (`npm run email:install`). Existing historical migrations are unchanged.

Runtime Prisma connections explicitly set PostgreSQL timezone UTC: the pinned adapter encodes datetimes without offsets and normalizes returned offsets, so relying on a non-UTC server setting shifts timestamps. This connection setting makes future writes/reads consistent without modifying historical rows. Migration management still targets only marked resources and startup never applies schema changes.
