# Manual request idempotency maintenance

Issue #51 reuses the #50 request/snapshot/idempotency schema. No new migration, environment variable, service or package is required. Apply existing committed migrations explicitly using the guarded Prisma workflow; API/worker startup never migrates.

Run the existing `npm run worker` (or compiled `npm run start:worker`) to clean expired idempotency receipts. A scan starts after the startup database probe, independently of SMTP enablement, then repeats 60 seconds after the previous scan settles. Each scan deletes at most 100 expired rows using the expiry/id index and SKIP LOCKED. More than one worker is safe. A failed scan logs only `idempotency.cleanup_failed`, then retries next minute. Graceful shutdown cancels future scans and drains the current bounded query before closing the database; the existing shutdown deadline still applies.

Cleanup removes retry receipts only. Requests, immutable item definitions and audits remain intact. Stopping the worker can grow expired-key retention; request creation still replaces an expired key transactionally. No manual database reset is needed. Replays use the original receipt for 24 hours and require fresh staff authorization. See the [API contract](../api.md#manual-request-creation--issue-51) and [ADR](../decisions/0007-manual-request-snapshots-idempotency.md).

Tests use synthetic data via `npm run test:unit` and the exclusive marked `npm run test:integration` lifecycle. Integration resets only its dedicated disposable schema; read [PostgreSQL](local-postgresql.md) and [Prisma](prisma.md) before database operations. Notification production is deferred to M3.07, and no new-request email is sent by #51.
