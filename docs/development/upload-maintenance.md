# Upload maintenance — issue #63

Run `npm run worker` (or `npm run start:worker` after building) with the same
private database and storage configuration as the API. `STORAGE_ENABLED=true`
enables cleanup independently of SMTP. Existing upload migrations must already
be deployed explicitly; #63 adds no migration or environment setting.

## Durable lifecycle and coordination

The API reserves an intent and its generated key before any storage write.
Receive/write failures, aborted streams, cancellation or publication/audit failures
conditionally move the intent to CLEANUP_PENDING. If the database is unavailable,
the original UPLOADING intent remains durable. A worker can recover it after the
ten-minute expiry, which exceeds the maximum 120-second receive plus 120-second
storage deadlines. No immediate unfenced deletion is performed.

Publication locks and rechecks fresh authority and request/item state under
User → Organization → Request → Item → Intent locks. It requires the original
unexpired UPLOADING token. The submission, current pointer, revisions, COMMITTED
intent and audit commit together. An uncertain commit that actually succeeded is
protected by the committed state and submission reference, including historical
versions. Cleanup claims lock only the intent and never acquire business locks.

Every pass processes at most 20 intents, one short SKIP LOCKED transaction per
claim. UPLOADING expiry, due CLEANUP_PENDING and expired CLEANING leases are
eligible; every submission reference is excluded. Claims rotate a random token,
increment attempts and expire after three minutes. External storage I/O runs
outside transactions. Acknowledgements require the matching token, an unexpired
lease checked against database wall time after locking, and no submission.
A reclaimed worker's stale success or failure cannot change cleanup state.

Retirement atomically replaces bytes with a permanent zero-byte marker in the
configured bucket. Conditional file writes cannot overwrite that marker, even
if a timed-out remote upload completes late. DELETED means file bytes have been
retired; keep the intent and marker. Never remove markers via lifecycle rules or
manual cleanup. Use the documented unversioned bucket with atomic conditional
writes. Versioned-bucket erasure and general retention remain outside this scope.

Failures retry indefinitely after 60 seconds, doubling each time to a one-hour
cap. Retry times use database wall time after the storage operation. Reserved
bytes remain charged until confirmed retirement. A database failure after
retirement leaves CLEANING durable; lease recovery safely repeats retirement.
Only database-recorded keys matching `objects/<UUID v4>` can reach storage.
Cleanup never lists the bucket or scans/deletes arbitrary objects. The database,
bucket and credentials must remain paired; changing the bucket requires an
explicit migration/recovery plan outside this command.

## Status and recovery

```sh
npm run storage:queue
```

This read-only command opens only the configured database, even when storage is
disabled. It returns `storageEnabled` and per-state `count`, `reservedBytes`, `due`
and `retried` for unresolved UPLOADING, CLEANUP_PENDING, CLEANING and FAILED rows.
Numbers are decimal strings to preserve bigint precision. `due` includes expired
upload/cleanup leases and ready retries. `retried` counts rows with prior cleanup
claims; it is not a count of terminal failures. FAILED rows are reported for
operator investigation and are not automatically retried by this worker.
Terminal COMMITTED/DELETED rows are omitted. No keys, URLs, filenames, client
identities or credentials are projected.

Monitor `upload.cleanup_failed` with these counts. Increasing pending/retried
counts require checking private service health/configuration and database
availability. Restore the same services/configuration, then let the worker retry;
do not delete intents, release reserved bytes manually, reset storage or force
COMMITTED rows into cleanup. A failed pass logs only the safe event and schedules
another pass after 60 seconds. Shutdown stops new claims, drains the active
retirement/acknowledgement, then closes storage and database under the existing
shutdown deadline. A forced interruption recovers through lease expiry.

Use synthetic documents only. Tests use guarded real PostgreSQL and controlled
storage failures; native storage tests separately verify the private adapter.
