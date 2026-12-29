# Local email and durable delivery

Issue #16 adds a native loopback-only Mailpit sink and PostgreSQL-backed delivery foundation. Issue #33 adds invitation producers/acceptance and real delivery eligibility; issue #34 adds account reset producers, confirmation and real delivery eligibility. Registration generates no invitation/reset email; authorized invitation creation enqueues real invitation mail. No Docker or external mail provider is configured.

## Install and lifecycle

Use Node 24.21.0/npm 11.19.0. From the repository root:

```sh
npm run email:install
npm run email:start
npm run email:status
# UI: http://127.0.0.1:8025 ; SMTP: 127.0.0.1:1025
npm run email:stop
# Separate destructive sink-only cleanup, after stopping:
npm run email:cleanup
```

`email:install` downloads Mailpit **v1.35.1**, checks the pinned release SHA-256 and extracts only the executable into ignored `.local/email-bin/`. Supported pinned archives: macOS arm64 (`b4a10f859ceaef30f19aa320571a4ea0c885d127e67dcede2bb4da66dd15443a`) and Linux amd64 (`f4c0d62fcb32faa9747037990dc7667a255224055c9ed482511448fd85e94e20`). Other platforms fail explicitly. Installation requires GitHub download access; it does not install global services or require sudo. To inspect the installed version without a network check, use `.local/email-bin/mailpit version --no-release-check`.

The helper binds SMTP/UI explicitly to 127.0.0.1, checks free ports and SMTP greeting/UI readiness, records checkout ownership and process identity, and stops only the matching owned PID. Start is idempotent when that process is ready. Start/stop/cleanup mutations are serialized by an exclusive private sibling `.lock` file, including competing processes. The lock is outside the removable sink directory and is released only by its inode owner. A leftover lock after abrupt termination fails closed; inspect its recorded PID/root and verify that owner has stopped before deliberately removing only that lock. Never remove a live or foreign lock. Status exits 3 when stopped; malformed/foreign state fails. It refuses symlinked state paths, unmarked existing directories, occupied ports and foreign processes. Do not bypass a refusal by replacing markers or stopping an unknown listener.

Messages persist in private ignored `.local/email/messages.db` across sink restarts, with a maximum of 100 messages and age 24 hours. The sink is started with a controlled environment that excludes inherited Mailpit relay, forward and webhook configuration. No external relay is enabled. Cleanup deletes only the marked stopped sink directory and refuses symlink descendants. It leaves PostgreSQL, root `.env`, the binary and unrelated processes untouched. Mailpit has no global auto-start service here.

Sink mail contains readable test bearer links. Use synthetic `example.test` recipients only; never expose the UI, upload captured bodies/traces or use real client documents. The main API's CORS/session policies do not protect Mailpit's separate local UI.

## Application configuration

Email is disabled by default. Existing API/auth flows and a disabled worker need no SMTP or payload key. Explicit enabled configuration requires:

| Variable | Value / bound |
|---|---|
| EMAIL_ENABLED | Exact `true` or `false`; default false. |
| SMTP_HOST / SMTP_PORT | Loopback literal `127.0.0.1` or `::1` and port 1–65535; use 127.0.0.1:1025 with the helper. |
| EMAIL_FROM | Single valid email address; use `no-reply@example.test`. |
| EMAIL_PAYLOAD_KEY_ID | Active key name, 1–32 letters/digits/underscores/hyphens. |
| EMAIL_PAYLOAD_KEYS | Private JSON object mapping 1–8 key names to independent 32-byte keys encoded as 64 lowercase hex characters. Active key must exist. |
| EMAIL_POLL_MS | 100–60000; default 5000. |
| EMAIL_LEASE_MS | 30000–300000; default 60000. |
| EMAIL_SEND_TIMEOUT_MS | 100–20000; default 2000. Must leave more than 1000 ms within SHUTDOWN_TIMEOUT_MS, default 5000. |
| EMAIL_MAX_ATTEMPTS | 1–10; default 5. Snapshotted into newly enqueued jobs. |

