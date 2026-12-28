# Local PostgreSQL development

Issue #3 uses a dedicated native PostgreSQL cluster, without Docker. It reuses installed binaries and does not start/stop Postgres.app GUI databases, Homebrew services, or another project's instance. Issue #4 API/worker entry points load the root environment and probe PostgreSQL; Issue #5 adds identity schema/migrations through the [Prisma workflow](prisma.md). See the [API guide](../api.md) for readiness and shutdown.

## Prerequisites

Use the repository's Node/npm toolchain and matching PostgreSQL **18.x** server/client tools: `postgres`, `initdb`, `pg_ctl`, `psql`, and `pg_isready`. On macOS, install a [Postgres.app distribution containing PostgreSQL 18](https://postgresapp.com/downloads.html) if needed. Its [CLI documentation](https://postgresapp.com/documentation/cli-tools.html) describes the bundled tools. No system-wide PATH or login-service changes are required by this repository.

Select the tools in your current shell when they are not already available through `pg_config`:

```sh
export PG_BIN="/Applications/Postgres.app/Contents/Versions/18/bin"
"$PG_BIN/psql" --version
npm ci
npm run db:setup
```

For another native installation, set `PG_BIN` to its PostgreSQL 18 binary directory. Without `PG_BIN`, setup uses `pg_config --bindir` from PATH. All five tools must report major 18. Setup records the resolved directory for later lifecycle commands. Other majors are refused rather than opening an incompatible cluster.

