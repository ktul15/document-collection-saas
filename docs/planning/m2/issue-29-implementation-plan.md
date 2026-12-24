# Issue #29 — client-aware membership constraints

Status: proposed implementation plan, 2026-12-24. Parent: [issue #29](https://github.com/ktul15/document-collection-saas/issues/29), [M2 plan](implementation-plan.md). This document authorizes no feature implementation or database operations.

## Goal and prerequisites

Persist client businesses independently of user accounts, and make invalid client membership scope impossible in PostgreSQL. A contact can belong to different organizations, with exactly one membership row per organization and one client per CLIENT membership. Several contacts can share a client business.

Implement after #28 is complete and its checks pass. Current checkout already contains session implementation and tests; verify the dependency's merged status before starting. Read the specification, M2 handoff, database guides and current schema again at implementation time. Create `feature/29-client-membership-constraints` from up-to-date `dev` and move #29's project card In Progress when implementation starts. Planning alone does not complete the issue or require moving it Done.

## Proposed persistence contract

Use existing UUID defaults, snake_case SQL mappings, `timestamptz(3)` instants and Prisma-maintained `updatedAt` conventions.

| Model / field | Proposed definition |
|---|---|
| Client identity | `id` UUID primary key; required `organizationId`; restrictive organization FK; created/updated timestamps. |
| Client details | Required `businessName` varchar(160); optional `referenceCode` varchar(80), `contactName` varchar(120), `contactEmail` varchar(320), `contactPhone` varchar(64), `internalNotes` text. These explicit nullable fields are the proposed contact metadata representation. |
| Client lifecycle | Nullable `archivedAt`; NULL means active. No hard-delete business workflow. |
| Client keys/indexes | Unique `(organizationId, id)` for tenant-aware references; index `(organizationId, archivedAt, businessName)` for scoped lists. Business names and reference codes are not unique. |
| Membership | Add enum value CLIENT and nullable UUID `clientId` together with the constraints below. Preserve unique `(organizationId, userId)` across ACTIVE and REVOKED rows. |
| Membership client relation | Composite FK `(organizationId, clientId)` → `clients(organizationId, id)`, `ON DELETE RESTRICT ON UPDATE RESTRICT`; index `(organizationId, clientId)`. Retain the existing organization/user FKs. |

Add a named SQL CHECK equivalent to:

```sql
CHECK (
  (role = 'CLIENT' AND client_id IS NOT NULL)
  OR (role IN ('OWNER', 'STAFF') AND client_id IS NULL)
)
```

It applies to both membership statuses and both inserts and updates. A nullable composite FK alone does not enforce the CLIENT requirement. Existing OWNER/STAFF rows acquire NULL `client_id` and remain valid without backfill or role changes.

Add a nonblank business-name SQL check. Optional string fields must be NULL or nonblank; API normalization/validation in #32 will trim values and represent omitted/empty optional values consistently as NULL. Database length limits apply to bounded columns; propose an 8,000-character limit/check for notes. Do not implement full email/phone validation in SQL or assume contactEmail grants access: invitation identity is separate. Confirm these proposed limits against #32 before implementation; the specification does not prescribe exact limits. Internal notes must never enter client-safe DTOs.

## Lifecycle and deletion rules

- Revocation retains the membership row, role and client association. Do not delete it to bypass uniqueness.
- Later explicit reactivation must update the same row, only for the same role/client scope, after authorization, account-state and client-active checks. Reject conflicting role/client invitations; do not silently repurpose memberships. Role administration remains #31; invitation acceptance remains #33.
- Archiving a client preserves its memberships and history. Unarchiving never changes REVOKED memberships to ACTIVE. An ACTIVE membership alone is insufficient for access to an archived client.
- Archive eligibility and authorized reactivation are application policies, not cross-table CHECK constraints. #31/#32/#33 must enforce them transactionally and recheck current eligibility on requests. This issue tests the persistence behavior without claiming scoped API authorization exists.
- Restrict deletion/key updates of clients referenced by any membership, including revoked rows, and of organizations containing clients. No cascades or SET NULL that could erase scope. An unreferenced client is not inherently undeletable by SQL; ordinary business services will expose archival instead. Future business-history FKs must also restrict deletion.

## Ordered implementation — 2.5 hours working estimate

### 1. Schema and reviewed additive migration — 0.75 hour

Update `apps/api/prisma/schema.prisma`: Client model, organization/client relations, CLIENT enum value, membership composite relation and indexes. Generate a create-only migration using guarded tooling after reading `docs/development/local-postgresql.md` and `docs/development/prisma.md`. Review all generated SQL, add the named custom checks, and regenerate the ignored Prisma client. Do not edit the initial migration, use schema push, or hand-edit generated code.

Account for PostgreSQL enum transaction boundaries: commit the additive enum value before a subsequent migration uses it in a CHECK. Prefer two ordered migration directories, one adding CLIENT and one atomically creating clients/columns/keys/checks. No client-writing API ships between them; the intermediate state must never be deployed with new writers enabled. Verify clean replay and upgrade ordering with the pinned PostgreSQL/Prisma versions rather than assuming one transaction can add and use the enum value. The feature is complete only after both migrations apply.

### 2. Real persistence tests and harness maintenance — 1 hour

Add focused `apps/api/tests/integration/client-memberships.test.ts` using the guarded PostgreSQL helpers, synthetic fixtures, rollback/cleanup and bounded connections. Cover both raw SQL constraint enforcement and generated Prisma relation round-trips. Update `identity.test.ts`: CLIENT without a client now fails the role/client CHECK rather than enum parsing; the expected table inventory includes clients.

Update `apps/api/tests/support/postgres.ts` cleanup order to sessions → memberships → clients → users/organizations. Update `infra/postgres/prisma.js` final TRUNCATE list to include clients explicitly, retaining target verification and exclusive runner locking. Inspect browser and integration setup for other identity-only cleanup assumptions. Never add CASCADE to bypass an incomplete cleanup list.

Add an upgrade test to the existing guarded lifecycle: on the exclusively held disposable test database, apply the historical M1 migration, insert a synthetic owner/organization/membership/session, then apply all remaining committed migrations through the standard migration runner. Verify IDs, values and relations survive, and that normal registration still creates an OWNER with NULL clientId. Keep clean replay and no-op redeploy evidence as well. Integrate this as an explicit runner phase with tests of orchestration where needed; do not run schema resets from a concurrently executing Vitest file or touch the development database. Reuse guards and cleanup on failure.

### 3. Regression, documentation and evidence — 0.75 hour

Update `docs/data-model.md` with Client, relationships, named constraints, index rationale, restrictive deletion and reactivation/archive boundaries. Update `docs/development/prisma.md` and `docs/testing/README.md` for the upgrade phase and changed cleanup inventory; adjust `docs/api.md` only where delivered schema/identity behavior needs clarification. Record exact results in `docs/planning/m2/validation-issue-29.md` during implementation. No new endpoint, environment variable, dependency or browser form is expected.

The 2.5-hour estimate matches the issue working estimate, versus its original 1-hour allocation. Upgrade-harness work or review may exceed it; report that rather than removing acceptance cases.

## Acceptance and negative-test matrix

| Area | Required evidence |
|---|---|
| Valid persistence | Standalone client without contacts; multiple contacts on one client; one user in two organizations with distinct scoped memberships; optional fields/defaults/timestamps; typed Prisma relations. |
| Role/client pairing | CLIENT with NULL rejected; OWNER and STAFF with any client rejected; valid CLIENT succeeds; invalid role and NULL required fields rejected. Repeat relevant checks for UPDATE and REVOKED rows. |
| Tenant integrity | Nonexistent client and another organization's client rejected; changing organizationId/clientId cannot cross tenant boundaries. Assert named constraint and SQLSTATE where appropriate. |
| Uniqueness/concurrency | Duplicate organization/user rejected for active and revoked records, including different clients/roles. Two synchronized independent transactions race to insert the same organization/user: exactly one commits, one receives uniqueness failure, and no partial rows remain. Use barriers, bounded waits and separate connections, not sleeps. |
| Deletion/key changes | Referenced client cannot be deleted or have its referenced key changed, including with a revoked contact; organization containing a client cannot be deleted. |
| Lifecycle storage | Archive/unarchive preserves contacts/history and leaves revoked status unchanged; explicit same-row reactivation preserves identity and uniqueness. This demonstrates storage semantics, not a new authorized reactivation endpoint. |
| Transactions/errors | Failed scoped membership write rolls back accompanying fixture writes; Prisma errors retain safe API handling and never become duplicate-email responses. Existing registration/session negative tests still pass. Add targeted HTTP regression only if shared error mapping changes. |
| Migration | Clean history replay, populated M1 upgrade with identity/session preservation, no-op redeploy, and all final constraints/indexes present. |

PostgreSQL rejects invalid structural states even when writers bypass Prisma. These tests supplement later authorization tests; they do not prove client isolation at HTTP routes.

## Verification and delivery

Run with Node 24.21.0/npm 11.19.0, from repository root, using only marked local test resources:

```sh
npm run prisma:format
npm run prisma:validate
npm run prisma:generate
npm run lint
npm run typecheck
npm run test:unit
npm run db:prepare-tests
npm run test:integration
npm run build
npm run format:check
```

Run the existing browser registration smoke after reading `docs/testing/README.md` (`npm run test:browser:install`, then `npm run test:e2e`) to confirm the schema/harness changes preserve authenticated registration. No new client browser workflow is included. Record actual outcomes; no implementation validation has been run for this plan.

Before staging or committing, run the mandatory senior-code-reviewer agent on every changed file, list every issue/suggestion and ask the user which fixes to apply. Keep unrelated changes out of the commit. Include `Closes #29` in the commit body and PR, inspect the actual PR CI run, and merge only completed passing work into `dev`. Push dev, close #29 with feature-branch/merge-target evidence, move the project card Done, and provide the required Why/What/How/Validation/every-modified-file summary. No main promotion or deployment.

Deferred: security audits (#30), scoped authorization and last-owner/role administration (#31), client CRUD/search/archive endpoints (#32), invitations and acceptance (#33), client UI (#36), templates/requests/submissions/storage, and worker delivery. Preserve these contracts for those issues without adding unused business services here.
