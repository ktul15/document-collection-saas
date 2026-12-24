# Issue #30 — security-action audit persistence

Status: proposed implementation plan, 2026-12-24. Parent: [issue #30](https://github.com/ktul15/document-collection-saas/issues/30), [M2 plan](implementation-plan.md). This document adds no schema, API behavior or database operations.

## Goal and inspected baseline

Persist minimal organization-owned security history atomically with significant state changes. Wire the existing registration/login/logout workflows now, and provide a small transaction-aware writer and explicit event contracts for later membership, client, invitation and reset features.

Prerequisite #29 is merged into dev; its PR CI and post-merge [dev CI](https://github.com/ktul15/document-collection-saas/actions/runs/51544968185) both passed. Current persistence has User, Organization, Membership, Session and Client. Registration already creates identity/owner/session in one transaction and may revoke a presented session. Login verifies passwords outside a transaction, locks the target User, revalidates credentials and rotates the presented session atomically. Logout currently performs a standalone conditional update; it needs a transaction for its audit. Runtime logs use a strict field allowlist and server-generated request IDs.

Sources: product specification, M2 handoff/plan, [ADR 0006](../../decisions/0006-organization-audit-access.md), current Prisma schema, registration/session stores/services/routes, app/server composition, runtime logger and guarded integration/Chromium harness. Preserve the global identity versus tenant business-data boundary.

Planning stays uncommitted until requested. Keep #30 Todo while only planning. When implementation starts, create `feature/30-security-audits` from up-to-date dev, move its project card In Progress and keep unrelated changes out of its commit. Recheck local instructions and read the PostgreSQL/Prisma/testing guides before database operations.

## Persistence contract

Add `AuditEvent` mapped to `audit_events`, with no updatedAt or mutation methods:

| Field | Proposed definition |
|---|---|
| id | UUID primary key, existing PostgreSQL UUID default. |
| organizationId | Required UUID FK to Organization, ON DELETE/UPDATE RESTRICT. No invented organization for global failures or accounts without memberships. |
| actorType / actorId | USER or SYSTEM enum; nullable actorId UUID FK to global User, restrictive delete/update. SQL CHECK requires actorId for USER and NULL for SYSTEM. No actor name/email snapshot. |
| action | Required varchar(80), controlled action vocabulary through runtime validation; SQL non-whitespace check. Use text rather than an enum so subsequent event additions need no enum migration. |
| entityType / entityId | Required varchar(40) controlled entity kind and UUID subject. Auth subjects use USER/ORGANIZATION IDs, never Session IDs. Polymorphic entity IDs have no generic FK; producers must validate tenant ownership for tenant subjects. |
| metadata | Required JSONB object, default `{}`; SQL object-type check and proposed 2,048-byte UTF-8 JSON text limit. Strict per-action schemas impose stronger restrictions before persistence. |
| occurredAt | Required `timestamptz(3)`, database now default; not browser-supplied. Event ID provides deterministic ordering when instants tie. |

Indexes: `(organizationId, occurredAt, id)` for later tenant timeline pagination, and an actorId index for the actor FK. Defer filter-specific action/entity indexes until #40 has a concrete query plan. Existing UUID uniqueness is sufficient; do not add an unused tenant composite key until a child needs one.

The application writer is append-only and exposes insertion only. Add no audit update/delete API; #40 adds owner-only reads. Do not add a trigger that prevents the guarded test cleanup. Database-owner SQL can still mutate rows: this is application append-only history, not a tamper-proof ledger. Retention/erasure policy and separate privileged maintenance remain future operational work. Restrictive FKs preserve referenced actor/organization identity.

## Writer, validation and tenant ownership

Create focused `modules/audit/audit-events.ts` and `audit-writer.ts`. Define a discriminated union of action, entity kind and strict metadata schema using existing validation dependencies. Require an explicit `Prisma.TransactionClient`; the writer must not open its own transaction, construct a pool, accept an HTTP request object, or offer a best-effort background fallback.

Proposed metadata rules: flat object, at most eight approved keys, keys at most 40 characters; values limited to action-specific booleans, bounded integers and fixed enums. No arbitrary descriptive text, nested JSON, spread input, or unknown keys. V1 auth metadata is `{}` except the fixed replacement reason below. Validate UUIDs, allowed action/entity pairings, actor shape and serialized UTF-8 size at runtime, including tests that bypass TypeScript with unknown input. Reject invalid data before INSERT; never include rejected values in exceptions/logs. Reconstruct the stored object from approved fields instead of serializing caller objects. Do not silently truncate or sanitize a secret-bearing object into apparent success.

Never store passwords/hashes, session IDs/bearers/hashes, cookies, CSRF proofs, invitation/reset tokens or hashes, email/phone/contact snapshots, internal notes, request bodies/headers, raw errors/SQL, URLs, mail bodies or document content. Server-generated request IDs remain in operational logs; audit correlation fields are deferred unless a concrete safe use requires them.

The low-level writer is trusted internal infrastructure, not authorization middleware. The authenticated producer determines actor and organization from current persisted identity/membership or the organization just created. No browser-supplied actor/tenant/action metadata. For future tenant resources, services load subjects under the validated organization and pass known IDs; a generic polymorphic ID cannot prove scope. Do not claim the schema alone prevents a trusted caller attributing an event to the wrong tenant.

## Event and organization-association contract

Global session events must not broadcast activity to unrelated firms. For a successful account action, query current persisted ACTIVE memberships in the same transaction. Include OWNER/STAFF memberships and CLIENT memberships whose associated client is not archived. Deduplicate organizations and insert one event per eligible organization using bounded database operations; never silently drop organizations at an arbitrary cap. Accounts with zero eligible organizations still authenticate/logout normally and create zero tenant audit rows. This query defines an event-time membership snapshot, not an authorization grant or a replacement for #31's per-request checks.

| Event | Subject / actor / destination |
|---|---|
| `auth.owner_registered` | ORGANIZATION/new organization ID; USER/new owner; exactly that new organization. Creation/session/audit commit together. |
| `auth.login_succeeded` | USER/authenticated target user ID; USER/target user; their eligible organizations. One event per organization per successful login, not per membership or session row. |
| `auth.logout_succeeded` | USER/presented session's user ID; USER/same user; their eligible organizations, only when this call changes an unrevoked session to revoked. |
| `auth.session_replaced` | USER/previous session's user ID; USER/previous user; their eligible organizations; metadata `{ reason: 'LOGIN' | 'REGISTRATION' }`. Records an actual replacement without logging a session identifier. |

A presented valid cookie can belong to a different account from the new login/registration. Keep replacement events associated with the previous account's organizations and successful-login events with the target account's organizations. Never put the other account's ID, destination firm or email in either event. If both accounts share an organization, the two distinct actions are legitimate; do not collapse them. Failed mutations produce no success/replacement audit rows.

For denied credentials (unknown email, wrong password, disabled account), emit a uniform sanitized operational `security.login_failed` event, not a tenant AuditEvent. Add the controlled logger event using existing safe fields only: server requestId, generic INVALID_CREDENTIALS code and 401 status. No email/user/organization/IP/password/reason-specific value, and no lookup performed just to assign a tenant. Preserve the same public 401 contract, dummy verification, throttling and generic HTTP error logging. Validation/CSRF/rate-limit/database failures retain their existing safe operational classifications; do not mislabel them as wrong credentials.

`GET /auth/me`, CSRF bootstrap, expired-cookie cleanup and anonymous/idempotent logout create no success audit rows. Session expiry alone is not an explicit logout. No historical backfill.

## Auth transaction changes

1. **Registration:** insert the registration event after user/organization/membership/session writes but before commit. If a previous session is replaced, resolve its eligible organizations and add replacement events in that same transaction. Audit failure rolls back the new identity/session and preserves the previous session. Preserve email-specific P2002 mapping and issue cookies only after commit.
2. **Login:** retain Argon2 verification outside transactions and credential revalidation inside. Lock all involved existing User rows (target plus previous user, if different) in deterministic UUID order, once each, before revalidation/revocation. This extends the existing User-lock contract without introducing opposite lock orders for cross-account rotations. Subsequent reset/disable code must honor that contract. After actual revocation/session creation, write target-login and previous-replacement events in the same transaction. Audit failure restores the old session and leaves no new session/events. No external I/O within the transaction.
3. **Logout:** wrap conditional revocation and audit insertion in one transaction; lock the presented User first using the same helper. Only the winning conditional update writes events. Concurrent repeats and anonymous logout remain idempotent. Audit failure rolls back revocation and returns the existing safe error; do not report 204 or clear an otherwise valid session cookie as if logout committed.
4. **HTTP composition:** add safe failed-login logging at a narrow route/service boundary with explicit logger injection; update test fixtures/server composition as needed. Keep successful audit persistence in services/stores rather than route callbacks. Preserve no-store, CSRF, password-work limits, safe responses and post-commit cookie behavior. A response failure after commit cannot undo a persisted success; do not automatically retry auth mutations to hide an ambiguous outcome.

## Contracts reserved for subsequent issues

Document these producer contracts now; do not ship dummy endpoints or events before their state transitions exist:

| Issue | Proposed actions and atomic scope |
|---|---|
| #31 | `membership.revoked`, `membership.reactivated`, `workspace.settings_updated`: validated organization, actor and real subject; metadata limited to role/fixed changed-field names, never contact or settings value snapshots. Last-owner/role rules stay in that service. |
| #32 | `client.created`, `client.updated`, `client.archived`, `client.reactivated`: same-tenant client UUID; no business-name/contact/internal-note values. Archive/unarchive never implicitly reactivates revoked memberships. |
| #33 | `invitation.created`, `invitation.reissued`, `invitation.revoked`, `invitation.accepted`: tenant invitation UUID and minimal role enum; no invited email/token/mail body. Acceptance/membership/session/audit commit together. |
| #34 | `auth.password_reset_succeeded`: USER/reset user UUID in currently eligible organizations only, within password replacement/token-consumption/all-session revocation transaction. Global reset still works with zero memberships; unknown email/reset request creates no tenant event. Do not fan out reset mail or invent a tenant. |

SYSTEM actors are supported and tested by the writer for future worker actions. Do not emit worker-success events for the currently idle worker. #40 remains the owner-only paginated read API/UI per ADR 0006; staff request activity belongs to later M3/M4 work.

## Implementation sequence and expected files

| Step | Work | Estimate |
|---|---|---:|
| 1 | Add Prisma model/relations/actor enum and reviewed additive migration; implement object/size/actor checks and indexes. Preserve all applied migrations. | 0.5 h |
| 2 | Implement strict event schemas, transaction-only writer and transaction-local eligible-organization lookup; unit-test metadata boundaries. | 0.5 h |
| 3 | Wire registration/login/logout, deterministic User locking and safe failed-login operational logging without changing public DTOs. | 0.75 h |
| 4 | Add real database failure/concurrency tests; extend cleanup, inventories, upgrade evidence and browser assertions. | 0.75 h |
| 5 | Update API/data model/testing/lock-contract docs; run required checks and record actual evidence. | 0.5 h |
| | **Working estimate** | **3 h** |

This is a proposed revision from issue #30's 2-hour working estimate (original allocation 0.75 hour), reflecting multi-organization/cross-account audit attribution, lock coordination and guarded harness work. Review/CI delays are additional. No GitHub estimate or parent milestone total changes as part of planning; reconcile them explicitly when implementation is authorized rather than cutting required tests to fit.

Expected files:

- `apps/api/prisma/schema.prisma`, `apps/api/prisma/migrations/<new>/migration.sql`: additive audit schema and named SQL checks. Generate the ignored client, never edit/commit it.
- `apps/api/src/modules/audit/audit-events.ts`, `audit-writer.ts`, and a small organization-association helper if useful: strict event definitions and typed transactional insertion.
- `apps/api/src/modules/auth/registration-store.ts`, `session-service.ts`, `session-store.ts`, `routes.ts`: atomic events, ordered locks, idempotent logout and sanitized failure handling.
- `apps/api/src/runtime/logger.ts`, `server.ts`, and `app.ts` only if dependency injection needs it: controlled logging/composition; preserve importable factories.
- `apps/api/tests/audit.test.ts`, existing auth unit tests, `apps/api/tests/integration/audit.test.ts`, registration/session tests and `tests/e2e/registration.spec.ts`: validation, real rollback/tenant/concurrency and browser regression.
- `apps/api/tests/support/postgres.ts`, `identity.test.ts`, `infra/postgres/prisma.js`: audit-first cleanup (before referenced users/organizations), explicit TRUNCATE inventory, expected sixth feature table and existing clean/no-op/populated-M1 upgrade checks. Add a populated pre-audit upgrade case preserving #29 clients/memberships, with no backfill; keep resets under the shared verified lock, not inside parallel test files. Extend deterministic runner tests if orchestration changes.
- `docs/data-model.md`, `docs/api.md`, `docs/testing/README.md`, `docs/development/prisma.md` and `docs/planning/m2/validation-issue-30.md`: schema/event/append-only boundaries, auth failure policy, reset/lock handoff, exact results and limits. Keep the specification/ADR policy unchanged.

No new dependency, environment variable, SMTP service, worker queue, UI or lockfile change is expected. Reuse the shared Prisma/pg pool and existing validation/logger facilities.

## Acceptance and validation matrix

| Area | Required checks |
|---|---|
| Schema/writer | USER actor requires existing user; SYSTEM requires NULL actorId; required organization exists; UUID/actor/action/entity checks; metadata must be object within byte limit. Test invalid actor pairs, unknown action/keys, nested/secret fields, oversized and multibyte inputs, and deterministic timestamps/IDs. Invalid payloads produce safe errors without echoing values. |
| Redaction | Explicit synthetic passwords/hashes/tokens/session IDs, email/phone/notes/URLs/mail bodies never enter persisted metadata or logs. Assert exact allowed event shape as well as absence of sentinel values. Controlled logger ignores arbitrary extra fields. |
| Registration | Owner/session plus one registration audit commit; duplicate/validation/session failure adds no event. Inject audit failure and prove all new rows roll back, old session stays valid and no new cookie is issued. Verify safe error classification remains accurate. |
| Login attribution | Multiple eligible organizations receive one event each; unrelated/revoked/archived-client organizations receive none; zero-membership login succeeds without invented tenant. Cross-account cookie replacement keeps each account's events in its own destinations, with no other-account identifiers. |
| Login failure/rollback | Unknown/wrong/disabled credentials have identical public/log classification and no tenant rows. Inject audit failure after a real session write: new session/event absent and previous session valid. No sensitive raw exception in HTTP/logs. |
| Logout/concurrency | Actual revoke/audit atomic; anonymous/stale/repeated logout adds no event. Two synchronized requests using the same session yield at most one logout event per organization. Audit-failure rollback preserves usable session/cookie. Concurrent rotation/registration duplicate tests still produce only committed events. |
| Lock coordination | Exercise crossed A→B/B→A logins with sorted User locks, and existing login-versus-credential-reset simulations. Synchronization barriers/observed contention and bounded waits, no sleeps or unbounded retries. Failed competing transactions leave no partial audit rows. |
| Tenant contracts | Synthetic two-tenant/archived-client fixtures prove persisted destination selection; future subject producers use scoped lookups. No unguarded audit read/write/update/delete endpoint; owner/staff/client viewer authorization remains #40's gate. |
| Migration/harness | Clean replay/no-op deployment; populated M1 and pre-audit #29 upgrades preserve all existing values and add zero history rows. Audit-first cleanup works across serial suites and Chromium. Existing registration UI/session/login/logout behavior remains valid; browser artifacts contain no sensitive traces. |

Use pinned Node 24.21.0/npm 11.19.0, and only marked local resources after reading `docs/development/local-postgresql.md`, `docs/development/prisma.md` and `docs/testing/README.md`:

```sh
npm run db:prepare-tests
npm run prisma:new -- security_audits
# Review generated SQL and add named custom checks before applying.
npm run prisma:format
npm run prisma:validate
npm run prisma:generate
npm run lint
npm run typecheck
npm run test:unit
npm run test:integration
npm run build
npm run format:check
npm run test:browser:install
npm run test:e2e
```

No schema push, applied-migration edits or test resets of development/shadow targets. The standard guarded create-only workflow may use the dedicated shadow and apply existing pending history to development as documented; tests reset only the marked test database. Record exact outcomes in the validation record and inspect the actual feature PR's CI before merge. These are planned checks, not results claimed by this document.

## Review, delivery and completion

Before staging/commit, run senior-code-reviewer on every changed file, list every finding/suggestion and obtain the user's fix selection. Apply selected fixes and verify them; keep unrelated edits out of the commit. Include `Closes #30` in commit body/PR. Merge only complete passing work into dev, push, close #30 with branch/target/validation evidence and mark its card Done. Then provide Why/What/How/Validation and every modified file. No main promotion or deployment.

Done means sanitized tenant-owned events persist with actual registration/login/logout transactions, rollback and negative/concurrent cases pass, global failures remain non-identifying operational logs, safe auth/cookie behavior is preserved, and docs describe the real guarantees. Deferred: historical backfill, full audit query API/UI (#40), scoped role administration (#31), actual client/invitation/reset producers (#32–#34), durable email (#16), request activity, tamper-proof storage and production retention tooling.
