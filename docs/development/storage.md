# Private local storage — issue #17

Use synthetic documents only, visibly marked “DEMO — NOT REAL FINANCIAL DATA.” This establishes private S3-compatible storage for M4; issue #62 adds submission uploads, application authorization and bounded durable cleanup; see the [upload contract](../api.md#bounded-client-uploads--issue-62). Docker and paid/remote services are not required or selected.

## Native service and lifecycle

Use README's pinned Node/npm. `storage:install` downloads the official MinIO `RELEASE.2025-09-07T16-13-09Z` artifact and checks its pinned SHA-256 before execution. Supported artifacts are macOS arm64 and Linux x64; only macOS arm64 was exercised here. This historical native release is a local synthetic-development dependency, not a recommended production deployment. Source/license: [official release](https://github.com/minio/minio/releases/tag/RELEASE.2025-09-07T16-13-09Z), GNU AGPLv3. The S3 client is pinned `@aws-sdk/client-s3` 3.1200.0 with `@smithy/node-http-handler` 4.14.3 in the API workspace and root lockfile. No MinIO client binary or global package installation is needed.

```sh
npm run storage:install
npm run storage:setup
npm run storage:start
# In another terminal, with the foreground process running:
npm run storage:check
```

Start binds loopback only, checks both service/console ports before spawning, initializes the bucket without removing existing objects, removes any anonymous bucket policy, and verifies anonymous list/object denial before printing `storage.ready`. The browser console is disabled. Ctrl+C/SIGTERM shuts down that child; a five-second grace period is followed by a forced stop if necessary. There is no daemon, login service or PID-based kill command. Restart by running `storage:start` again; files persist. `storage:check` also reapplies the private bucket policy and probes anonymous denial; this is a management command, not a read-only status command.

| Lane | Endpoint | Reserved console port | Bucket | State |
|---|---|---|---|---|
| development | `http://127.0.0.1:19000` | 19001 | `dcs-development` | `.local/storage/development/` |
| test | `http://127.0.0.1:19010` | 19011 | `dcs-test` | `.local/storage/test/` |
| demo | `http://127.0.0.1:19020` | 19021 | `dcs-demo` | `.local/storage/demo/` |

Pass `-- test` or `-- demo` to setup/start/check to select that fixed lane. Each lane has its own service process, generated credentials, bucket and data directory. Application `STORAGE_*`/database variables cannot redirect management/reset operations. Local root credentials administer only that lane's dedicated service; never reuse them remotely. A deployed application must instead receive a restricted bucket-scoped service identity and HTTPS; production service provisioning is outside #17.

Ignored `.local/storage/` contains the verified binary, mode-700 directories, mode-600 `owner.json` and `connection.env`, persistent `data/`, and private server logs. Credentials never go to command arguments, browser bundles, response DTOs or public logs. Management rejects production mode in either the process or root `.env`, copied/foreign checkout markers and symlinked managed paths. Install/setup/check/reset share an exclusive management lock. Start and reset additionally acquire the same per-lane service lock; start holds it until the child exits, and reset holds it through guard checks and deletion. This excludes reset even before a starting service binds its ports. Unexpected occupied ports fail without stopping their listener. Setup must precede start.

Do not delete a lock to bypass a live operation. If a hard kill leaves a stale lock, verify that no corresponding helper or native service is running and inspect private state before manually removing only that stale lock. Do not remove owner markers or edit credentials as a recovery shortcut. No automatic reset/recovery runs at startup. CLI diagnostics contain allowlisted `STORAGE_*` reason codes for locks, ownership, confirmation, ports, checksum and prerequisite failures; raw exceptions and credential values remain private.

## Application configuration

Setup writes `.local/storage/<lane>/connection.env`, preserving generated credentials on repeated setup. It never replaces root `.env`. Deliberately merge the desired lane's six settings into private root `.env`, or export them for the API/worker process; explicit environment values take precedence. Keep the browser environment free of these credentials. Dedicated native tests read their own test lane metadata and never read a developer's storage environment.

| Variable | Contract |
|---|---|
| `STORAGE_ENABLED` | Exact `true`/`false`, default false. Disabled ignores unused storage settings. |
| `STORAGE_ENDPOINT` | Required when enabled; HTTPS origin or local loopback HTTP origin; no credentials, path, query or fragment. Production requires HTTPS. |
| `STORAGE_REGION` | Default `us-east-1`, 1–64 lowercase letters/digits/hyphens. |
| `STORAGE_BUCKET` | Required, 3–63 lowercase letters/digits/hyphens, alphanumeric ends. |
| `STORAGE_ACCESS_KEY` / `STORAGE_SECRET_KEY` | Required, 16–128 / 32–128 characters. Generate locally; example values are placeholders. |
| `STORAGE_TIMEOUT_MS` | Integer 100–120000, default 30000; total operation deadline, including stream consumption. |
| `STORAGE_MAX_FILE_BYTES` | Integer 1–20971520, default 20 MiB. May lower the MVP cap. |

