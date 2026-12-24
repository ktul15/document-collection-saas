# Issue #31 validation — workspace roles and membership revocation

Local implementation on 2026-12-24, macOS arm64, Node 24.21.0/npm 11.19.0, Prisma 7.10.1 and the marked native PostgreSQL 18 cluster. Branch `feature/31-workspace-authorization` originated from updated dev at `8b5fd61` after confirming prerequisite #30 closed. The #31 project card is In Progress. No staging, commit or merge yet; unrelated untracked `docs/study-guide.md` is excluded.

## Implemented behavior

Organization details/settings, owner-only paginated membership listing, owner revocation of staff/client contacts and staff revocation of client contacts now use persisted per-request scope and explicit safe DTOs. Shared session/Origin/CSRF security covers matched organization routes; unknown paths remain 404. CLIENT eligibility excludes archived clients in both discovery and scoped authorization. Revocation preserves global sessions and unrelated memberships. Owner removal/transfer and role editing are unsupported; sole-owner removal gets the specific 409 refusal.

Short mutation transactions reject known session/scope/capability denials before acquiring locks, then acquire sorted involved User locks and Organization, recheck session/account/member/target authority after waiting, and atomically persist minimal audit events. Read-only routes use a consistent snapshot. Strict settings/query validation caps lists and rejects privileged fields. Repeated revocation and no-op PATCH produce no extra audit. No schema, migration, dependency, environment or frontend changes were needed; generated client remains ignored. SMTP/worker, invitations/reactivation, client CRUD and request/file isolation remain deferred.

## Commands and results

- `git pull origin dev`: already up to date; created the feature branch and moved #31 In Progress.
- `npm run db:check`: authenticated marked development-cluster readiness passed, without reset.
- `npm run db:prepare-tests`: marked test/shadow resources prepared; development data preserved.
- `npm run prisma:validate`, `npm run prisma:generate`: passed; no schema changes or migration application to development.
- `npm run lint`, `npm run typecheck`, `npm run build`, `npm run format:check`, `git diff --check`: passed.
- `npm run test:unit`: 12 infrastructure, 21 web and 93 API checks passed (126 deterministic tests).
- `npm run test:integration`: 85 tests across seven files passed, including 12 new organization cases. Clean replay/no-op deploy and populated M1/pre-audit upgrades passed. The shared guarded runner reset only the marked test schema and cleaned test data.
- `npm run test:browser:install`: pinned Chromium available. `npm run test:e2e`: one real mobile Chromium registration/session/login/logout regression passed; migrated test data and browser/server processes cleaned successfully.

Organization tests use synthetic users, two firms and two clients with similar names, multiple contacts, archived/revoked/disabled states and a multi-workspace staff account. They exercise safe projections and bounded tenant listing/counts, role-denied mutations, foreign IDs and forged fields, existing-session access loss, preserved unrelated workspace access, exact sanitized events, no-op/repeated mutations, and trigger-induced audit failure rollback. Contention is observed through pg_blocking_pids with bounded polling, not inferred from sleeps: duplicate revoke, owner-removal refusal, both orderings of contact mutation versus actor revocation, and session revocation/expiry/account disablement while settings waits.

## Corrections during validation

Initial typecheck found Zod optional fields allowing undefined with exactOptionalPropertyTypes; settings persistence now constructs only explicit defined writable fields. The first deterministic run showed a large clock discontinuity in unchanged frontend tests and two failures; a full rerun passed all 126 tests without modifying frontend code or increasing timeouts. The initial integration run passed all new organization cases but caught 401 replacing the existing 404 for an unimplemented audit path. Authentication now runs only on matched organization routes; all 84 integration tests subsequently passed; the approved review-fix regression later increased the passing count to 85. No tests were skipped or persistence checks replaced by mocks.

## Delivery limits and pending gates

This is local API/backend evidence, not a claim of completed M2 or client request/file authorization. Existing Chromium is registration/session regression, not administration UI acceptance. The mandatory senior-code-reviewer review and user fix selection precede staging/commit. Actual feature PR CI, merge into dev, dev push, issue closure and Done transition remain pending and must be recorded at delivery. No main promotion or deployment.


## User-selected review fixes

The senior-code-reviewer reviewed all 25 issue-related files and found no blocking authorization/persistence/deadlock bugs, with three improvement suggestions. The user selected all three: reject known denied operations before tenant/target locks while retaining post-lock checks; synchronize both owner-removal attempts with observed lock contention; reconcile stale checklist current-state descriptions. All three are applied. A new database regression holds Organization/target User locks and requires outsider/staff/client denials to complete before release, demonstrating they do not wait on those mutation locks. Post-fix lint, typecheck, build, formatting, diff checks and all 85 integration tests passed. All 126 deterministic checks also passed on rerun. Final senior-code-reviewer verification re-reviewed all 25 files and approved with no remaining actionable findings; the user-selected fixes are complete.


## Modified files

| File | Change |
|---|---|
| `apps/api/src/app.ts` | Compose shared auth security and mount organization routes with an injected service. |
| `apps/api/src/server.ts` | Construct the organization service with the existing Prisma client. |
| `apps/api/src/middleware/errors.ts` | Add safe forbidden and last-owner conflict errors. |
| `apps/api/src/middleware/workspace-authorization.ts` | Resolve current usable membership and enforce role capabilities. |
| `apps/api/src/modules/orgs/org-schema.ts` | Validate UUIDs, partial settings and bounded list queries. |
| `apps/api/src/modules/orgs/org-store.ts` | Provide organization locking, session rechecks and explicit projections. |
| `apps/api/src/modules/orgs/org-service.ts` | Implement scoped reads, transactional settings/revocation, early denials and post-lock authority checks. |
| `apps/api/src/modules/orgs/routes.ts` | Expose four authenticated endpoints with CSRF and safe transport validation. |
| `apps/api/src/modules/auth/routes.ts` | Accept the app-composed security instance. |
| `apps/api/src/modules/auth/session-service.ts` | Filter workspace discovery by shared usable membership rules. |
| `apps/api/src/modules/audit/audit-events.ts` | Validate minimal settings/revocation audit event shapes. |
| `apps/api/src/modules/audit/audit-writer.ts` | Share usable membership eligibility for account-event attribution. |
| `apps/api/tests/helpers.ts` | Supply typed organization-service mocks for deterministic app tests. |
| `apps/api/tests/organizations.test.ts` | Cover validation, policies, audit schemas and shared CSRF transport. |
| `apps/api/tests/integration/organizations.test.ts` | Verify real scope, role, persistence, rollback and contention behavior. |
| `apps/api/tests/integration/audit.test.ts` | Wire the real organization service into the existing audit harness. |
| `apps/api/tests/integration/registration.test.ts` | Wire the real organization service into registration regression setup. |
| `apps/api/tests/integration/sessions.test.ts` | Wire the real organization service into session regression setup. |
| `README.md` | Describe delivered workspace APIs and remaining features. |
| `docs/api.md` | Document endpoints, validation, projections, permissions, errors and audit behavior. |
| `docs/architecture.md` | Record scope and ordered mutation-lock/revalidation contracts. |
| `docs/testing/README.md` | Explain organization acceptance and contention-test coverage. |
| `docs/implementation-checklist.md` | Reconcile current M2 state and track #31 delivery gates. |
| `docs/planning/m2/issue-31-implementation-plan.md` | Preserve the user-approved implementation plan. |
| `docs/planning/m2/validation-issue-31.md` | Record actual checks, corrections, review fixes, limitations and file inventory. |
