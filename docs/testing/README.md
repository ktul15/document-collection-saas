# Test foundation

Use the pinned Node/npm toolchain and the [native PostgreSQL setup](../development/local-postgresql.md). Run all commands from the repository root.

```sh
npm ci
npm run db:setup
npm run db:prepare-tests
npm run email:install
npm run test:browser:install
npm test
npm run test:e2e
```

Browser installation downloads the Chromium version required by pinned Playwright; repeat after Playwright upgrades. CI installs Chromium with Linux system dependencies; see [the CI guide](../ci/README.md) for native provisioning and actual-run requirements. Current process-group orchestration is designed for POSIX systems and validated on macOS and Ubuntu 24.04 CI; Windows is not supported by this runner.

## Commands and prerequisites

| Command | Runs | Requires PostgreSQL/browser? |
|---|---|---|
| `npm run test:unit` | Node infrastructure guards plus both workspace Vitest suites | No DB or browser; HTTP/port tests need local socket access. |
| `npm run test:integration` | Fresh migrated real PostgreSQL constraint, registration and runner-safety checks | Marked local test DB, installed native Mailpit; no browser. |
| `npm test` | Deterministic suites, then PostgreSQL integration; stops on failure | Marked local test DB. |
| `npm run test:e2e` | Fresh migrations, production build, dedicated servers and Chromium authentication/workspace flows | Marked local test DB and installed Chromium. |

Missing prerequisites, occupied test ports, migration failure, failed assertions or interruption produce nonzero exits. No persistence checks are replaced with mocks or skipped. Use root wrappers; raw Vitest/Playwright commands are not substitutes for guarded database setup. Unit mocks isolate service failures only; database assertions and the browser smoke use actual PostgreSQL.

## Isolation and cleanup

Both database runners verify the marked cluster and test database owner/identity, reject production and foreign target overrides, and hold the same advisory lock through migrations, execution, server shutdown and data cleanup. A competing run fails before reset. The fixed target is `document_collection_test` owned by restricted `dcs_test`, never development or shadow. Do not export application DATABASE_URL into the test shell; wrappers supply exact test settings internally. PostgreSQL overrides/debug options are stripped from child environments.

**Integration and E2E recreate the marked test database's `public` schema.** They apply committed migrations, reapply to check unchanged history, and clean current identity-table data before releasing the lock. Keep only disposable synthetic fixtures there. Shared helpers validate the target and manage persistence/fixtures; integration files run serially. The test runner marker prevents accidental raw invocation, not a security boundary against trusted local code.

Browser orchestration builds the actual application, starts compiled API on `127.0.0.1:4318` and built frontend preview on `127.0.0.1:4178`, and refuses reuse of existing listeners. Its separate Vite configuration enables only that test API proxy; normal preview remains static. The web build receives no injected test database credentials. Readiness is checked before Playwright. Child groups receive SIGTERM then bounded SIGKILL fallback; cleanup is awaited before lock release. Hard OS termination (SIGKILL/power loss) cannot guarantee cleanup; the next guarded run reconstructs the test schema. Never resolve a port conflict by killing an unknown process.

No traces, screenshots, videos, or HTML reports are enabled. Playwright can still create error-context files; the wrapper removes its own ignored output directory on exit after acquiring the lock. Do not upload raw browser artifacts containing account data. Terminal diagnostics redact known database URLs/passwords; only synthetic test values should be submitted.

## Browser acceptance scope

The smoke uses a measured 375 × 812 viewport, checks validation/focus and Tab/Enter navigation, registers synthetic details through the real frontend/API, verifies linked persisted records and password hash, confirms a real HttpOnly session cookie and `/auth/me` after reload, rejects a normalized duplicate without orphan records, and exercises login rotation/logout through the real API. It checks horizontal reflow. Headless Chromium emulation is not an actual mobile-device or screen-reader certification.

Issue #35 adds real login/workspace UI, invitation/reset onboarding and revoked/archived landing checks. Full tenant/client business lifecycle E2E remains later M2–M4 work. The original M1 issue #8 introduced the harness without implementing authentication; see its [historical validation](../planning/m1/validation-issue-8.md). Issue #28 extends that harness with the session acceptance below and needs no schema migration.


## Session acceptance — issue #28

The guarded PostgreSQL suite now covers session-established registration, hash-only storage, login/rotation/logout/expiry, disabled users, fresh workspace membership filtering, session insertion rollback/uniqueness errors, same-session concurrent rotation and synchronized credential replacement versus login. It simulates the reset locking contract; password-reset APIs remain #34. Deterministic HTTP tests cover Origin and signed CSRF binding/replay, cookie attributes, config validation and auth limits.

Chromium registration smoke confirms the HttpOnly cookie, `/auth/me` after reload, and real login/logout API behavior at mobile width. Full login/workspace UI remains #35. Browser runner generates an isolated API CSRF secret; integration config fixtures generate their own process-local secret. Neither requires a developer `.env` secret or repository CI secret. The runner strips inherited CSRF secrets from build/browser child environments and redacts explicit API secrets from output; trace/video/screenshots remain disabled. All DB/browser commands keep their existing exclusive marked-target/reset guards.