API and worker validate enabled configuration at startup. No connection is opened on module import. The internal `createObjectStorage(config.storage)` factory owns a bounded S3 client; callers must close it after operations/streams drain. The client uses bounded non-keepalive HTTP/HTTPS agents (eight sockets per
protocol) so aborted conditional uploads cannot poison a subsequent operation.
This trades connection reuse for predictable failure isolation. Its `check` verifies authenticated bucket access; HTTP readiness remains the existing database-only contract and does not verify storage health. Disabled operations throw `STORAGE_UNAVAILABLE`, rather than pretending to persist files. The #62 upload route maps disabled storage to 503; download/history APIs remain separate work.

## Adapter boundary for subsequent M4 issues

`newStorageKey()` returns a random UUID key with no filename or tenant metadata. `put(key, readable, size, mediaType)` requires a known positive bounded size and PDF/JPEG/PNG declared type, enforces exact byte count with backpressure, and uses conditional create (`If-None-Match: *`) so historical bytes cannot be overwritten. Streaming errors cancel the request; no automatic retries replay a consumed body. `get(key)` returns a readable, length and type; callers must consume or destroy the readable. Transport errors use safe codes, including errors after headers. `retire(key)` atomically writes a permanent zero-byte marker to an eligible
unreferenced key. Uploads use conditional creation, so delayed file writes cannot
overwrite the marker. Cleanup marks the durable intent DELETED only after this
acknowledgement; failed/lost acknowledgements retry while retaining reserved
bytes. This requires an unversioned bucket and atomic conditional-write semantics.
Do not expire/delete retirement markers through a bucket lifecycle rule.
`delete(key)` remains an internal idempotent primitive for isolated test teardown;
application upload cleanup uses retirement rather than bare deletion. `close()` releases sockets.

The adapter is trusted infrastructure, not an authorization boundary. #62/#64 must freshly authorize the tenant/client/request/item/version before object access, validate actual signatures, stream safe attachments and avoid disclosing keys. Keys may be reserved and stored in durable intents before upload. All external storage I/O stays outside retryable database transactions. A failed or uncertain put/DB commit is not a submission success: #62/#63 must use the reserved key, durable intent, fencing and bounded reconciliation to delete only eligible unreferenced objects. Do not add unconditional delete-on-error that could remove a previously committed object. #60 owns persistence; #65 owns current-version review and atomic completion. No cross-tenant application download or DB-compensation acceptance is claimed by #17's storage-only tests.

## Explicit destructive development reset

Stop the foreground development service first. Back up synthetic work if needed. This command removes only the marked development lane's object data and recreates its empty directory; credentials/marker remain unchanged. It does not touch any database, test/demo data or binary. Resetting test/demo via this command is deliberately unsupported.

```sh
npm run storage:reset -- development --confirm=dcs-development-storage
```

Reset refuses production, missing/exactly wrong confirmation, foreign/unmarked paths, occupied development ports and descendant/dangling symlinks. Reset is never required for startup, restart, repeat setup or running tests. The destructive success path is not exercised against existing development data.

## Verification

After static checks and `storage:install`, run `npm run test:storage`. It provisions only fixed test/demo metadata, starts/stops its own test service, writes uniquely keyed marked synthetic bytes, removes only those test objects, and leaves other test objects intact. It refuses an existing test listener. These tests use real native MinIO, not a mock that claims persistence. They cover private round-trip, immutable collision, anonymous list/existing-object denial, foreign credentials, idempotent initialization, restart persistence, missing/idempotent deletion, invalid/stalled upload streams, stalled download deadlines and unavailable-service failure, plus real-service reset lock exclusion. Deterministic infrastructure tests use isolated temporary checkout fixtures for exact confirmation, ownership, managed/descendant/dangling symlinks, occupied-port preservation, shared-lock exclusion, safe diagnostics and forced shutdown of an unresponsive child. Fixture port probes use ephemeral listeners, so default unit checks can run while development storage is active; the CLI retains fixed ports and real occupancy checks. Run it separately from `npm run test:unit`; no native download or storage service is added to default unit tests or existing CI in this issue.

See [issue #17 validation](../planning/m4/validation-issue-17.md) for actual results and limitations. Future M4 application isolation, signature checks and storage/DB failure compensation remain acceptance gates in #62–#64/#70.

## Upload recovery — issue #63

The existing worker reconciles only durable upload intents in bounded batches,
including with SMTP disabled. Use `npm run storage:queue` to inspect safe counts.
See [upload maintenance](upload-maintenance.md) for leases, backoff, failure
recovery, ownership boundaries and retained empty-marker semantics. No migration,
dependency, environment variable or additional service is introduced by #63.
