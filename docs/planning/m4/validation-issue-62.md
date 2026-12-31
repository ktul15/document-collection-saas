# Issue #62 — bounded uploads and immutable replacements

Local verification: 2026-12-31, macOS arm64, Node 24.21.0/npm 11.19.0.

## Scope

CLIENT-only multipart submission POST with Origin/CSRF before file consumption,
revision-bound immutable publication, signature/type checks, unlinked private disk
spooling, configurable atomic upload reservations and durable worker cleanup.
Requires the new additive reservation migration, enabled private storage and worker.
No development migration deployment, browser/UI workflow or Git/GitHub mutation.

## Actual checks

- `npm run prisma:format`, `npm run prisma:generate`, `npm run prisma:validate`: passed;
  schema/migration inputs were unchanged by review fixes, so these were reused.
- `npm run lint`, `npm run typecheck`, `npm run format:check`, `git diff --check`: passed.
- `npm run test:unit`: passed (30 infrastructure, 138 web, 231 API tests).
- `npm run build`: API/web passed; existing web chunk-size warning remains.
  After the transport fix, `npm run build --workspace @document-collection/api`
  passed; unchanged web build was reused.
- `npm run db:start`, `npm run db:prepare-tests`: marked cluster/resources
  started/prepared; development was never reset or migrated.
- `npm run test:integration`: final guarded run passed all 303 tests in 21 files,
  including migration replay/no-op/historical upgrades. No repeated database run
  was needed for the final transport-only change (integration uses a controlled
  streaming adapter); native tests validate that real adapter.
- `npm run test:storage`: all 5 real native storage tests passed, including
  repeated retirement of existing/absent keys and same-client operations after
  rejected conditional PUTs.

Review-fix validation caught an existing aborted-socket reuse problem: an early
conditional PUT rejection could cause ECONNRESET on the next same-client operation.
Bounded non-keepalive HTTP/HTTPS agents now prevent reuse, preserving no automatic
upload retries. Only an allowlisted transport code was inspected; temporary
diagnostics were removed. A raw multipart regression fixture was corrected to
remove an unintended leading newline from the synthetic file body.

Integration uses real PostgreSQL and a controlled streaming storage adapter;
native tests separately exercise real private storage. This is not a combined
PostgreSQL-to-MinIO browser lifecycle test. Lock-wait tests observe actual
PostgreSQL contention rather than relying on timing sleeps. Browser tests were
not run because no UI lifecycle changed. No production/remote provider, proxy,
malware scan, load test or CI result is claimed.

## Review and delivery

The user selected all nine initial findings. All fixes were applied and the
senior-code-reviewer rechecked the complete 31-file change set with no new findings.
The user owns issue/project updates, staging, commits, pushes, PRs, CI monitoring
and merges. No Git/GitHub mutations were performed.

## Modified files

| File | Change |
|---|---|
| `.env.example` | Upload timeout, concurrency, attempt and byte-budget defaults. |
| `README.md` | Upload setup/API entry and current storage workflow boundaries. |
| `apps/api/package.json` | Pin Busboy and its types. |
| `package-lock.json` | Lock the multipart dependencies. |
| `apps/api/prisma/schema.prisma` | Durable reserved byte amount and budget query indexes. |
| `apps/api/prisma/migrations/20261231120000_upload_reservations/migration.sql` | Add reservation column/check/indexes without changing applied migrations. |
| `apps/api/src/config/uploads.ts` | Validate configurable upload admission controls. |
| `apps/api/src/config/environment.ts` | Load upload settings into runtime config. |
| `apps/api/src/app.ts` | Mount submission routes and permit If-Match in CORS. |
| `apps/api/src/server.ts` | Wire private storage/upload service, deadline and storage shutdown. |
| `apps/api/src/worker/index.ts` | Run durable upload cleanup with independent storage ownership. |
| `apps/api/src/middleware/errors.ts` | Safe upload validation/type/timeout/failure envelopes. |
| `apps/api/src/runtime/logger.ts` | Allowlist safe cleanup-failure event. |
| `apps/api/src/modules/audit/audit-events.ts` | Validate sanitized upload audit event. |
| `apps/api/src/modules/audit/audit-query.ts` | Support upload-event/entity filtering. |
| `apps/api/src/modules/submissions/routes.ts` | Authenticated multipart endpoint and expected item revision. |
| `apps/api/src/modules/submissions/upload-body.ts` | Bounded multipart parsing, private spool and file validation. |
| `apps/api/src/modules/submissions/upload-spool.ts` | Protect private spool initialization and failure cleanup. |
| `apps/api/src/modules/submissions/upload-service.ts` | Orchestrate reservation, storage, publish and compensation. |
| `apps/api/src/modules/submissions/upload-store.ts` | Fresh locked authority, atomic budgets and immutable publication. |
| `apps/api/src/modules/submissions/upload-cleanup.ts` | Bounded durable fenced cleanup/retry and worker lifecycle. |
| `apps/api/src/infrastructure/storage/object-storage.ts` | Fence failed keys with atomic empty markers and prevent aborted socket reuse. |
| `apps/api/tests/storage-retirement.test.ts` | Reproduce delayed remote PUT completion after timeout and verify fencing. |
| `apps/api/tests/storage-native.test.ts` | Verify real marker retirement and same-client recovery after conflicts. |
| `apps/api/tests/upload-spool.test.ts` | Fault-inject spool open/unlink/rmdir failures and verify cleanup. |
| `apps/api/tests/upload-body.test.ts` | Multipart, signature, bounds, timeout and abort regressions. |
| `apps/api/tests/integration/uploads.test.ts` | Real database upload authorization, races, rollback and cleanup. |
| `docs/api.md` | Endpoint, error, admission and reconciliation contracts. |
| `docs/development/storage.md` | Reflect implemented upload and cleanup integration. |
| `docs/testing/README.md` | Explain upload test scope and native-storage boundary. |
| `docs/planning/m4/validation-issue-62.md` | Actual validation evidence, limitations and review/delivery gates. |

## Selected findings resolved

1. **P1:** Retire eligible failed-upload keys with permanent zero-byte markers.
   Conditional file creation cannot overwrite them, regardless of remote settling
   time. DELETED intents retain marker identity while releasing document bytes.
2. **P2:** Recheck authority after Item locks and immediately before reserve/publish
   writes after all remaining locks; test expiry during Item and Intent waits.
3. **P2:** Reject already-aborted/destroyed streams before receiving, after admission,
   and during listener setup; verify abort during a reservation lock wait.
4. **P2:** Stop cleanup admission before each claim and drain only current work.
5. **P2:** Exercise persisted second-tenant resources and mismatched same-tenant
   request/item pairs, verifying no reservation/storage writes.
6. **P3:** Cover every independent admission control, cross-organization account
   usage, rolling-hour expiry and older unresolved byte reservations.
7. **P3:** Emit safe cleanup-failure events for retirement retries, without keys.
8. **P3:** Protect spool initialization with handle/path cleanup and preserve the
   original error; fault-inject open/unlink/rmdir failures.
9. **P3:** Remove ineffective Busboy options; document/test its fixed 16 KiB header
   bound and first 1999 retained header pairs.

Retirement requires an unversioned bucket with atomic conditional-write semantics,
verified with the pinned native MinIO service. Keep marker objects indefinitely;
no lifecycle rule may erase them while producers might remain in flight. Markers
contain no document bytes but retain minimal object metadata. Versioned-bucket
erasure/provider lifecycle provisioning remains outside this local setup.
