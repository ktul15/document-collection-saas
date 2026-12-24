# Identity and tenancy data model

Issue #5 implements the M1 persistence baseline: users, organizations, memberships, and sessions. The [Prisma schema](../apps/api/prisma/schema.prisma), [reviewed initial SQL](../apps/api/prisma/migrations/202612230001_identity_tenancy/migration.sql), additive [CLIENT enum](../apps/api/prisma/migrations/20261224075712_client_role/migration.sql), [client constraints](../apps/api/prisma/migrations/20261224075713_client_membership_constraints/migration.sql) and the [audit migration](../apps/api/prisma/migrations/20261224114207_security_audits/migration.sql) are the source of truth. Issue #6 uses these tables for transactional owner registration; the schema alone does not implement an endpoint. Issue #28 uses the existing Session table for authenticated registration/login/logout/me without a new migration; scoped tenant authorization remains #31.

```mermaid
erDiagram
    users ||--o{ memberships : joins
    organizations ||--o{ memberships : contains
    users ||--o{ sessions : authenticates
    organizations ||--o{ clients : owns
    clients |o--o{ memberships : scopes
    organizations ||--o{ audit_events : records
    users |o--o{ audit_events : acts
```

## Implemented tables

| Table | Main fields and constraints |
|---|---|
| `users` | DB-generated UUID; unique `normalized_email`; display name; password hash text; ACTIVE/DISABLED status; created/updated instants. |
| `organizations` | DB-generated UUID; required name; timezone defaults to UTC; reminders-enabled preference defaults true; created/updated instants. |
| `clients` | DB-generated UUID; required organization/business name; optional reference/contact metadata/internal notes; archive state; composite tenant key; created/updated instants. |
| `memberships` | DB-generated UUID; required organization/user foreign keys; OWNER/STAFF/CLIENT role; nullable clientId constrained by role; ACTIVE/REVOKED status; unique `(organization_id, user_id)` across all statuses; created/updated instants. |
| `audit_events` | Required organization; USER/SYSTEM actor with paired actorId; action, entity type/UUID, bounded JSONB metadata and occurredAt; append-only application writer. |
| `sessions` | DB-generated UUID; user foreign key; unique canonical 64-character lowercase hex token hash; expiry/revocation and created/updated instants. No raw bearer token or cached membership role. |

All SQL names are snake_case; Prisma maps them to camelCase. IDs default to PostgreSQL `gen_random_uuid()` without requiring an extension. Instants use `timestamptz(3)` and round-trip as UTC JavaScript Dates; SQL display timezone can differ. `updatedAt` is maintained by Prisma's `@updatedAt`; raw SQL updates must set it explicitly. It is not a database trigger.

The initial and client-constraint migrations are wrapped in BEGIN/COMMIT; the enum addition commits separately. Prisma enums enforce valid statuses/roles and NOT NULL enforces required fields. Custom SQL checks require normalized nonempty whitespace-free email, nonblank names/hash/timezone, canonical session hash shape, expiry after creation, and revocation no earlier than creation. Email normalization means trim/lowercase at the API and a matching database check; provider-specific dot/plus aliases are not merged. API input validation remains necessary, including email format, IANA timezone validity, and actual password hashing in #6. A text column cannot prove a value was securely hashed; integration fixtures use explicitly synthetic hashes.

## Relationships and tenant boundaries

Users and sessions are global identities; organizations are tenant roots. Memberships and clients are tenant-scoped and always have a non-null organization ID. A user may join several organizations, but cannot accumulate duplicate membership rows even after revocation; reactivation follows the explicit policy below.

Foreign keys restrict deleting or changing IDs of referenced users/organizations. They prevent missing references, not unauthorized access. They do not enforce owner count, last-owner removal, membership activity, account status, or session expiry at request time. Session expiry/account status are checked by #28; scoped membership and owner-count policies remain #31. M1 registration in #6 creates one owner membership atomically. Issue #28 rejects expired/revoked sessions; #31 must recheck active membership on each scoped request.