Validated here on macOS arm64 using existing Postgres.app **18.1** tools; no installation or upgrade was performed. PostgreSQL 18 is a [supported major](https://www.postgresql.org/support/versioning/); use a current 18.x maintenance release for new installations. Linux/Windows and other distributions have not been validated. Run as your normal user, not root.

## Project resources

| Setting | Value |
|---|---|
| Listener | `127.0.0.1:55432`; no Unix-domain socket or external listener |
| Development database | `document_collection_dev` |
| Development role | `dcs_dev`, database owner with no superuser/createdb/createrole/replication/bypass-RLS privileges |
| Bootstrap administrator | `dcs_local_admin`, private to this project's cluster; never use its credentials in the API |
| Data | `.local/postgres/data/`, ignored, with project-owned state under `.local/postgres/` |
| Authentication | SCRAM-SHA-256; generated random development passwords |
| Connection configuration | Generated root `.env` and `.local/postgres/connection.env` |
| Local log | `.local/postgres/server.log`; inspect locally if setup fails |

Setup uses [initdb](https://www.postgresql.org/docs/18/app-initdb.html) and [pg_ctl](https://www.postgresql.org/docs/18/app-pg-ctl.html). Credentials are generated into mode-600 files; the local cluster directory is mode 700. Never commit `.env`, `.pgpass` files, state, logs, or database data. Logs may contain SQL error context and must remain private.

The committed `.env.example` is a placeholder reference, not a usable connection string. Do not copy it over a generated `.env`. Setup creates `.env` only if absent and never overwrites an existing file. If you already have `.env`, manually merge the `DATABASE_URL` from `.local/postgres/connection.env` without printing it in logs or chat. The local helper connects using its private state/passfiles, independently of `.env`; the #4 API/worker configuration loader validates and uses the intended application URL.

Repeated setup preserves cluster data and the generated password; it restores the project role's required attributes and ensures the database owner is correct. It refuses existing unmarked directories or unexpected database ownership rather than resetting them. A failed partial initialization is preserved for inspection, never automatically deleted. Run only one lifecycle/setup command at a time.

## Lifecycle

Run from the repository root:

```sh
npm run db:setup    # First setup; later runs are non-destructive
npm run db:check    # Readiness plus authenticated SQL and role checks
npm run db:status   # Returns exit 3 when stopped
npm run db:stop     # Clean fast shutdown of this cluster only
npm run db:start    # Start existing project cluster
npm run db:restart # Stop/start while preserving data
```

The helper controls only the fixed project data directory, database, role, host, and port. It ignores inherited libpq `PGHOST`, `PGPORT`, `PGDATA`, `PGDATABASE`, `PGUSER`, service, and options settings; `DATABASE_URL` never selects a management/reset target. The checkout marker, server-reported data directory, address, port, and administrator are checked before lifecycle mutations. Symlinked management paths are refused. Port 55432 must be available; the helper fails without stopping another service if it is occupied.

The cluster runs in the background until `db:stop` or machine shutdown. It does not auto-start at login. `db:restart` disconnects sessions to this project cluster and rolls back active transactions; other instances are untouched.

## SQL connection check

With PostgreSQL 18 `psql` on PATH, use the generated passfile rather than putting a password in the command line:

```sh
PGPASSFILE="$PWD/.local/postgres/app.pgpass" \
  psql -X -w -h 127.0.0.1 -p 55432 -U dcs_dev -d document_collection_dev \
  -c 'SELECT current_database(), current_user, 1;'
```

If `psql` is not on PATH, use `"$PG_BIN/psql"` in that command. For an interactive session omit `-c`. Do not use this development login or plaintext loopback transport for a remote/production database.

## Destructive reset — separate, manual action

**The following deletes all contents of `document_collection_dev` and disconnects its sessions.** Do not run it to start, stop, reconnect, or apply migrations. Back up any development work you need first.

```sh
npm run db:reset -- --confirm=document_collection_dev
```

Reset recreates only the fixed development database in the marked cluster; it does not remove the cluster or affect other databases. The exact confirmation is required, `NODE_ENV=production` in the helper process environment is rejected (the helper does not load `.env`), and the managed-server identity is verified before DROP/CREATE. There is no arbitrary URL, host, database, or data-path argument. Refusal cases are automated tests. The destructive success path was deliberately not executed against the development database during issue #3 verification.

Do not bypass a marker/path/ownership error by editing it or deleting `.local/`. A moved/copied checkout or missing metadata requires deliberate recovery/export, not automatic reset. Issue #5 provides `npm run db:prepare-tests` for marked test/shadow databases. `dcs_dev` still lacks CREATEDB; the dedicated shadow is configured explicitly. The separate integration command can reset only its restricted test schema; it never calls this development reset.

## Synthetic demo database

Issue #37 adds separate `document_collection_demo`/`dcs_demo` resources in the same marked cluster through explicit `demo:setup`, `demo:seed` and exactly confirmed `demo:reset` commands. These never seed or reset development/test/shadow databases. See [demo data](demo-data.md) for additional role/database markers, private password provisioning, accounts and reset limitations.

## Troubleshooting and handoff

- **Tools missing/wrong major:** select an installed PostgreSQL 18 directory with `PG_BIN` before first setup. Never point PostgreSQL 19 at 18 data. Existing setup uses the recorded binary path; keep those tools available.
- **Port occupied:** inspect the listener with `lsof -nP -iTCP:55432 -sTCP:LISTEN`; do not kill an unknown process. Resolve the conflict before rerunning setup/start.
- **Not running:** use `db:status`, then `db:start`. Inspect the ignored local server log if startup fails; diagnostics intentionally avoid printing SQL or credentials.
- **Authentication failure:** ensure private passfiles exist and have mode 600. Rerun setup for this marked project cluster; never replace system authentication rules with trust.
- **Existing `.env`:** preserve it and merge the generated local URL deliberately. No application readiness is claimed merely because the helper's DB check passes.

See the [issue #3 validation record](../planning/m1/validation-issue-3.md) for actual checks. Issue #4 provides application config/readiness, #5 provides schema/migrations and guarded schema verification, and #8 supplies isolated integration-test database orchestration. Never run tests/seeds/reset against production or unrelated databases. SMTP/email remains [M2 #16](https://github.com/ktul15/document-collection-saas/issues/16); private storage remains [M4 #17](https://github.com/ktul15/document-collection-saas/issues/17). Neither is needed for this local database setup.
