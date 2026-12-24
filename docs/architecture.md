# Architecture baseline

**Status:** M1 implements the npm workspace, native PostgreSQL lifecycle, four-table identity schema, API configuration/health/errors, atomic owner registration, responsive public shell, idle worker and database/browser/CI checks. M2 #28–#31 add sessions/CSRF, client membership constraints, audit persistence and workspace authorization. Issue #32 adds client management and #16 adds native SMTP/durable email. Document/storage and later scheduling responsibilities below remain design targets. [Issue #10 evidence](planning/m1/validation-issue-10.md) records clean-setup verification.

The [product specification](../document-collection-saas-spec.md), especially sections 1, 4, 9, 10, and 17, defines the requirements. The [implementation checklist](implementation-checklist.md) tracks delivery. The root lockfile and manifests pin the scaffold toolchain/dependencies; see README for setup and the validated versions. This architecture document makes no broader compatibility claims.

## Runtime boundaries and target responsibilities

Use a modular monolith with a browser application and two backend processes from one API workspace: Express handles health, session authentication, registration and workspace/member administration; the separate Node worker currently checks PostgreSQL and stays idle. Durable background work is a later implementation. Both backend processes share domain services and PostgreSQL persistence; neither requires internal HTTP calls to the other.

```mermaid
flowchart LR
    Browser[React browser app] -->|HTTPS /api/v1| API[Express API]
    API --> DB[(PostgreSQL)]
    API -.-> Storage[Private storage - M4]
    Worker[Node worker] --> DB
    Worker -.-> Mail[SMTP transport - M2]
    Worker -.->|Orphan reconciliation when implemented| Storage
```

| Boundary | Responsibility |
|---|---|
| Browser | React/Vite, React Router, TanStack Query, React Hook Form/Zod, Tailwind, accessible forms and responsive layouts. Treat all browser input as untrusted. |
| API | Validate input, resolve identity and membership, authorize resources, execute domain transitions, and return safe DTOs/errors. Stream authorized uploads/downloads. |
| Worker | Claim persisted work, enforce current eligibility, run recurring scans, send notifications, retry failures, and clean up expired records/orphans in bounded batches. |
| PostgreSQL | Store relational business data, sessions, durable jobs, audit events, constraints, and transactional state. Access through Prisma and reviewed parameterized SQL where necessary. |
| Private storage | Hold document binaries using generated keys; database holds metadata and references. No permanent public URLs or browser-held storage credentials. |
| SMTP | Deliver notifications outside database transactions; introduce native Mailpit or an equivalent local sink in M2 and use synthetic recipients. |

Docker/Compose is deferred by user decision. M1 issue #3 provides native/local PostgreSQL and development configuration through the [local setup guide](development/local-postgresql.md); minimal durable invitation/password-reset email delivery arrives in M2, private development storage setup and real upload/review in M4, and recurring generation/reminders in M5. Production hosting is a later configuration task, not a deployment performed by this issue. [ADR 0005](decisions/0005-defer-docker.md) records the changed local setup decision; the earlier documentation-only decision provisioned no services; actual database validation is recorded separately for #3.

## Workspace and module organization

Use npm workspaces and strict TypeScript. Current source areas and the deliberately deferred shared package:

```text
apps/web/src/           app/, features/, components/, api/
apps/api/src/           modules/, middleware/, infrastructure/, worker/, config/
apps/api/prisma/        schema.prisma and reviewed migrations/
packages/shared/       not created; add only when code is actually shared
infra/                 local infrastructure support
```

Web routing/form modules, API auth service/data access, Prisma migrations and native infrastructure helpers exist. Additional domain modules arrive with their features. Keep routes thin: validated transport input → authorization → domain/service function → explicit data access. Organize backend modules around auth, organizations, clients, templates, requests, submissions, recurrence, notifications, and audit as they are introduced. Worker entry points call the same applicable domain rules. Avoid unused shared packages, generic repositories, microservices, and event buses. See [ADR 0001](decisions/0001-modular-monolith.md).

Issue #4 implements the [API foundation](api.md): a schema-independent `pg` connectivity adapter, validated config, health routes, safe errors/logging, and bounded API/worker lifecycle. The worker remains explicitly idle. The #5 Prisma client shares its bounded pool, and #6 implements the registration service/transaction.

## Identity and tenant authorization

A user is global; a membership connects that user to one organization. M1 introduced OWNER/STAFF; M2 #29 adds CLIENT with its required same-organization client relation. Users may belong to multiple organizations, with at most one membership per user/organization under the specified unique constraint. A client-role membership must reference that organization's client record.

For each protected request, the intended sequence is:

