# Document Collection SaaS

A document collection and review application for bookkeeping firms and their clients. The runnable foundation includes responsive public pages, owner registration with persistent sessions, login/logout/current-user APIs, PostgreSQL persistence, an independent email worker, and real database/browser tests. M1 handoff verification is recorded in [issue #10 evidence](docs/planning/m1/validation-issue-10.md).

Owner registration creates a user, organization, owner membership and hashed session atomically with Argon2id password hashing. It signs you in after commit. Issue #28 adds login/logout and current-user/workspace APIs with secure cookies, Origin/CSRF protection and immediate session/account-state checks. Issue #31 adds authorized workspace details/settings and owner member listing, plus owner/staff contact-access revocation. Issue #32 adds owner/staff client CRUD, search, contact listing and audited archive/reactivation APIs, with a minimal own-client detail response for active contacts. Issue #33 adds scoped staff/client invitations, explicit reissue/revoke, atomic single-use acceptance and asynchronous invitation delivery. Issue #34 adds configured account-wide password reset with single-use tokens, session revocation and durable delivery. Issue #35 connects session-aware registration, login/logout, workspace selection, invitation acceptance and configured password reset screens. Document workflows and business job scheduling remain future work. Issue #16 adds native local SMTP capture and the durable email queue; delivery is opt-in, invitation and password reset routes are implemented. Staff/client entry routes open the authenticated account/workspace landing; client contacts see only safe account and workspace context. This is not a production-ready financial document service.

## Prerequisites

- Node **24.21.0** (`.nvmrc`) and npm **11.19.0** (`packageManager`). With an existing nvm installation, use `nvm install`, `nvm use`, then `npm install --global npm@11.19.0`.
- Native PostgreSQL **18.x** tools: `postgres`, `initdb`, `pg_ctl`, `psql`, and `pg_isready`. See the [database guide](docs/development/local-postgresql.md) for installation and isolation boundaries. Docker/Compose is deferred.
- Free local ports: **55432** (marked PostgreSQL cluster), **3001** (API), and **5173** (web). Browser tests separately require **4318/4178**. An occupied port fails instead of selecting another port or stopping an unrelated service.

Validated on macOS arm64/PostgreSQL 18.1 and Ubuntu 24.04 CI/PostgreSQL 18.7. Other Node majors, Windows orchestration, and other platforms are not validated. Local SMTP is optional; see [email setup and queue contracts](docs/development/email.md). Private object storage is opt-in through [M4 #17 setup](docs/development/storage.md). Neither is required for registration.

## Clean setup

Start from the current implementation branch:

```sh
git clone --branch dev https://github.com/ktul15/document-collection-saas.git
cd document-collection-saas
node --version  # v24.21.0
npm --version   # 11.19.0
npm ci
```

`npm ci` generates the ignored Prisma client without connecting to PostgreSQL. If your PostgreSQL 18 binaries are not discoverable through `pg_config`, select their directory before setup. For example, with the matching Postgres.app version installed on macOS:

```sh
export PG_BIN="/Applications/Postgres.app/Contents/Versions/18/bin"
```

On the documented Ubuntu CI installation, that directory is `/usr/lib/postgresql/18/bin`. Then run:

```sh
npm run db:setup
npm run db:prepare-tests
npm run db:check
npm run prisma:deploy
npm run prisma:status
# Add a private CSRF signing secret without printing it or replacing DB credentials.
node --input-type=module <<'JS'
import { randomBytes } from 'node:crypto';
import { readFileSync, appendFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
if (!parseEnv(readFileSync('.env', 'utf8')).CSRF_SECRET) {
  appendFileSync('.env', `\nCSRF_SECRET=${randomBytes(32).toString('hex')}\n`);
}
JS
npm run dev
```

Setup initializes only the checkout-marked cluster and generates ignored private credentials plus root `.env` if absent. **Do not copy `.env.example` over the generated file**; it contains unusable placeholders. Existing `.env` files are preserved and may require deliberate reconciliation with the generated local connection settings. API/worker startup now requires `CSRF_SECRET` (64 lowercase hex characters); the command above preserves any existing value. Replace an invalid placeholder deliberately, and use a separate secret per environment. The default session lifetime is seven days (`SESSION_TTL_SECONDS`, 60–2592000 seconds). Never print or commit actual URLs/passfiles. Explicit process variables override `.env`; avoid exporting a development DATABASE_URL into test commands. See [Prisma setup](docs/development/prisma.md).

The root development command starts both applications. Frontend edits reload; API edits require restarting. If either process exits, its companion stops.

- Web: <http://127.0.0.1:5173> — landing page; `/register` and `/login` use the real backend. `/workspace` restores the session on reload and rechecks workspace access server-side.
- API: <http://127.0.0.1:3001/api/v1/health/live> — liveness; `/api/v1/health/ready` checks database connectivity.
- Registration: `POST /api/v1/auth/register` — safe `201` creation data, `422` validation, `409` duplicate email, and documented rate limits/errors. See [API contract](docs/api.md).

Use synthetic owner/organization details and `example.test` addresses for local checks. Successful manual registrations persist in the local development database. An authenticated session is created; no email is sent. Clients will join by invitation, not public registration.

## Template API

Issue #49 adds owner/staff template list/search, creation, revision-checked edits with atomic ordered item replacement, and archival. Archived definitions remain readable. Issue #55 connects the owner/staff template screens described below. See the [template API contract](docs/api.md#template-management--issue-49). No new environment settings, services or migrations beyond #48 are required.

## Template screens

At `/workspace`, owners and staff can navigate to Templates, search active/archived/all definitions with bounded 20-item pages, create/edit names and descriptions, and add/remove/reorder required documents with per-item instructions. Move up/down buttons support keyboard operation. Fields validate the API limits and unique, nonempty labels. Archived definitions are read-only; confirmed archival prevents future request selection and preserves existing snapshots. Recurring rules remain M5.

Edits retain their original revision. A stale edit shows conflict feedback and keeps unsaved values until you explicitly discard changes and refresh the saved definition. Drafts and pending locks live only in page memory, remain hidden during authority checks, and clear on lost/changed account, workspace, membership or role. Server denials refresh authority; client contacts receive no template controls. No new migration, dependency, environment setting or service is required. See [issue #55 validation](docs/planning/m3/validation-issue-55.md).

## Manual request creation API

Issue #51 adds owner/staff `POST /api/v1/organizations/:orgId/requests` with required `Idempotency-Key` and preview template revision, atomic ordered snapshots/audit, organization-timezone due dates and 24-hour retry receipts. See the [API contract](docs/api.md#manual-request-creation--issue-51). The existing worker performs bounded expired-key cleanup even with SMTP disabled; see [maintenance](docs/development/request-maintenance.md). No new dependencies, migrations or environment settings beyond #50 are required. Request screens follow in later M3 issues. Issue #54 adds notification enqueueing below.

## Staff request screens

Issue #56 connects owner/staff Requests navigation at `/workspace`, bounded search/status/client/due-time URL filters, active client/template selection with paged search, revision-bound item preview, persisted detail/activity, due-date/instructions edits and confirmed terminal cancellation with a reason. Client detail includes request counts, outstanding items, due dates and a link to filtered requests. Uploads, submission history and review remain unavailable until M4; recurring rules remain M5.

Creation keeps one idempotency key and normalized payload per unchanged in-memory attempt. Retry an uncertain result unchanged; changing normalized content or explicitly starting another attempt uses a new key. Refreshing an unchanged preview and whitespace-only edits preserve the retry key. Check the request list first to avoid a duplicate new intent. A locally expired 24-hour retry window requires an explicit new attempt. Reloading loses unsaved drafts and retry keys. Creation feedback distinguishes saved requests from queued email (delivery unconfirmed), no eligible recipient and disabled email.

Drafts and pending locks follow the existing workspace authority lifecycle: hidden during checks, retained after successful same-authority checks, and cleared on lost/changed authority, workspace/account/role changes or logout. URLs contain only validated navigation/filter values; no form drafts or keys are persisted in browser storage. Stale request edits keep the original revision and require deliberate discard/refresh. Missing URL resources show recoverable errors after checking workspace authority. Confirmed request writes refresh the affected client overview; client navigation confirms discarding unsaved request work and remains disabled during a pending write. No migration, dependency, environment or service change is required. See [issue #56 validation](docs/planning/m3/validation-issue-56.md).

## Staff overview dashboard

Issue #57 adds owner/staff Overview at `/workspace` and `GET /organizations/:orgId/dashboard`: persisted open, overdue-open, completed and pending-review item counts, the next ten due requests, paged client approved/total progress with overdue-open counts and ten safe recent request events labeled with request titles. Archived clients remain visible; canceled requests do not contribute progress or review work. Dates use the workspace timezone. Cards open useful request filters/details and confirm discarding unsaved request work. Confirmed request/client changes refresh the dashboard. Zero metrics are valid before M4; review/upload workflows remain M4. No migration, dependency, environment or service change is required. See the [dashboard contract](docs/api.md#basic-staff-dashboard--issue-57) and [validation](docs/planning/m3/validation-issue-57.md).

## Request updates and cancellation API

Issue #52 adds revision-checked owner/staff OPEN-request due-date/instruction edits and terminal cancellation with a required reason. Cancellation remains available for archived clients; item definitions remain unchanged. See the [API contract](docs/api.md#request-updates-and-terminal-cancellation--issue-52) and [shared M4 lock contract](docs/decisions/0008-request-state-and-cancellation.md). No new migration, dependency, environment setting or service is required.

## Staff request query API

Issue #53 adds scoped owner/staff request lists, snapshot detail, bounded safe request activity and `/clients/:clientId/request-summary` counts/due dates. Lists support literal search, status/client/inclusive due-time filters and bounded pagination. Progress uses persisted item states; recurring overview remains unavailable until M5 and client portal reads arrive in M4. See the [query contract](docs/api.md#staff-request-queries-and-client-summary--issue-53). No migration, dependency, service or environment change is required.

## Own-client portal query API

Issue #61 adds authenticated CLIENT-only `/api/v1/organizations/:orgId/portal/requests`, `/portal/requests/:requestId` and `/portal/home` GETs. Membership-derived client scope protects lists, literal search, bounded pages, detail and counts. Responses show ordered snapshot instructions, persisted progress, separate outstanding/pending-review counts, correction feedback and terminal history. Archived clients and revoked access are checked on every call. Staff routes retain their existing policies. No new migration, dependency, environment setting or service is required. Portal UI and history/download routes remain separate work; #62 adds the upload route below; see the [portal API contract](docs/api.md#own-client-request-portal-queries--issue-61).

## Client upload API

Issue #62 adds CLIENT-only multipart uploads with matching PDF/JPEG/PNG signatures,
bounded streaming, immutable versions and `If-Match` item revision checks. Uploads
require enabled private storage, explicit deployment of the new reservation
migration, and the worker for durable failure cleanup. Per-user/tenant traffic
budgets reserve bytes atomically before receiving files. See the [upload API and
settings](docs/api.md#bounded-client-uploads--issue-62). Use synthetic files only;
malware scanning, portal upload UI, downloads and review routes remain separate work.

## New-request notifications

Issue #54 atomically queues generic request-available mail for active client members using the existing durable worker. Request creation returns `notification.status` (`QUEUED`, `NO_RECIPIENT`, or `EMAIL_UNAVAILABLE`); retries preserve the original receipt and do not duplicate jobs. Mail links to the authenticated `/workspace` landing; the full client request portal remains M4. Deploy `202612290001_new_request_notifications` explicitly before starting the updated API/worker. No new dependency, environment variable or service is required. See the [API contract](docs/api.md#new-request-notifications--issue-54) and [email guide](docs/development/email.md).

## Synthetic M2/M3 demo

Run `npm run demo:setup` then `npm run demo:seed` with the marked cluster running. These explicit commands use a separate, guarded `document_collection_demo` database; repeating the seed preserves existing demo edits. `npm run demo:reset -- --confirm=document_collection_demo` deletes only demo application data before reseeding. Generated demo-only passwords stay in ignored private metadata. See [demo setup, login accounts and safety boundaries](docs/development/demo-data.md) for connection setup and repeat/reset behavior. No mail, sessions or bearer tokens are seeded.

Issue #58 extends fresh seeds with four templates, six future/overdue/canceled requests and twelve MISSING item snapshots across both firms. Edited/archived templates preserve historical request definitions. Existing M2 demos remain unchanged on reseed; use the documented exact reset/reseed to restore the M3 baseline. Uploads, submissions, approval-driven completion and recurring rules remain M4/M5. See the [dataset and walkthrough](docs/development/demo-data.md#m3-walkthrough).

## Private development storage

Issue #17 adds a native MinIO setup and server-side S3 streaming adapter. Run `npm run storage:install`, `npm run storage:setup`, then `npm run storage:start` in a separate terminal; Ctrl+C stops only that foreground service. Run `npm run storage:check` from another terminal. Setup preserves existing objects and uses private generated credentials. Development/test/demo have separate data, credentials and fixed loopback ports. See [storage setup, configuration, guarded reset and verification](docs/development/storage.md).

`npm run test:storage` runs the real isolated native storage checks after installation. It is separate from database integration and the default deterministic suites. Issue #62 adds the upload route, signature validation and durable intent cleanup described above, requiring its additive migration. Download/history routes remain separate M4 work. Storage-only verification does not replace application isolation tests.

## Worker, restart, and shutdown

In a separate terminal, `npm run worker` checks PostgreSQL. By default it reports `delivery.disabled` without queue scans. With explicit email configuration it runs the durable leased email queue; invitation and account password reset delivery are registered by #33/#34. The root dev command does not start the worker. Native SMTP install/start/stop, private key setup, retries and safe queue status are documented in the [email guide](docs/development/email.md).

Stop worker and web/API with Ctrl+C in their terminals, then run `npm run db:stop`. API and worker handle SIGINT/SIGTERM with bounded cleanup. PostgreSQL otherwise remains in the background and does not auto-start at login. On a later session:

```sh
npm run db:start
npm run db:check
npm run dev
```

`db:status` returns exit 3 when stopped. `db:restart` disconnects this cluster's clients and preserves data. No reset is required for normal startup, migration deployment, or tests. The separate destructive development reset has an exact-confirmation guard; read the [database guide](docs/development/local-postgresql.md#destructive-reset--separate-manual-action) before considering it.

## Checks and browser smoke

With the marked cluster running, test resources prepared and the native capture binary installed (`npm run email:install`):

```sh
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
npm run test:browser:install
npm run test:e2e
```

`npm test` runs deterministic suites and real PostgreSQL integration; see [issue #28 validation](docs/planning/m2/validation-issue-28.md) for the recorded counts and results. `npm run test:unit` runs only database-independent suites, and `test:integration` builds the API, then runs PostgreSQL and native SMTP capture checks (Mailpit required; isolated ports 11025/18025). HTTP/port tests still require permission to bind local sockets.

**Integration and browser commands recreate only the marked test database public schema.** Keep it disposable. They apply committed migrations, verify no-op reapplication, use the restricted test login, hold an exclusive advisory lock, and clean data afterward. They never reset development or shadow data. `test:e2e` builds the application and starts its own API/frontend on ports 4318/4178; it refuses existing listeners and verifies real persisted registration/sign-in, reload identity, login rotation and logout at 375 × 812. Its API gets an isolated generated CSRF secret; no developer secret is required or exposed to the web build/browser. Browser smoke is separate from `npm test`.

Install pinned Chromium once, and again after Playwright upgrades. CI adds Linux browser dependencies with `npm run test:browser:install -- --with-deps`. No database secrets go to the browser bundle or browser storage. See the [test guide](docs/testing/README.md) for cleanup, artifact handling, platform limits, and failures.

<a id="frontend-routes-and-api-integration"></a>

## Authentication and workspace screens

Use `/login`, `/register`, and `/workspace` (`/staff` and `/client` also open the account/workspace landing). Workspace selection is memory-only and revalidated with the scoped organization API. Identity refreshes on focus/visibility, auth denials, auth mutations, and every 30 seconds while the workspace is visible; session expiry also triggers a refresh. Private identity and query data are hidden/cleared while refreshing or signing out. Automatic identity restoration stays paused after sign-out until explicit session recheck or login. Invitation forms retain entered fields/errors during identity checks and disable submission until identity is confirmed. The server remains authoritative for every request. Issue #36 adds the client directory and contact management below. Owner team and workspace settings are available below; requests and uploads remain deferred.

Clients join through `/invitations/accept#token=...`; existing accounts sign in within that screen, then explicitly accept. New invitees provide name/password. `/password-reset` requests recovery and `/password-reset/confirm#token=...` sets a new password; successful reset signs out every session and requires login. Recovery requires the existing opt-in [email configuration](docs/development/email.md); unavailable delivery produces a visible error.

Email bearer fragments are removed with history replacement before router startup and on subsequent same-document/router navigation. Tokens/passwords stay out of browser storage and query/mutation caches; a no-referrer policy applies. Reloading a scrubbed link requires reopening the original email link. Use synthetic accounts only and keep captured mail private.

## Client and contact management

At `/workspace` (also `/staff`), choose a workspace as owner or staff to manage clients. The real API supplies searchable active/archived/all pages of 20 clients, details and editable metadata. Reset filters returns to active clients on the first page. Contact metadata does not create user access: use **Invite contact** separately. Invitations require the existing opt-in email configuration; success means queued delivery, not confirmed SMTP delivery. Existing invitation reissue/revocation remains available through the documented API; this screen creates invitations only.

Archive/reactivate and contact-access revocation require explicit confirmation. Archived clients remain editable; invitations are disabled while archived. Reactivation restores only still-active contacts. Contacts have active/revoked/all filters and bounded pages. Clients see only their safe account/workspace landing and cannot open the staff directory. Server authority governs every operation; permission failures refresh identity and hide private UI. Unsent metadata/invitation drafts and pending operations survive same-account authority rechecks in workspace-page memory; private screens stay hidden during validation. Drafts are discarded on account/workspace/role changes, sign-out or failed authority checks, and are never written to browser storage. Editor navigation stays disabled while a mutation is pending. Forms do not use optimistic writes; saved records are reloaded. List pagination follows server ordering and may shift between calls after concurrent writes. Request and recurrence overview is explicitly unavailable.

No migration, dependency or new environment setting is required. Real-backend mobile workflow coverage and validation results are recorded in [issue #36 evidence](docs/planning/m2/validation-issue-36.md).

## Owner team and workspace settings

At `/workspace`, owners can edit workspace name, IANA timezone and the default reminder preference, list active/revoked memberships, invite staff and confirm staff access/invitation revocation. Owner removal and transfer are unavailable; the last owner remains protected by the API. Membership and invitation lists use bounded 20-item pages. Invitations show all workspace issuances with role/status labels because the existing API has no role filter; only staff issuances have revocation controls here. Client contacts remain managed in Clients. Invitation creation requires configured email delivery; queued feedback does not confirm SMTP delivery. Reminder execution remains M5.

Owner controls require checked workspace authority and are hidden during session validation. Drafts and pending locks survive same-account rechecks in page memory, then clear on account/workspace/role change or failed authority. Server authorization remains authoritative. Changes use fresh CSRF proofs and reload persisted results. No migration, dependency or environment change is required. Validation is recorded in [issue #39 evidence](docs/planning/m2/validation-issue-39.md).

## Owner audit history

At `/workspace`, owners can inspect read-only history with action/entity and inclusive UTC date filters, reset and 20-event pages. Events show UTC timestamps, actor type/ID and sanitized metadata; account details and private content are excluded. Staff/client roles cannot read organization history. History is hidden during authority rechecks; filters/page survive successful same-authority rechecks and clear on lost/changed scope. Pages use newest timestamp then ID; concurrent writes can shift subsequent offset pages. No migration, dependency, environment or service change is required. See the [API contract](docs/api.md#owner-audit-history--issue-40).

## Production builds and preview

`npm run build` typechecks/builds web assets and compiles the API. To check compiled processes locally, run the API with `npm run start --workspace @document-collection/api` and the worker with `npm run start:worker`, in separate terminals after stopping their source counterparts.

`npm run preview --workspace @document-collection/web` serves static web output on port **4173** and deliberately has **no API proxy**. Viewing it does not provide a working registration deployment. Only Vite development and the dedicated guarded browser-test configuration proxy to their respective APIs.

Actual hosting must route `/api/*` to the API before the SPA fallback, serve static assets, and rewrite other frontend routes to `index.html`. Deliberately configure HTTPS/origin/proxy settings before deployment. No external deployment, live secrets, branch-protection policy, or promotion from `dev` to `main` is performed here.

## Repository and commands

```text
apps/web/src/        app routing, features/auth form, components, api transport
apps/web/tests/      frontend form and route tests
apps/api/src/        app/server, auth module, config, middleware, health, DB, worker
apps/api/prisma/     schema and committed SQL migrations; client is generated/ignored
apps/api/tests/      deterministic, integration, e2e, and shared test support
infra/postgres/     marked local lifecycle and guarded test/process orchestration
.github/workflows/   pinned-toolchain native PostgreSQL/Chromium CI
docs/                API, architecture, data model, development, tests and planning
```

| Command                                       | Purpose                                                                      |
| --------------------------------------------- | ---------------------------------------------------------------------------- |
| `npm run dev`                                 | Run web and API; either workspace can also run separately.                   |
| `npm run worker` / `start:worker`             | Run source/compiled email worker.                                            |
| `npm run db:setup` / `db:start` / `db:stop`   | Manage only the marked cluster.                                              |
| `npm run db:prepare-tests`                    | Provision restricted test/shadow resources.                                  |
| `npm run prisma:generate` / `prisma:validate` | Generate client / validate schema without migrating data.                    |
| `npm run prisma:deploy` / `prisma:status`     | Explicitly apply/check reviewed local migrations.                            |
| `npm run prisma:new -- add_feature`           | Create a reviewed draft using the dedicated shadow; consult migration guide. |
| `npm run lint` / `typecheck` / `format:check` | Check typed style, types and formatting.                                     |
| `npm run format`                              | Format source/configuration and README.                                      |
| `npm test` / `test:unit` / `test:integration` | Full deterministic+DB / deterministic / DB suites.                           |
| `npm run test:browser:install` / `test:e2e`   | Install Chromium / run real isolated registration smoke.                     |
| `npm run build`                               | Build both applications.                                                     |

The root lockfile owns workspace dependencies; commit it with dependency changes. The exact npm install-script policy covers esbuild, Prisma engines/CLI and Argon2; fsevents remains disabled. Prettier excludes specification/contributor/planning documents and generated output; ESLint uses typed browser/Node rules. No shared package is introduced until code needs it.

## CI, evidence, and next milestone

[GitHub Actions CI](.github/workflows/ci.yml) runs for all PRs to `dev`/`main`, pushes to those branches, and configured manual dispatch once the workflow reaches default `main`. It verifies pinned Node/npm, native PostgreSQL 18, migrations, formatting, lint, types, deterministic/DB tests, builds, and real Chromium smoke. It uses no repository secrets or Docker and stops its marked disposable cluster. [CI design](docs/ci/README.md) records the signed PGDG setup and permissions; [issue #9 validation](docs/planning/m1/validation-issue-9.md) links actual Ubuntu runs. Every new PR run must still be inspected.

M1 means the build starts and meaningful tests run; issue #28 adds session authentication but does not complete FR-01 or the MVP. Full auth UI remains #35; workspace authorization is implemented by #31; client CRUD is implemented by #32; invitations are implemented by #33; account-wide password reset is implemented by #34. The [M2 handoff](docs/planning/m2/handoff.md) lists sessions, membership authorization, invitations, clients, SMTP/durable delivery, and isolation tests. Uploads/private storage remain M4; recurrence/reminders remain M5. Use fictional data only and never accept real financial documents into this foundation.

- [Specification](document-collection-saas-spec.md), [architecture](docs/architecture.md), [data model](docs/data-model.md), [API](docs/api.md)
- [Database setup](docs/development/local-postgresql.md), [Prisma workflow](docs/development/prisma.md), [testing](docs/testing/README.md)
- [M1 checklist](docs/implementation-checklist.md), [plan](docs/planning/m1/implementation-plan.md), [clean-checkout evidence](docs/planning/m1/validation-issue-10.md)
- [GitHub issues](https://github.com/ktul15/document-collection-saas/issues), [M1 milestone](https://github.com/ktul15/document-collection-saas/milestone/1), [Kanban board](https://github.com/users/ktul15/projects/17/views/1) (project access required)

## M2 exit verification

With the prerequisites above installed, run `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build`, `npm run test:integration`, then `npm run test:e2e`. Integration and browser runs must remain sequential because they share the exclusive marked test database. Both now require the pinned native Mailpit binary (`npm run email:install`); Chromium also requires `npm run test:browser:install`. The M2 browser exit follows real invitation and recovery mail captured locally, without publishing mail artifacts. Current results and limitations are in [issue #38 evidence](docs/planning/m2/validation-issue-38.md); the [M3 handoff](docs/planning/m2/handoff.md) defines the next boundary. No new migration, dependency, environment variable or external service is introduced by #38.

## M3 exit verification

Run `npm run lint`, `npm run typecheck`, `npm run format:check`, `npm run test:unit`, `npm run build`, `npm run prisma:validate`, `npm run prisma:generate`, then `npm run test:integration` and `npm run test:e2e` sequentially. Use the marked PostgreSQL test resources, pinned native Mailpit and Chromium described above. Combined acceptance covers template preview/snapshot independence, retry idempotency, request edits/cancellation/activity, dashboard isolation and mobile UI-to-native-SMTP fanout with fresh recipient eligibility. Existing invitation/reset and guarded demo tests remain regressions; captured mail is private and cleaned.

See [issue #59 results and acceptance map](docs/planning/m3/validation-issue-59.md) and the [M3 handoff](docs/planning/m3/handoff.md). Review/user fix selection and actual PR CI/delivery remain gates. No migration, dependency, environment setting or service is added. Full own-client request access, private storage #17, uploads/review/approval-driven completion remain M4; recurrence/reminders remain M5.

## Upload cleanup operations

Issue #63 extends durable upload recovery with capped exponential retry backoff,
namespace checks and `npm run storage:queue` for aggregate backlog/failure counts.
Run the existing worker with the API database and storage configuration; cleanup
progresses with SMTP disabled. No new migration, dependency or environment setting
is required. See [upload maintenance](docs/development/upload-maintenance.md).
