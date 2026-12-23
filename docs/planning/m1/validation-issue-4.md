# Issue #4 validation record

**State:** API/worker foundation implemented and locally validated, pending mandatory review/user selection and merge. GitHub remains authoritative. No authentication, migrations, business routes, or real job processing is complete.

## Dependencies and clean checks

Verified registry metadata and pinned `pg` 8.23.1, Zod 4.6.7, Helmet 9.0.0, CORS 2.8.6, and their type packages. One root lockfile is maintained. The implementation follows [pg pool/client timeout behavior](https://node-postgres.com/apis/pool) and [CORS's browser-only enforcement boundary](https://expressjs.com/en/resources/middleware/cors/); no unrestricted CORS or authentication claim is made.

Executed on Node 24.21.0/npm 11.19.0, macOS arm64, against the existing isolated Postgres.app 18.1 development cluster. No instance was stopped/reset. Application SQL was limited to `SELECT 1`; the existing native helper also inspected managed-server identity and role metadata. No schema/data writes were performed.

| Command | Result |
|---|---|
| `npm ci` | Passed clean lockfile install: 319 packages installed, 322 audited, zero reported vulnerabilities. |
| `npm run lint` | Passed typed ESLint with zero warnings. |
| `npm run format:check` | Passed configured source/config/README formatting scope. |
| `npm run typecheck` | Passed both workspaces, Vite config, and API test types. |
| `npm test` | Passed 33 API tests plus 3 infrastructure safety tests; no running PostgreSQL required by the deterministic suite. Supertest needed socket permission outside the execution sandbox. |
| `npm run build` | Passed web asset build and API/worker production compilation. |
| `npm run db:check` | Passed authenticated SQL/readiness for the existing marked project cluster. |
| `git diff --check` | Passed before review. |

Initial lint checks identified unused handler parameters, unbound test methods, unnecessary async fixtures, and an idle-timer declaration. Those were corrected; the four-argument Express error-handler signature remains intact. Validation results above refer to the final source, not skipped checks.

## Deterministic coverage

- Env-file parsing, explicit environment precedence (including blank rejection), missing/read-error handling, invalid URL/origin/ports/timeouts, production HTTPS origin, and value-free diagnostics.
- Importing app/server/worker modules without listeners or signal-handler side effects.
- DB-independent liveness, ready/unready responses, concurrent shutdown guards, no-store headers, correlated safe errors, unavailable business routes, security headers and proxy setting.
- Malformed/oversized/compressed JSON, allowed/disallowed browser origins and preflight; unexpected/partially-sent response errors do not forward sensitive exceptions to Express defaults.
- In-flight readiness-query coalescing, fresh later probes, idempotent pool close, checks refused while closing, and safe idle-pool error handling. These adapter tests use mocks; they do not prove live PostgreSQL behavior.
- Single/idempotent shutdown, listener cleanup, cleanup rejection, bounded forced termination, and logger field allowlisting. Actual signals and sockets are verified separately below.

## Real process and network checks

Executed `python3 /tmp/issue4-runtime-check.py` against source entry points (`node --import tsx`) and compiled entry points (`node dist/...`) from repository/workspace working directories:

- Root `.env` resolution produced real authenticated readiness `200`; liveness returned `200` independently.
- Unknown routes returned safe JSON 404; incoming request IDs, synthetic query/header secrets, and actual local DB passwords were absent from response/log output.
- Source and compiled workers connected once, logged an explicit idle state, and terminated cleanly on SIGTERM/SIGINT without job claims.
- A disposable unavailable local endpoint produced bounded API readiness `503` with liveness still `200`; worker startup exited 1 with safe diagnostics.
- Invalid config exited 1 before an HTTP listener, reporting field names without rejected values.
- Occupied API port failed startup without affecting the other synthetic listener.
- A local TCP peer that accepted connections but never completed PostgreSQL startup caused a bounded readiness timeout, not a hung process or leaked credentials.
- Normal API/worker shutdown closed resources and exited 0; test processes were stopped after each case.

Executed `python3 /tmp/issue4-shutdown-check.py`:

- An incomplete HTTP request held open during shutdown was force-closed by the configured deadline; API exited 1 with `shutdown.timeout` within the bound.
- SIGTERM during a stalled worker startup probe completed cleanup and exited 0, without logging fake idle/job readiness or a spurious startup failure.

These helpers use disposable loopback sockets and temporary synthetic credentials for failure cases. Actual local credentials stay in ignored files and were not written into repository artifacts. Helpers are temporary execution evidence, not maintained integration-test orchestration. Their raw log files are local only.

## Scope and remaining limits

No browser/visual checks, Linux/Windows/CI validation, authentication/session/CSRF implementation, migrations, tenant-isolation workflow, uploads, SMTP, or queue processing was performed. JSON middleware is not upload handling. CORS is not authorization. The worker has no HTTP listener or ongoing DB-readiness polling; its timer only retains an idle process.

No production deployment or configuration changes were made; HTTPS termination and deliberate proxy configuration remain deployment work. Production-origin validation is not a complete production security certification. Prisma integration and migration/shadow-database design belong to #5; durable invitation/reset processing to M2; reminder/recurrence processing to M5. The local PostgreSQL cluster remains available; API/worker smoke processes have exited.

See [API contracts and setup](../../api.md) and the [local PostgreSQL guide](../../development/local-postgresql.md) for reproducible contributor commands.