1. Resolve a valid, unexpired, non-revoked server-side session to a user.
2. Validate the route's organization ID against that user's active membership; an ID is a resource selector, not proof of access.
3. Apply the operation's role policy and constrain every tenant query by the validated organization ID. Client queries additionally constrain the membership's client ID.
4. Verify the referenced resource chain, active/archive state, and expected workflow state before reading or mutating it. Recheck membership on subsequent calls so revocation takes effect, including downloads.
5. Return a safe DTO; use 404 for inaccessible cross-scope resources and the specification's consistent errors for other failures.

Owners/staff review documents within their organization; clients upload only to their own requests. Worker system actions require explicit organization context and eligibility checks, including archived clients and revoked recipients. UI route guards are usability aids; server checks enforce access. Composite foreign keys reinforce structural isolation but do not replace authorization. See [ADR 0002](decisions/0002-tenant-relational-integrity.md) and [ADR 0003](decisions/0003-server-side-sessions.md).

## Persistence and consistency

Use UUID primary keys, non-null organization IDs on tenant tables, consistent snake_case SQL names, and timestamptz for instants. Calculate calendar rules with explicit IANA timezones. Use foreign keys and tenant-aware composite references, uniqueness, and check constraints; reserve bounded JSONB for metadata/settings.

The full target logical model remains specification section 10: users, organizations, memberships, sessions, invitations, clients, templates, template items, requests, request items, submissions, recurring rules, notification jobs, audit events, and idempotency records. Implement it in stages rather than creating unused feature tables now. [ADR 0004](decisions/0004-schema-and-migration-ownership.md) maps milestones and migration ownership.

Critical transitions use transactions. Owner registration creates user, organization, and owner membership atomically. Later upload/review/cancel paths lock the common request row in a consistent order and validate current state; approval and request completion commit together. Template items are snapshotted into immutable request definitions; submission file versions remain immutable.

Later migrations must add constraints that prevent duplicate occurrence/event keys. Workers use short job-claim transactions with row locks, leases, and claim tokens; external email and storage I/O remain outside retriable transactions. Email remains best-effort at-least-once. Storage/DB failures need compensation or recorded orphan reconciliation, not claims of a distributed transaction. Expiry checks are explicit; indexed worker cleanup removes expired rows later.

## M1 boundary and validation

M1 creates the workspace, native/local PostgreSQL setup, initial identity schema, API/worker entry points, UI shell, atomic owner registration with password hashing, and initial tests/CI/documentation. Session table design is groundwork only. Registration does not issue a session in M1; the UI must explain that sign-in is not available yet. FR-01 and the specification's session-established onboarding acceptance check remain incomplete until M2.