Provision keys outside the database/repository and share the same configuration between API and worker. Never reuse CSRF/session secrets. For a fresh local `.env` whose email variables are all absent, this example appends settings without printing the key or replacing existing database credentials:

```sh
node --input-type=module <<'JS'
import { randomBytes } from 'node:crypto';
import { readFileSync, appendFileSync, chmodSync } from 'node:fs';
import { parseEnv } from 'node:util';
const existing = parseEnv(readFileSync('.env', 'utf8'));
const names = ['EMAIL_ENABLED', 'SMTP_HOST', 'SMTP_PORT', 'EMAIL_FROM', 'EMAIL_PAYLOAD_KEY_ID', 'EMAIL_PAYLOAD_KEYS'];
if (names.some((name) => existing[name] !== undefined)) throw new Error('Reconcile existing email settings deliberately.');
const keys = JSON.stringify({ local: randomBytes(32).toString('hex') });
appendFileSync('.env', `\nEMAIL_ENABLED=true\nSMTP_HOST=127.0.0.1\nSMTP_PORT=1025\nEMAIL_FROM=no-reply@example.test\nEMAIL_PAYLOAD_KEY_ID=local\nEMAIL_PAYLOAD_KEYS='${keys}'\n`);
chmodSync('.env', 0o600);
JS
```

Invalid enabled configuration fails startup with field names only. Disabled enqueue throws EMAIL_UNAVAILABLE; the disabled worker logs `delivery.disabled` and performs no queue maintenance. A valid config with a stopped sink retries durably; API liveness remains SMTP-independent. Stop/restart API and worker after configuration changes. Do not copy `.env.example` over generated credentials. Remote SMTP, TLS/auth provider configuration and production delivery are deferred; plaintext transport is constrained to the local sink.

## Persistence and producer integration

Run the documented [Prisma workflow](prisma.md) to review/deploy the additive migration; startup never migrates automatically. The runtime pool uses UTC explicitly because the pinned Prisma pg adapter requires it for correct bound/decoded timestamps on non-UTC database installations. This changes future timestamp handling; it does not rewrite historical rows.

`enqueueTenantNotification(tx, config, input)` and `enqueueAccountReset(tx, config, input)` require an existing Prisma transaction. Validate source ownership/recipient eligibility and persist source + security audit + enqueue together. No SMTP occurs inside the transaction. Tenant jobs have non-null organizationId, sourceId (the invitation reference for INVITATION events) and unique organization/logical key. Account jobs require User and same-user PasswordResetToken references, unique logical key and unique reset issuance; no workspace/membership or tenant visibility exists for account jobs.

The queue stores only authenticated encrypted event-specific material (recipient/token for invitations/reset; recipient only for new requests), using Node AES-256-GCM, a random nonce and context binding lane/job/type/source/tenant-or-user (plus recipient membership for new requests). It stores a SHA-256 content fingerprint for strict idempotency after payload purge; this includes high-entropy bearer material for invitation/reset jobs, or random request/membership identifiers for new-request jobs, and is never a bearer token. Duplicate enqueue returns the original job id; changed content under that key fails EVENT_CONFLICT. Reissue must use a new issuance/key. New-request payloads accept only the bounded recipient address; their content fingerprint includes request and membership identifiers. No document or note content belongs in this payload.

Payloads are removed on SENT, SKIPPED, FAILED and EXPIRED. Indexed, bounded maintenance expires pending work and recovers stale claims. Small terminal rows remain to preserve logical deduplication; there is no automatic terminal-row deletion policy. Issue #34 implements PasswordResetToken issuance, supersession, consumption and session invalidation. Token/source and terminal job rows are retained; no automatic token deletion policy exists. Issue #33 supplies invitation persistence, lifecycle and the same-tenant source FK; account reset is implemented by #34.