## Client schema upgrade verification — issue #29

The shared guarded integration/browser lifecycle now checks clean migration replay and unchanged redeploy, then reconstructs historical M1 in the same exclusively locked marked test schema. It inserts a synthetic owner/organization/membership/session, records the applied M1 migration via Prisma resolve, deploys the remaining committed migrations, and verifies identity/session preservation and NULL owner client scope before tests. Development/shadow databases are not reset by this phase. Failure exits before running application tests; a subsequent guarded run rebuilds the disposable test schema.

Cleanup includes clients: delete sessions, memberships, clients, then users/organizations; the runner explicitly truncates all five feature tables without CASCADE. Client constraint tests cover same-tenant references, role/client pairing, revoked-row uniqueness, restrictive deletion, transaction rollback and competing membership writes. Scoped API authorization remains #31; client CRUD/archive endpoints remain #32.

## Audit schema and transactional verification — issue #30

The new additive audit migration leaves applied M1/#29 SQL unchanged. The shared exclusive guarded runner now also reconstructs a populated pre-audit #29 schema, including archived client/revoked contact/session data, deploys remaining history and compares every existing row/field. No historical audit rows are backfilled. Existing clean replay, no-op deploy and populated-M1 checks remain. Test cleanup deletes audit events before referenced users/organizations; explicit final TRUNCATE includes all six feature tables without CASCADE.

Audit suites cover strict metadata/actor validation, tenant attribution, safe failed-login operational logging, real trigger-induced registration/login/logout audit failures, transactional rollback, zero-membership accounts, cross-account session replacement, contended repeated logout and crossed-account lock ordering. Existing login/credential-reset lock simulations remain. Chromium confirms exact persisted registration/login/replacement/logout events as well as the working mobile registration/session flow. These checks do not replace #31/#40 scoped authorization tests. Audit rows are append-only through application code, not protected from privileged SQL/test cleanup.


## Workspace authorization — issue #31

Deterministic organization tests cover strict settings/query validation, IANA zones, role policies, business audit schemas and shared auth-bootstrap CSRF on new routes. Guarded real PostgreSQL tests exercise all workspace-role projections, owner-only listing/settings, two-tenant target/count/page scope, revoked existing sessions with another usable workspace, archived/disabled client state, no-op/repeated mutation audits and trigger-induced audit failure rollback.

