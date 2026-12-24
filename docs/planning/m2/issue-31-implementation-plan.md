# Issue #31 — workspace roles and membership revocation

Status: proposed implementation plan, 2026-12-24. Sources: [issue #31](https://github.com/ktul15/document-collection-saas/issues/31), [M2 plan](implementation-plan.md), [handoff](handoff.md), product specification sections 4, 6, 10–12 and 14, and current API/schema/tests. This document implements no feature and performs no database operations.

## Goal and inspected baseline

Ensure every workspace call uses current persisted authority, so revoking a membership immediately blocks subsequent access without signing the person out of other firms. Owners manage workspace settings and staff; owners/staff manage client-contact access. Clients receive only their own safe workspace context.

Current dev contains session authentication, Origin/CSRF protection, CLIENT membership constraints and transactional audit persistence from #28–#30. Organization already has name, timezone and remindersEnabled; Membership already has ACTIVE/REVOKED status and same-tenant client linkage. No migration or dependency change is expected. The audit writer accepts auth events only, so new business actions require explicit schema extensions. `/auth/me` currently includes all ACTIVE memberships, including archived clients: correct that in this issue. Existing auth membership discovery is not a resource authorization check.

Planning remains uncommitted and the issue stays Todo. At implementation start, recheck #30 completion/current dev, create `feature/31-workspace-authorization` from updated dev, and move the project card In Progress. Preserve unrelated `docs/study-guide.md`.

## Proposed API and permission contract

All paths below have prefix `/api/v1/organizations/:orgId`. Explicitly expand the issue's shorthand `/members` under this prefix; do not add global member endpoints.

| Endpoint | Authority and behavior |
|---|---|
| GET `/` | Any usable membership. Owner gets workspace settings; staff/client get minimal organization identity and their own membership context. Client context may include its server-derived client ID, never client notes or a contact directory. |
| PATCH `/` | OWNER only. Partial update of name, timezone and remindersEnabled; return persisted settings after commit. |
| GET `/members` | OWNER only: paginated team/membership administration list, including role/status labels. Staff cannot retrieve the organization-wide team directory. |
| DELETE `/members/:id` | OWNER may revoke STAFF or CLIENT; STAFF may revoke CLIENT only. Target must belong to the validated organization. Soft revoke, return 204. CLIENT cannot revoke contacts or itself. |

Owner revocation is intentionally unsupported for all callers, including self-removal, since ownership transfer/role editing is excluded. Return a stable 409 `LAST_OWNER_REQUIRED` for the sole active owner; use a documented 403 denial for unsupported owner removal when multiple owners exist in defensive fixtures. Preserve all owner rows. This stronger policy satisfies last-owner protection without adding owner-management capabilities. Test concurrent owner-removal attempts even though neither is permitted.

DELETE identifies a Membership UUID, not a User UUID or Client UUID. An authorized repeat against an already revoked STAFF/CLIENT returns 204 without another event; recheck the caller and role policy before idempotent success. Revoking client contacts remains allowed when the target client is archived. Never delete membership/user history or revoke global sessions just to remove workspace access.

GET members uses default limit 20, maximum 100, nonnegative bounded offset, stable `(createdAt, id)` ordering and whitelisted optional role/status filters. Return `{items, total, limit, offset}` from a consistent read snapshot. Each row exposes only membership id, role, status, clientId, createdAt and user `{id, displayName, email}` needed for owner administration. Reject unknown query fields; no arbitrary sorting or search is introduced. Staff contact listing belongs to #32's client-scoped API; this issue's DELETE policy allows that later UI without exposing the team directory.

## Authentication, tenancy and response boundaries

Share a single `createAuthSecurity` instance between auth and organization routes through app composition. Keep existing auth limiters before session lookup; do not globally apply authentication/database work to liveness or change unknown-route behavior. Organization reads run prepare + require-authentication; PATCH/DELETE additionally use existing exact-Origin and session-bound CSRF protection. Retain no-store responses and safe request IDs/errors.

Introduce a small membership resolver/policy helper accepting the authenticated user/session identity and validated organization UUID. Query ACTIVE membership in that organization and ACTIVE user; CLIENT also requires its related same-organization Client with archivedAt NULL. Return a typed server-derived context containing organizationId, membershipId, role and clientId. Never trust role/client/user IDs in request bodies, query parameters, headers or cached `/auth/me` results. Owner/staff context has no client restriction; CLIENT context always carries its persisted client ID. Future client-resource repositories must add that ID to their query predicates.

Use the same explicit usable-membership predicate for current-user discovery and scoped resolution where practical, and align it with existing audit eligibility. Zero usable memberships still permits login and `/auth/me` with `workspaces: []`. Archive/reactivate does not change Membership.status, so reactivating a client never revives a revoked contact. Another active organization remains usable with the same session.

Validate UUIDs before database casts (422); absent/invalid/expired sessions or disabled accounts are 401. Missing/revoked/archived-client membership and foreign/missing targets are 404. An eligible member denied a known role capability receives 403. For DELETE, scope the target lookup to organization before evaluating its target-role rule; never probe a foreign target globally. Extend the existing error vocabulary with generic `FORBIDDEN` and the documented owner conflict, without reflecting supplied values or raw database errors.

PATCH uses a strict nonempty Zod object: trimmed name 1–160 characters, timezone 1–64 characters accepted as an IANA identifier by the pinned Node runtime (including UTC), and an actual boolean remindersEnabled. Reject offset-only timezone strings, invalid zones, nulls, unknown/privileged fields and string booleans. Document accepted IANA aliases rather than silently changing stored identifiers. Retain the 16 KiB JSON limit and require application/json for PATCH. Reminder preference is the existing boolean; scheduling and custom policies remain M5.

Build DTOs with explicit projections/constructors, not object spreads of database records. Client-safe output never includes contactName/email/phone, internalNotes, other users, hashes or sessions. Safe workspace context here does not claim to implement client CRUD/request/file isolation.

## Transaction and concurrency contract

Use a short transaction for PATCH and DELETE. Middleware provides an early gate, but the service rechecks persisted session validity, active actor membership/account, target scope/status and role after obtaining locks. Audit and mutation commit together. No network/password work belongs inside these transactions.

Proposed lock order: existing involved User rows in sorted UUID order using `lockUsers`, then Organization row, then any needed Client row, then Membership rows in sorted UUID order. PATCH needs the actor User and organization; DELETE can use an initial tenant-scoped target read to discover the target user, then lock actor/target Users and re-read everything authoritatively. The initial read grants no permission. Use parameterized SQL. Never hold an Organization lock and then acquire a User lock. This preserves #30's auth/reset User ordering and gives later #32/#33 mutations a documented order to follow.

Serialize membership/settings changes within the organization; lock/read the actor membership again and count active owners before any owner-removal decision. A settings operation already holding its locks may complete before revocation; one waiting behind committed actor revocation must fail with no mutation/event. Subsequent calls are always denied. Recheck session expiry with a fresh time after waiting, not only middleware's earlier timestamp. Update membership with organization/id/expected status predicates and preserve role/client associations.

Future archive/invitation/reactivation producers must follow this lock contract for overlapping rows and revalidate client/actor eligibility. Record it in API/architecture docs rather than assuming #31 locks coordinate unimplemented producers. Unexpected transaction failures retain safe errors; recognized deadlock/serialization failures may use a small bounded transaction-only retry, with no external side effects.

Audit additions through the supplied-transaction writer:

- `workspace.settings_updated`, ORGANIZATION subject: metadata is fixed booleans `nameChanged`, `timezoneChanged`, `remindersEnabledChanged`, derived by comparing persisted values. No setting-value snapshots. A no-op PATCH returns current state and writes no event.
- `membership.revoked`, MEMBERSHIP subject: metadata `{role: 'STAFF' | 'CLIENT'}`. Actor and organization come from revalidated authority; subject is the scoped target. Only the ACTIVE-to-REVOKED transition writes an event.

Do not add a reactivation endpoint/event merely because earlier producer notes reserved its name. Membership reactivation belongs to authorized invitation acceptance in #33. Injected audit failure must roll back the business update.

## Implementation sequence and affected files

| Step | Deliverable | Estimate |
|---|---|---:|
| 1 | Shared usable-membership predicate, typed scope/policies and archived-client filtering in identity discovery. | 0.75 h |
| 2 | Strict settings/list validation, scoped DTOs, org store/service/routes and shared security composition. | 1 h |
| 3 | Transactional revocation/settings, lock order, owner protection and strict business audit schemas. | 0.75 h |
| 4 | Deterministic/API and real PostgreSQL permission, rollback and concurrency cases. | 1 h |
| 5 | API/architecture/testing docs, evidence and required checks. | 0.5 h |
| | **Working estimate** | **4 h** |

Original specification allocation is 1.5 hours; the issue's working estimate is 4 hours. Review/CI delays are additional; do not cut security cases to meet an estimate.

Expected files (final filenames may follow existing module conventions):

- `apps/api/src/modules/orgs/{routes,org-schema,org-service,org-store}.ts`: thin HTTP handling, validation/projections, policies, transactional scoped data access.
- `apps/api/src/middleware/workspace-authorization.ts` and a focused shared eligibility helper: current membership resolution and reusable typed scope; avoid generic repository infrastructure.
- `apps/api/src/modules/auth/{routes,security,session-service}.ts`: shared security injection and usable workspace discovery; preserve login/logout/cookie contracts.
- `apps/api/src/modules/audit/audit-events.ts`: strict settings/revocation action schemas; reuse `audit-writer.ts` unchanged unless a concrete need emerges.
- `apps/api/src/{app,server}.ts`, `middleware/errors.ts`: organization service wiring and safe errors.
- `apps/api/tests/{authorization,organizations,audit,sessions}.test.ts`: policy/validation/DTO/security coverage and adjusted fixtures.
- `apps/api/tests/integration/organizations.test.ts`, relevant existing session tests, `tests/support/http.ts`: real persisted authorization and reusable authenticated PATCH/DELETE CSRF helpers. Update other createApp call sites/fixtures as required.
- `docs/api.md`, `docs/architecture.md`, `docs/testing/README.md`, `docs/implementation-checklist.md`, `README.md`, `docs/planning/m2/validation-issue-31.md`: delivered contracts, lock order, reproducible checks and actual evidence. Update stale future-producer notes when implementation lands.

No Prisma schema/migration, generated-client edit, frontend, SMTP, worker or lockfile change is planned. If inspection reveals a schema need, justify an additive migration and extend upgrade/constraint checks before implementation.

## Validation and acceptance matrix

Use synthetic fixtures with two firms, similar client names, two clients in one firm, multiple contacts, owner/staff/client roles, a multi-workspace user, revoked memberships, archived clients and disabled users.

| Area | Required checks |
|---|---|
| Input and transport | Malformed UUIDs, unknown body/query fields, invalid/offset timezone, blank/oversized names, boolean coercion, empty PATCH, pagination bounds; absent/bad Origin/CSRF; no-store and safe errors. |
| Role boundaries | All three roles' GET context projections; only owner PATCH/list; owner revokes staff/contact; staff revokes contact but cannot revoke staff/owner; client denied mutations/directory. |
| Tenant scope | Foreign org/target IDs give 404 without data or mutations; pagination/count/filter remain tenant-scoped; supplied role/client IDs never widen scope. |
| Revocation | Existing session loses revoked workspace on next call and `/auth/me`; another workspace remains usable; repeat revoke writes no duplicate audit; no global session invalidation. |
| Client eligibility | Archived contact loses scoped access/discovery; unarchive restores only ACTIVE memberships; revoked contact stays denied. Owner/staff scope has no per-client assignment filter. Client-safe responses exclude notes/contact directory. |
| Atomicity | Settings/revocation persist across requests; trigger-induced audit INSERT failure rolls back state; unchanged PATCH emits no event; audit subject/actor/tenant and exact sanitized metadata are correct. |
| Concurrency | Duplicate revokes yield one transition/event; synchronized competing owner removals preserve an owner; actor revocation versus settings/contact revocation exercises both lock orderings; session revocation/expiry while waiting is rechecked. No sleeps as race proof: use barriers and observed lock contention with bounded timeouts. |
| Regression | Existing registration/login/logout/audit and zero-workspace behavior; original browser smoke still passes after composition changes. |

Staff access to real client CRUD and two-client request/file isolation will be verified with #32 and later M3/M4 routes; policy tests here must not be presented as end-to-end evidence for absent endpoints. No new browser UI is delivered; new role assertions use the real HTTP/database integration layer.

Before database operations read `docs/development/local-postgresql.md`, `docs/development/prisma.md` and `docs/testing/README.md`. Use only marked test resources with the existing exclusive runner, cleanup and restricted role; never reset the development database.

With Node 24.21.0/npm 11.19.0 run `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build`, `npm run format:check`, `git diff --check`, `npm run prisma:validate`, `npm run prisma:generate`, `npm run db:prepare-tests`, `npm run test:integration`, then the existing Chromium regression via `npm run test:browser:install` and `npm run test:e2e`. Record exact results and limitations in the validation document; none of these feature checks has run as part of planning.

## Review and delivery gates

After implementation/checks, run the mandatory senior-code-reviewer agent on every changed file, list every finding/suggestion and ask the user which fixes to apply before staging/commit. This explicit repository gate is required even for a clean review. Keep unrelated changes out of the issue commit. Use a Conventional Commit with `Closes #31` in its body, inspect actual PR CI before merging to dev, push dev, close the issue identifying the feature branch/dev target, and move its project card Done. Do not promote main or deploy.

The completion report must cover why/what/how, exact validation and limitations, and every changed/created file with a one-line description. Planning alone does not satisfy these implementation/delivery gates or close #31.