M2 delivers session lifecycle, current-user workspaces, roles, invitations, client management, and tenant-isolation tests. Invitation and configured password-reset flows also introduce a minimal durable notification queue and SMTP worker delivery: enqueue with the relevant database change, claim with leases/tokens, send outside the transaction, retry transient failures with bounded backoff, and recover expired claims. Validate token expiry/revocation and recipient eligibility before sending; never log token-bearing content. Use the native/local sink tracked in [M2 issue #16](https://github.com/ktul15/document-collection-saas/issues/16). Later features extend this foundation with their required event types; M5 adds recurring scans, reminder scheduling/eligibility, and operational visibility. Email remains asynchronous and best-effort at-least-once from M2 onward. M3–M6 deliver request workflows, private uploads/review, recurring work, and final acceptance/hardening as detailed in the checklist. Authentication protects business routes before those routes are exposed; placeholders must not imply usable protected functionality.

Current validation includes strict lint/type/build checks, configuration/HTTP/pool/shutdown tests, real PostgreSQL constraints/registration/rollback/concurrency tests and actual Chromium registration. CI verifies those paths on Ubuntu with native PostgreSQL; local verification also covers macOS. These are M1 evidence, not session/tenant/business lifecycle acceptance. The [test guide](testing/README.md), [CI guide](ci/README.md), [M1 handoff evidence](planning/m1/validation-issue-10.md) and [M2 handoff](planning/m2/handoff.md) separate delivered behavior from future requirements. Use synthetic organizations/documents only.


## Workspace mutation lock contract — issue #31

One app-composed security instance serves auth and organization routes; cookies, Origin checks and CSRF proof binding stay identical. Only matched organization routes perform session lookup. Thin routes validate transport input; organization services resolve fresh persisted membership and return explicit DTOs. OWNER/STAFF scope covers the organization; CLIENT scope carries its persisted clientId and requires an unarchived client. Later resource repositories must add that clientId to every client query; the workspace context endpoint does not implement client CRUD or files.

Read-only context/member-list services recheck session and scope in a RepeatableRead transaction. Member rows and total use the same snapshot. A request that begins after committed revocation is denied; a read snapshot already in progress may finish. No authorization or identity cache substitutes for persisted checks.

PATCH and DELETE take short default ReadCommitted transactions. First check persisted session/scope/capability and the scoped target role to reject known denials before acquiring mutation locks. Then lock existing involved User rows in sorted UUID order using auth's lockUsers helper, then the Organization row. Re-read session expiry/revocation/account status and active actor membership after waiting; DELETE re-reads the scoped target too. The pre-lock target lookup discovers its user for ordered locks; early permission checks are not a substitute for authoritative post-lock rechecks. Organization locking serializes workspace mutations; conditional status updates supplement it. Owner removal is unsupported, and a transaction-local count provides the specific sole-owner conflict. No external I/O occurs within the transaction. Audit insert failure rolls back the change.

Future producers touching overlapping authority must follow User (sorted) → Organization → Client (if needed) → Membership (sorted), and recheck eligibility after locks. Never acquire a User lock while holding Organization/Client/Membership locks. #31 needs no explicit Client/Membership row locks because its supported writers serialize on Organization; #32 archive and #33 invitation/reactivation must honor the same organization serialization. Existing login/logout/reset coordination starts with ordered Users and has no inverse Organization lock dependency. Membership revocation preserves the global session and other organizations. Unexpected database failures propagate through safe errors; there is no automatic retry or external side effect in these services.

Workspace name/timezone/reminder changes and actual ACTIVE-to-REVOKED transitions append sanitized audits in their own transaction. No-op updates/repeated revocation add no event. Client archive/reactivation never implicitly changes revoked membership status. Owner team listing is owner-only; staff contact listing remains a separate client-scoped feature. Ownership transfer, role editing and membership-reactivation endpoints are excluded.


## Client lifecycle and future producers — issue #32

Client routes share the app-composed auth security instance. Strict transport schemas feed a feature service and scoped store; explicit staff/client-safe selects prevent internal metadata from entering contact responses. Every resource lookup carries organizationId; contact detail adds the server-derived clientId and archivedAt NULL. Directory/contact count and page queries share a RepeatableRead transaction. Read snapshots already in progress may finish after archive; a subsequent call observes committed archive/revocation.

Create/edit/archive/reactivate follow #31's sorted User → Organization lock order, rejecting known denials before locking and rechecking persisted session/account/membership afterward. Existing client writers serialize on Organization; conditional tenant-scoped updates and sanitized audit writes share the transaction. Archive changes archivedAt only, preserving membership status and history; reactivation never revives REVOKED membership or invalid authentication. No-op state/metadata changes emit no audit.

`modules/clients/client-store.ts` exports `requireActiveClient(tx, trustedScope, clientId)` for future producers. It proves same-organization active existence; it is not a standalone concurrency mechanism or a replacement for client ownership checks. Invitation issuance/reissue/acceptance (#33), delivery eligibility (#16), and later requests/uploads/recurrence/reminders must coordinate authority and state with the established User → Organization → Client → Membership order and recheck inside their transaction. Never acquire User while holding Organization. External mail/storage I/O remains outside transactions and needs the relevant feature's own race/eligibility contract.

Issue #32 tests both serialization orders using the real archive service and a synthetic state producer consuming this helper. This proves the coordination boundary, not absent invitation/upload/worker behavior. Those features require their own real producer races when implemented. Contact directory is client-scoped and owner/staff accessible; organization team administration remains owner-only.

## Durable email foundation — issue #16

The separate Node worker now supports a small PostgreSQL queue and local Nodemailer transport. It shares the existing bounded Prisma/pg pool; runtime connections explicitly use UTC to avoid the pinned adapter's offset-free timestamp conversion on non-UTC PostgreSQL installations. SMTP runs outside database transactions, after committed SKIP LOCKED claims and fresh typed eligibility checks. Random lease tokens guard acknowledgments/retries; bounded recovery and cleanup prevent abandoned claims and expired token payloads from accumulating.

Tenant invitation jobs require organizationId; global account reset jobs require User/PasswordResetToken and have no organization dependency. Payloads are encrypted with separately configured authenticated-encryption keys and removed on terminal/expired transitions. Terminal deduplication rows remain. #33/#34 own real source lifecycles and handler registration; the default worker fails unsupported events closed. Delivery is best-effort at-least-once, with a send/ack crash duplicate window and a final-check/send revocation race. [Email guide](development/email.md) defines the full contract and local-only sink boundaries.

Approved review fixes make cancellation destroy active SMTP sockets, key configuration failures halt worker claims without exhausting jobs, and native lifecycle mutations serialize across processes. Expired work does not keep retired payload keys required at startup; a claim raced by key rollout rolls back without consuming an attempt. These cases have dedicated regression tests.