Concurrency tests observe PostgreSQL lock contention with bounded polling (no sleep-based race assertion): duplicate revocation writes one event; owner removal attempts preserve the owner; staff contact revocation can finish before actor revocation, but a mutation waiting behind committed actor revocation fails. Settings rechecks session revocation, expiry and disabled-account state after waiting. The existing Chromium registration/session regression remains; no new administration UI ships. Client CRUD and same-tenant request/file isolation acceptance belongs to subsequent endpoints. Exact commands/results and initial failures/corrections are recorded in [issue #31 evidence](../planning/m2/validation-issue-31.md).


## Client management — issue #32

Deterministic tests cover metadata normalization/null/omission, NUL rejection before persistence, field and query bounds, strict audit schemas, authentication/Origin/CSRF on every mutation, body limits and transport validation. Guarded PostgreSQL tests cover persisted CRUD, two-firm/two-client scope, exact client-safe projection, archived staff maintenance, client-scoped contact pages, literal search metacharacters, stable pagination/counts and archive/reactivation preserving independent revocation and other workspaces.

Trigger-induced audit failures prove rollback of create/edit/archive/reactivate with safe HTTP errors. Bounded PostgreSQL lock observations synchronize duplicate archive/reactivation, archive versus edit, both archive versus active-client producer orderings, and waiting mutations versus actor membership/session revocation, expiry or disablement. The active-client producer is synthetic and staff-authorized, so archive denial must come from the helper even though workspace membership remains usable; real invitation/request/upload/worker race acceptance remains with those features. Existing Chromium registration/session smoke is a regression check, not new client UI acceptance. Exact commands/results are recorded in [issue #32 evidence](../planning/m2/validation-issue-32.md).

## Native delivery acceptance — issue #16

`test:integration` builds the API first and includes required native Mailpit capture on isolated loopback ports 11025/18025 under the existing exclusive marked-database lifecycle. Install the pinned checksummed binary with `npm run email:install`; missing binary/occupied ports fail instead of skipping. Fixture mail/private keys live only in ignored state and are removed after tests. Owned failed test sinks can be stopped/cleaned with `node infra/email/local-email.js stop-tests`; never kill arbitrary port listeners. See [email guide](../development/email.md).

Coverage includes concurrent enqueue/claims with independent pools, stale-holder fencing, bounded retry/exhaustion/expired payload purge, ciphertext and key errors, account-global reset fixtures, SMTP capture, possible duplicate delivery after acceptance/ack crash, source/compiled worker signals, and UTC timestamps. The migration harness additionally reconstructs populated pre-queue identity/audit data and verifies preservation; cleanup explicitly includes jobs/reset tokens before referenced rows. Real invitation/reset source races remain #33/#34 gates. Deterministic suites still require no database or installed Mailpit.

Review regressions additionally cover post-DATA SMTP reply trickles on deadline/abort/transport close, readiness EOF/timeout, expired-key restart, new-key enqueue after worker startup, rollback of a claim with missing key material, and competing native starts in independent processes. Lifecycle refusal tests include a live mismatched PID, cleanup while running, descendant/dangling symlinks and inherited relay/forward/webhook settings.


## Authentication/workspace UI — issue #35

Frontend unit tests cover credentialed CSRF transport, safe errors, duplicate-submit protection, field/focus behavior, workspace switching and late-response cancellation, 401/403/404 identity refresh, logout cache clearing, scrubbed tokens and recovery unavailable states. Existing registration tests remain.

The guarded browser runner enables email configuration only in the API/Playwright Node processes with a fresh ephemeral payload key; Vite/build/browser environments never receive it. No worker or SMTP connection is started. Reset requests use the real UI/API and persist durable jobs; Node-side tests decrypt the local job to open its synthetic email link. Invitation consumption uses synthetic persisted issuances; real producer/SMTP capture stays in the existing integration suites. The tests assert consumption, fresh membership access, password replacement/session revocation and token reuse denial against real PostgreSQL. Browser results do not claim actual email delivery.

Four Chromium cases at 375 × 812 cover owner registration/login/logout/reload, new client invitation with multi-workspace switching and live archive/revocation refresh, existing-account invitation sign-in/acceptance, and configured reset with old-password denial/new-password login/reuse/reload privacy. Referrer meta, address scrubbing, empty browser storage and horizontal reflow are checked. Trace/video/screenshots remain disabled; this is headless emulation, not physical-device or screen-reader certification. No schema/migration change is introduced.


Issue #35 review regressions additionally defer identity/logout/acceptance responses to verify both logout orderings, automatic-refresh suppression and explicit recovery, invitation 401/403 error retention, unsent field preservation, shared pending mode protection, failed background workspace refetch with retry, and operation-specific 503 messages. The existing invitation/reset browser cases open a second bearer fragment on the already-open route and assert history scrubbing, cleared old form fields and consumption of the new link.


## Client/contact UI — issue #36

Frontend tests cover bounded directory filters/reset, safe errors and identity refresh, client-role exclusion, metadata normalization, pending submission fencing, PATCH/DELETE CSRF, and confirmed archive/reactivate/revoke. The guarded Chromium workflow at 375 × 812 creates/edits a real persisted client, queues a client invitation, archives/reactivates, revokes a synthetic contact with confirmation, checks revoked access remains revoked, exercises filter reset/reflow, denies foreign-tenant staff reads, and hides the directory after actor revocation. Existing API suites retain authorization and synchronized concurrency coverage. Invitation success establishes durable issuance, not actual SMTP delivery; the browser runner starts no worker.

Issue #36 review regressions exercise focus/visibility/poll draft preservation with private UI hidden, draft removal on lost/changed/failed authority, pending navigation and mutation feedback across refresh, stale completion fencing after workspace changes, and accessible invitation/notes validation. The real-backend mobile case also rechecks identity with unsent metadata/invitation fields.

## M2 exit — issue #38

The combined suites retain role, two-tenant/two-client, archived/disabled/revoked access, CSRF, token races, last-owner protection, reset/login concurrency, account-global recovery, audit isolation and worker lease/retry coverage. See the [acceptance map and actual results](../planning/m2/validation-issue-38.md).

`test:e2e` now also requires installed native Mailpit. The M2 exit case starts its own guarded sink on loopback 11025/18025 under the existing exclusive test-database lock, submits real client invitation/reset forms, runs the real delivery runner with production eligibility handlers, and opens the links read from captured SMTP mail. It verifies persisted consumption, terminal payload purge, session invalidation, fresh login and revoked access. The sink is stopped/cleaned in finally; no captured mail is published. Other browser cases retain their synthetic issuance/encrypted-job inspection approach; there is no continuously running browser worker. Source/compiled worker process recovery remains integration coverage.

## Bounded upload acceptance — issue #62

`npm run test:unit` includes multipart signature/extension/MIME checks, exact-cap,
malformed/extra parts, framing limits, timeout and abort tests with an unlinked
private spool. `npm run test:integration` exercises the authenticated route against
real PostgreSQL with a controlled streaming storage adapter: immutable replacement,
tenant/client/role/state denials, CSRF-before-reservation, competing contacts,
publication lock-wait authority/state/session-expiry changes, each atomic traffic
budget (including account-wide cross-organization use and rolling-hour expiry), storage and
real audit-trigger failures, fenced retirement retry, shutdown admission and
crashed-intent recovery. Focused tests additionally cover a delayed remote PUT
finishing after its timeout and spool initialization failures.
`npm run test:storage` separately verifies the real native private adapter and its
failure/deadline behavior. No new UI flow or browser test is added by #62. This is
synthetic local acceptance, not malware detection or production certification.