`startWorker(handlers)` accepts typed lane/event eligibility hooks; the ordinary entry point registers invitation eligibility from #33, account reset eligibility from #34 and new-request eligibility from #54. Unsupported events fail closed without sending. #33 registers `tenant:INVITATION`; #34 registers `account:PASSWORD_RESET`. The synthetic handler is injected only by tests. Never register an always-true real handler. Eligibility runs in a short transaction immediately before a final claim/expiry check and SMTP handoff:

- Invitations: current issuance/normalized email, unused/unrevoked/unexpired source, permitted organization/recipient and active same-tenant client where applicable; no preexisting membership required for new invitees. Coordinate with archive/revocation using sorted User → Organization → Client → Membership locks and `requireActiveClient` where needed.
- Reset: ACTIVE User plus matching current unused/unrevoked/unexpired reset token and recipient. Exactly one mail per issuance, even with zero/multiple workspaces. Membership revocation/client archive must not invalidate global account recovery.

Issue #33 supplies invitation expiry/revocation/archive checks, API unavailable behavior and native SMTP capture; #34 supplies reset producer integration. The #16 fixture-handler tests verify queue contracts; #33 tests additionally exercise real invitation routes, persistence and eligibility. Reset routes implement the [account recovery contract](../api.md#password-reset--issue-34). Links use fixed APP_ORIGIN routes and a `#token=` fragment, to be consumed by future acceptance UIs; raw bearers must not appear in ordinary request/access logs.

## New-request delivery — issue #54

The manual request service uses the existing tenant lane to enqueue one `NEW_REQUEST` job per active same-client CLIENT membership with an ACTIVE user. Request/snapshots/audit/receipt/jobs commit atomically; any enabled enqueue failure rolls back all writes. Client contact email metadata, invitations, staff and other clients/tenants are excluded. Disabled email returns `EMAIL_UNAVAILABLE`; enabled email with no eligible contacts returns `NO_RECIPIENT`; otherwise it returns `QUEUED`. This is not confirmation of SMTP delivery. The receipt stores this status for stable idempotency replay; enabling email or adding contacts later does not backfill old creations. Historical receipts default to the prior no-email behavior.

The additive `202612290001_new_request_notifications` migration must be deployed explicitly before updated API/worker startup. It extends event checks, adds restrictive same-tenant Request and Membership foreign keys and request/source checks, enforces one logical request/recipient pair, and persists receipt status. No new environment variables, dependencies or services are needed. Terminal job references retain historical deduplication and prevent deletion of referenced sources; normal archive/revoke remains supported.

Payload validation is event-specific and strict: new-request plaintext contains only a valid recipient address (320 characters maximum), encrypted within the existing 4096-byte envelope limit. Encryption binds the recipient membership as well as existing context; legacy invitation/reset contexts and payloads remain unchanged. Mail contains generic text and the ordinary authenticated `APP_ORIGIN/workspace` URL without bearer, query or fragment, no document details, title, instructions, internal notes or attachments. The current landing exists; client request screens remain M4.

Before sending, the real handler uses User → Organization locks and rechecks the request is OPEN, client is not archived, the original membership is active CLIENT for that request's organization/client, and its user is active with the original current address. Changed addresses skip rather than redirect. Payloads are purged on skip/terminal delivery. Jobs expire seven days after creation independently of due date. Existing bounded retries, recovery, key rotation and claim fencing apply. SMTP remains outside transactions; the provider acceptance/acknowledgment and final eligibility races below also apply to these jobs. Internal status, audit and logs expose no recipient/payload details; no HTTP queue endpoint is added.

## Worker guarantees and operations

```sh
npm run worker             # source
npm run build
npm run start:worker       # compiled
npm run email:queue        # local operator aggregate state/count/oldest-due, both lanes
```

