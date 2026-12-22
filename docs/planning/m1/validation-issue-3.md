# Issue #3 validation record

**State:** Native/local PostgreSQL setup and implementation checks completed; senior review/user selection and merge remain pending. GitHub issue/project state is authoritative. No application database workflow is claimed complete.

## Environment and selection

Existing Postgres.app **18.1** tools were found on macOS arm64 at `/Applications/Postgres.app/Contents/Versions/18/bin`. `psql`, `pg_ctl`, `initdb`, `postgres`, and `pg_isready` versions were checked. The implementation reuses these binaries without installation, upgrades, GUI-service changes, or changes to global service configuration.

The helper requires matching PostgreSQL **18.x** binaries and records the resolved location. PostgreSQL 18 is a [supported major](https://www.postgresql.org/support/versioning/); new installations should select a current 18.x minor. This work tested the existing 18.1 installation rather than claiming it is the current minor. See the [Postgres.app downloads](https://postgresapp.com/downloads.html) and [CLI guide](https://postgresapp.com/documentation/cli-tools.html) for native setup options. Other distributions, Linux, Windows, and CI have not been validated.

## Created local resources

- Repository-isolated cluster: ignored `.local/postgres/data/`; listener `127.0.0.1:55432`, no Unix socket, no automatic login service.
- Project database: `document_collection_dev`; owner/login: `dcs_dev`, without superuser, createdb, createrole, replication, or bypass-RLS privileges.
- Bootstrap administrator and private management state belong only to this cluster. The application URL uses the project role, not the administrator.
- Generated credential/state/passfiles and root `.env` have mode 600. Cluster/local directories have mode 700. Nothing containing generated credentials is tracked or printed.
- `.env.example` contains placeholders only. Root `.env` was created because it did not already exist; later setup preserved it byte-for-byte.

## Executed checks

| Command/check | Result |
|---|---|
| `npm run db:setup` | Passed: initialized the private cluster, authenticated role/database setup, generated local connection files. |
| `npm run db:status` / `npm run db:check` | Passed readiness, server ownership, role attributes, and authenticated `SELECT` against the project DB. |
| Wrong-password SQL connection | Rejected by password authentication; successful connections use private passfiles. |
| SQL server settings | Verified loopback listener, empty Unix socket directory, SCRAM-SHA-256 setting, expected database and user. |
| `npm run db:restart` | Passed; synthetic probe data survived. |
| Repeated `npm run db:setup` | Passed; synthetic data and the existing `.env` were unchanged. |
| `npm run db:stop`, `db:status`, `db:start` | Passed; stopped status returned exit 3; restart restored authenticated readiness. |
| `npm run db:reset` without confirmation | Refused, no destructive operation executed. |
| Reset with confirmation and `NODE_ENV=production` | Refused before loading/connecting to the project cluster. |
| Reset with confirmation but mismatched checkout marker | Refused before SQL; original private marker was restored. |
| Startup with port 55432 occupied by a synthetic listener | Refused; the other listener remained alive. Project cluster was started after releasing the test listener. |
| Inherited invalid libpq target/options variables | Ignored by the management helper; only the marked project database was checked. |
| File permissions / `git check-ignore` | Passed for credentials, environment, and cluster data; `.env.example` remains trackable. |
| Credential scan | No generated credential value occurs in changed or untracked non-ignored repository files. |
| `npm run lint` | Passed after removing an unused import during development. |
| `npm test` | Passed: three infrastructure safety tests and two API smoke tests. These tests do not require a running database; Supertest needed local socket access outside the execution sandbox. |

Actual database checks were run with local socket permission. `python3 /tmp/issue3-postgres-check.py` verified the SQL, persistence, idempotence, permissions, reset refusals, ignored inherited connection settings, lifecycle, and credential containment. `python3 /tmp/issue3-safety-check.py` additionally checked marker mismatch and occupied-port safety. These are temporary local verification helpers, not the maintained integration suite planned in #8.

An initial management identity check encountered PostgreSQL's `/32` suffix from casting an inet address to text. It was corrected to use `host(inet_server_addr())`; setup and subsequent ownership checks passed. No other instance was managed or queried.

## Data cleanup and limits

The uniquely named synthetic probe table was removed after restart verification, leaving no public application tables. The destructive successful reset was deliberately not run; confirmation, production-mode, and ownership refusal paths were verified instead. Node's maintained safety tests also cover existing/dangling symlink refusal and early CLI reset denial.

No Prisma schema/migration, shadow database, application DB connection, API readiness endpoint, integration-test database orchestration, SMTP, object storage, or Docker was introduced. No application source/dependency changes were needed; only root helper/test scripts changed. Application typecheck/build results remain in issue #2's validation record; they were not rerun solely for this infrastructure helper. Formatting, documentation/secret checks, and final whitespace/review results are recorded before commit.

The dedicated project cluster is left running for #4/#5; stop it with `npm run db:stop`. Root API config loading/validation belongs to #4, schema/migrations to #5, and isolated integration-test orchestration to #8. Read the [setup guide](../../development/local-postgresql.md) before any reset or manual database operation.