Issue #29 adds CLIENT, client records and client scope together. CLIENT requires clientId; OWNER/STAFF require NULL. The named SQL `memberships_role_client_check` applies to all statuses and to inserts/updates. The composite `(organization_id, client_id)` FK references `clients(organization_id, id)` with restrictive deletion/key updates, preventing cross-tenant links. The unique organization/user key still spans revoked rows.

For future tenant-scoped parent/child models, add a unique `(organization_id, id)` parent key where needed and composite foreign keys such as `(organization_id, client_id)` referencing `clients(organization_id, id)`. Also preserve the actual request/item/submission chain. These are conventions for later migrations, not claims that future tenant resource constraints already exist.

## Indexes and sessions

- Unique normalized user email.
- Unique organization/user membership; user/status index supports workspace lookup and the user FK.
- Unique session token hash; user/expiry index supports invalidation/user lookup; expiry index supports later bounded cleanup.

Issue #28 generates opaque session tokens and stores only their hashes. Expired/revoked session rows remain stored; there is no PostgreSQL TTL deletion. Runtime expiry/revocation checks are implemented by #28; bounded worker cleanup remains deferred. Session foreign keys do not bind one global session to a particular organization.

## Staged target model

| Milestone | Additional persistence |
|---|---|
| M2 | Clients and client-role constraints (#29) and security-action audits (#30) delivered; invitations, notification jobs/leases and configured password-reset persistence. |
| M3 | Templates/items, requests/items, idempotency records, request activity/audit extensions. |
| M4 | Submissions, current-version/review relationships, storage consistency records. |
| M5 | Recurring rules/cursors, occurrence uniqueness, reminder extensions and maintenance. |
| M6 | Evidence-driven refinements and acceptance/regression verification. |

The full target remains specification section 10 and [ADR 0004](decisions/0004-schema-and-migration-ownership.md). Neither this six-table schema nor passing constraint tests is proof of application tenant isolation. See [Prisma workflows](development/prisma.md) and [issue #5 validation](planning/m1/validation-issue-5.md) for migration/test evidence and limits.

## M1 handoff

[Clean-checkout evidence](planning/m1/validation-issue-10.md) verifies migrations and registration with newly generated local resources. [M2 handoff](planning/m2/handoff.md) preserves the next schema/authorization dependencies. Applied migration history remains immutable; no schema change is part of the M1 handoff.

## Client persistence — issue #29

Client is a business independent of login identity. It has a UUID, required organization/business name, nullable reference code/contact name/email/phone/internal notes, nullable archivedAt and created/updated instants. Multiple contacts may share one client; one user may have distinct memberships in different organizations. Contact metadata grants no login/access rights. Business names and reference codes are not unique.

Business name is varchar(160), reference code 80, contact name 120, email 320 and phone 64. Notes are text with an 8,000-character SQL limit. Required client names contain a non-whitespace character; optional client strings are NULL or contain a non-whitespace character, including rejection of tab/newline-only values. Later client APIs normalize/validate inputs; these database checks do not validate email/phone formats. Internal notes must stay out of client-safe DTOs. The client API issue #32 must retain or explicitly reconcile these field limits.

`clients_organization_id_key` supplies the composite parent key. `clients_organization_archive_name_idx` indexes organization/archive/name lists; `memberships_organization_client_idx` supports contact lookup and the composite FK. Clients reference organizations with RESTRICT on delete/update. Referenced clients cannot be deleted or have referenced keys changed, even with revoked contacts. Unreferenced clients remain SQL-deletable; business APIs expose archival, not hard deletion. Future history tables need their own restrictive FKs.

Revocation retains the row, role and client scope. Explicit reactivation updates that same row only after authorization, active-account and active-client checks, with unchanged role/client scope. Conflicting invitations must be rejected rather than overwriting membership scope. Archive/unarchive preserves memberships and never revives revoked access. Current membership plus client archive state must be checked on scoped requests. These application policies arrive in #31–#33; no archive/access endpoint or authorization is supplied by this schema.

The two additive migrations commit CLIENT before the next transaction uses it in the CHECK. Existing owners/staff acquire NULL clientId without data rewrites. Applied M1 SQL stays unchanged. Guarded tests cover clean replay, unchanged redeploy and populated-M1 identity/session preservation; see [issue #29 validation](planning/m2/validation-issue-29.md). No migration runs automatically at API/worker startup.

## Security audit persistence — issue #30

`audit_events` is organization-owned, with required organization and optional global User actor FKs using RESTRICT on deletion/key updates. USER requires actorId; SYSTEM requires NULL actorId. Events have DB-generated UUID/occurredAt (`timestamptz(3)`), required bounded action/entity type, UUID entityId and JSONB object metadata capped at 2,048 bytes of PostgreSQL JSON text. There is no updatedAt. Polymorphic subjects have no generic FK: trusted producers must load tenant subjects under validated organization scope. The actor FK proves identity existence, not authorization.

The organization/time/id index supports deterministic tenant history; actorId has its own FK lookup index. Normal application code exposes only an insert writer and no audit mutation/read API. The writer requires the active callback's Prisma transaction, never opens its own transaction, and rejects invalid event shapes with a fixed safe error. Prisma transaction/client types are structural; this is a trusted internal calling contract, not runtime transaction attestation. Privileged owner SQL and guarded test cleanup can mutate/delete rows, so history is application append-only rather than tamper-proof storage. Retention/erasure and archival of the ledger remain operational follow-ups.

V1 actions are `auth.owner_registered`, `auth.login_succeeded`, `auth.logout_succeeded` and `auth.session_replaced`. Action-specific schemas reject unknown keys, nested/free-form metadata, invalid actor pairing and entity/action mismatches. Current metadata is `{}` or the replacement reason enum LOGIN/REGISTRATION. Later actions must extend these explicit schemas. No session IDs, credentials/hashes, contact details/internal notes, tokens, URLs or mail bodies enter events. Auth subjects use organization/user UUIDs, never a session UUID. The data layer's generic text/JSON columns do not themselves enforce the full application vocabulary.

Registration writes only to the new organization. Account login/logout/replacement events use current ACTIVE memberships; CLIENT memberships additionally require an unarchived client. Zero eligible memberships means zero tenant events without breaking the global account action. Cross-account rotation attributes login to the target user's organizations and replacement to the previous user's organizations; neither event mentions the other account. Selection is a transaction-local membership snapshot, not an access grant. Logout writes only on a real conditional revoke. All state changes and required audit writes commit/roll back together. Unknown/wrong/disabled login failures produce uniform sanitized operational logs, never tenant events. Owner-only history reads remain #40 per ADR 0006.

## Email persistence — issue #16

Additive migration `20261224145152_durable_email` adds `notification_jobs`, `account_notification_jobs` and minimal `password_reset_tokens`. Tenant jobs have required organization/source references and unique organization/logical key; #33 adds the same-tenant invitation source FK with its model. Account jobs require a User and composite same-user reset-token FK, a unique resetTokenId and unique logical key; no organization/membership is required. #34 owns reset lifecycle behavior.

Both lanes persist bounded state/attempts, due schedule/expiry, random claim token/lease, authenticated encrypted payload, fixed safe error code and timestamps. SQL checks enforce event/state/attempt/lease/payload/finishedAt combinations and token hash shape. Partial due/lease/expiry indexes support bounded claims/recovery/cleanup. A content fingerprint rejects mismatched duplicate enqueue after payload purge; terminal records preserve deduplication. No raw token or recipient is stored outside ciphertext. See [email guide](development/email.md) for key retention and producer atomicity.