The worker claims one due job in a short `FOR UPDATE SKIP LOCKED` transaction, records an attempt and a random lease token, and sends outside all transactions. It alternates lane preference; concurrency one uses the existing pool. Every completion/retry/skip checks claim token and live lease. Expired claims recover in batches of at most 100 per lane; transient retries use exponential backoff with jitter, capped at 15 minutes. A claim lost to crash counts toward the configured limit. Permanent failure or exhausted attempts purges payload and records a fixed error code. Unknown/database exceptions leave the claim recoverable rather than falsely reporting a successful skip.

Keep old decryption keys configured until their nonterminal jobs expire/finish. The worker checks referenced key IDs for unexpired work before claiming at startup and before every polling step. Expired jobs do not require retired keys and are purged by normal bounded maintenance. A new-key job arriving between preflight and claim is validated inside the claim transaction; a missing key rolls that claim back without spending an attempt. A missing retained key is a fatal worker configuration error: it stops new claims, logs only the invalid field names and shuts down with failure so recoverable payloads remain available for a corrected restart. It never becomes an SMTP retry or drains jobs through their attempt limits. Wrong key bytes/tampering fail authenticated decryption and terminate the job with PAYLOAD_INVALID. Coordinate key rollout across all instances.

Operational logs allow only fixed events/codes and safe existing fields; they never serialize SMTP responses, recipient/link/token, errors, payload or configuration. `email:queue` prints aggregate counts and oldest pending schedule per lane. The internal tenant status projection is explicitly organization-scoped and excludes recipients/payloads; there is no new HTTP status endpoint, account job browser or unauthenticated queue viewer. A local operator with database configuration can see both lane aggregates.

SIGINT/SIGTERM stops polling/new claims, drains the active bounded send/ack, closes transport and then persistence. A forced deadline destroys active SMTP connections immediately and leaves the unresolved claim for recovery, without prematurely releasing it. Per-message send deadlines, explicit abort and transport close use the pinned Nodemailer forced-close API with zero socket close grace; SMTP pool requeues are disabled so retry ownership stays with the durable queue. SMTP readiness rejects EOF/premature close and settles its own timeout independently of socket events. Poll/database failures retry at the next poll rather than exiting with success or spinning.

Transport is best-effort at-least-once. A crash/timeout after SMTP accepts and before the database acknowledgment can deliver duplicate mail; stable Message-ID and job deduplication do not prevent that. Claim tokens fence database writes, not an already-started external send. Revocation/archive/expiry after the final eligibility check can race with delivery. No exactly-once or instantaneous email cancellation guarantee is made.

## Tests and CI

Install the pinned sink once, prepare marked PostgreSQL test resources, then run `npm run test:integration`. It first builds the API and uses the existing exclusive guarded test runner; only the marked disposable test schema is recreated. Native SMTP fixtures use 127.0.0.1:11025 and UI 18025, private `.local/email-test-<pid>/` state and ephemeral keys. Those ports must be free; missing binaries or readiness fail rather than skip. Source/compiled worker smokes run under that same exclusive lock. Tests remove owned sinks/mail afterward; `node infra/email/local-email.js stop-tests` is a recovery cleanup for owned marked test sinks only.

Deterministic `npm run test:unit` needs no DB or installed sink; it covers configuration, encryption context/tampering, retry bounds, stalled SMTP/abort and lifecycle refusals. Integration checks enqueue rollback/deduplication, constraints, independent worker claims, lease recovery/stale acknowledgments, retry/exhaustion/expiry purge, missing keys, safe projections, real native capture and the crash-after-send duplicate window. Account handler fixtures test zero-membership and disabled/consumed/revoked state, and #34 adds actual reset producer, confirmation, login-race and native SMTP tests.

CI downloads the same checksummed Linux binary before integration and always attempts owned test-sink cleanup. No mail bodies, database state, token URLs or SMTP logs are uploaded. Real PR CI must be inspected before merge; local macOS success is insufficient Linux evidence.
