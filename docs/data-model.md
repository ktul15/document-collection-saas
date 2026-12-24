# Identity and tenancy data model

Issue #5 implements the M1 persistence baseline: users, organizations, memberships, and sessions. The [Prisma schema](../apps/api/prisma/schema.prisma) and [reviewed initial SQL](../apps/api/prisma/migrations/202612230001_identity_tenancy/migration.sql) are the source of truth. Issue #6 uses these tables for transactional owner registration; the schema alone does not implement an endpoint. Issue #28 uses the existing Session table for authenticated registration/login/logout/me without a new migration; scoped tenant authorization remains #31.

```mermaid
erDiagram
    users ||--o{ memberships : joins
    organizations ||--o{ memberships : contains
    users ||--o{ sessions : authenticates
```

## Implemented tables

| Table | Main fields and constraints |
|---|---|
| `users` | DB-generated UUID; unique `normalized_email`; display name; password hash text; ACTIVE/DISABLED status; created/updated instants. |
| `organizations` | DB-generated UUID; required name; timezone defaults to UTC; reminders-enabled preference defaults true; created/updated instants. |
| `memberships` | DB-generated UUID; required organization/user foreign keys; OWNER/STAFF role; ACTIVE/REVOKED status; unique `(organization_id, user_id)` across all statuses; created/updated instants. |
| `sessions` | DB-generated UUID; user foreign key; unique canonical 64-character lowercase hex token hash; expiry/revocation and created/updated instants. No raw bearer token or cached membership role. |

All SQL names are snake_case; Prisma maps them to camelCase. IDs default to PostgreSQL `gen_random_uuid()` without requiring an extension. Instants use `timestamptz(3)` and round-trip as UTC JavaScript Dates; SQL display timezone can differ. `updatedAt` is maintained by Prisma's `@updatedAt`; raw SQL updates must set it explicitly. It is not a database trigger.

The SQL migration is wrapped in BEGIN/COMMIT. Prisma enums enforce valid statuses/roles and NOT NULL enforces required fields. Custom SQL checks require normalized nonempty whitespace-free email, nonblank names/hash/timezone, canonical session hash shape, expiry after creation, and revocation no earlier than creation. Email normalization means trim/lowercase at the API and a matching database check; provider-specific dot/plus aliases are not merged. API input validation remains necessary, including email format, IANA timezone validity, and actual password hashing in #6. A text column cannot prove a value was securely hashed; integration fixtures use explicitly synthetic hashes.

## Relationships and tenant boundaries

Users and sessions are global identities; organizations are tenant roots. Memberships are the tenant-scoped table in this stage and always have a non-null organization ID. A user may join several organizations, but cannot accumulate duplicate membership rows even after revocation; reactivation policy belongs to M2.

Foreign keys restrict deleting or changing IDs of referenced users/organizations. They prevent missing references, not unauthorized access. They do not enforce owner count, last-owner removal, membership activity, account status, or session expiry at request time; future services must enforce those policies transactionally. M1 registration in #6 creates one owner membership atomically. M2 must reject expired/revoked sessions and recheck active membership on each scoped request.

CLIENT is intentionally absent from the role enum: no unscoped client memberships can be created before M2 adds client records, the role, and the required same-tenant client relation together. No client ID placeholder column or unused client table exists now.

For future tenant-scoped parent/child models, add a unique `(organization_id, id)` parent key where needed and composite foreign keys such as `(organization_id, client_id)` referencing `clients(organization_id, id)`. Also preserve the actual request/item/submission chain. These are conventions for later migrations, not claims that future tenant resource constraints already exist.

## Indexes and sessions

- Unique normalized user email.
- Unique organization/user membership; user/status index supports workspace lookup and the user FK.
- Unique session token hash; user/expiry index supports invalidation/user lookup; expiry index supports later bounded cleanup.

Hash shape is storage groundwork for M2, not a token generator or authentication implementation. Expired/revoked session rows remain stored; there is no PostgreSQL TTL deletion. Runtime expiry/revocation checks and worker cleanup arrive with their feature issues. Session foreign keys do not bind one global session to a particular organization.

## Staged target model

| Milestone | Additional persistence |
|---|---|
| M2 | Clients, invitations, security-action audits, notification jobs/leases and configured password-reset persistence; client-role and client-scope constraints. |
| M3 | Templates/items, requests/items, idempotency records, request activity/audit extensions. |
| M4 | Submissions, current-version/review relationships, storage consistency records. |
| M5 | Recurring rules/cursors, occurrence uniqueness, reminder extensions and maintenance. |
| M6 | Evidence-driven refinements and acceptance/regression verification. |

The full target remains specification section 10 and [ADR 0004](decisions/0004-schema-and-migration-ownership.md). Neither this four-table schema nor passing constraint tests is proof of application tenant isolation. See [Prisma workflows](development/prisma.md) and [issue #5 validation](planning/m1/validation-issue-5.md) for migration/test evidence and limits.

## M1 handoff

[Clean-checkout evidence](planning/m1/validation-issue-10.md) verifies migrations and registration with newly generated local resources. [M2 handoff](planning/m2/handoff.md) preserves the next schema/authorization dependencies. Applied migration history remains immutable; no schema change is part of the M1 handoff.
