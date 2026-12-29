# Issue #52 validation — request updates and terminal cancellation

Date: 2026-12-29. Branch: `feature/52-request-updates-terminal-cancellation`; clean starting HEAD matched remote dev `e4e5d6bcbe11731e5cdc30fb0a0430ff397ef150` by read-only inspection. Live issue #52 supplied scope; historical M2 handoff was not used to infer completion.

## Behavior

Revision-checked OWNER/STAFF PATCH edits only OPEN-request due date/instructions; cancel records terminal state, trimmed reason and database wall time. Both use tenant-scoped Request row locking after User/Organization authority locks, fresh authorization, bounded whole-transaction conflict retries and empty-metadata transactional audits. Stored timezone remains authoritative for due-date edits. Archived-client cancellation is allowed. Pure item/completion predicates define M4 foundations without synthetic workflow APIs. No schema/migration/dependency/environment/service change.

## Actual checks

- `npm exec --workspace @document-collection/api -- vitest run tests/request-state.test.ts tests/requests.test.ts` — passed, 31 tests.
- `npm run lint` — passed.
- `npm run typecheck` — passed.
- `npm run format:check` — passed.
- `npm run prisma:validate` — passed.
- `npm run prisma:generate` — passed; ignored client regenerated, not edited/committed.
- `npm run test:unit` — passed with local socket/process permissions: 21 infrastructure, 97 web and 198 API tests. Initial sandbox attempt failed infrastructure socket/process checks (EPERM/ownership visibility); authorized elevated rerun passed unchanged.
- `npm run build` — passed, web production assets and API compilation.
- `npm run db:start` — started only the existing checkout-marked cluster (initially stopped).
- `npm run test:integration` — passed, 17 files/243 tests; includes API build, clean migration replay, no-op deploy and populated historical upgrade checks. Only the marked disposable test schema was reset.

- `npx eslint apps/api/tests/integration/request-mutations.test.ts --max-warnings 0`, `npx prettier --check apps/api/tests/integration/request-mutations.test.ts` and `npm run typecheck --workspace @document-collection/api` — passed after the final test assertion adjustment; production inputs remained unchanged.
- `git diff --check` — passed (read-only).
- `npm run db:stop` — passed, restoring the initially stopped project cluster.

New integration coverage includes safe persisted mutation DTOs, stored-timezone semantics, immutable definitions, terminal/stale denial, archived cancellation, same-tenant and role denial, revoked actors, concurrent update/update/cancel conflicts, deterministic request/authority lock waits, audit failure rollback, integer revision limits, owner audit filters and real PostgreSQL 40001/40P01 recovery/exhaustion. Pure tests exhaust all item state pairs and completion preconditions, strict payloads and retry exclusions.

Initial implementation validation did not run browser tests because it changed no frontend files. The selected audit-dropdown review fix adds frontend/browser changes; final browser results are recorded below. M4 upload/review/storage and M5 reminders are unimplemented boundaries; predicates/locking documentation do not claim end-to-end producer acceptance. No external deployment or actual CI was inspected. Initial senior review found a P2 expected-rejection handler race and an optional P3 missing audit-dropdown filter pair. The user selected both fixes. Git/GitHub delivery remains user-owned; no Git/GitHub mutations were performed.


## Selected review fixes

- Await stale edit/cancel rejection assertions sequentially, eliminating the eager-promise rejection-handler race.
- Add request.updated/request.cancelled to the audit action dropdown. Extend existing frontend and real-browser scoped action/entity filter checks across created/updated/cancelled.
- `npx eslint apps/api/tests/integration/request-mutations.test.ts apps/web/src/api/audit.ts apps/web/tests/audit.test.tsx apps/api/tests/e2e/audit.spec.ts --max-warnings 0` — passed.
- `npm run typecheck` — passed for both workspaces.
- `npx prettier --check apps/api/tests/integration/request-mutations.test.ts apps/web/src/api/audit.ts apps/web/tests/audit.test.tsx apps/api/tests/e2e/audit.spec.ts` — passed.
- `npm exec --workspace @document-collection/web -- vitest run tests/audit.test.tsx` — passed, 10 tests.

- `npm run test:integration` — passed after the selected fixes, 17 files/243 tests, including clean/no-op/historical migration checks and API build.
- `npm run test:e2e` — passed, all 10 Chromium cases including persisted request creation/update/cancellation audit filters at mobile width; includes both production builds and guarded migration checks. Integration and browser runs were sequential; only the marked disposable test schema was reset and browser cleanup passed.
- `npm run db:stop` — passed after both runs, restoring the initially stopped marked cluster.

Senior reviewer rechecked the selected implementation/test fixes and found both original findings resolved with no new findings or suggestions. Git/GitHub delivery remains user-owned. No external deployment or actual PR CI was inspected. Browser results are headless mobile emulation, not physical-device certification.

## Modified files

- `README.md` — request mutation overview and contract links.
- `apps/api/src/middleware/errors.ts` — safe REQUEST_CONFLICT response.
- `apps/api/src/modules/audit/audit-events.ts` — sanitized request mutation events.
- `apps/api/src/modules/audit/audit-query.ts` — new owner action filters.
- `apps/api/src/modules/requests/request-schema.ts` — strict edit/cancel inputs.
- `apps/api/src/modules/requests/request-service.ts` — transactional authorized mutation behavior.
- `apps/api/src/modules/requests/request-store.ts` — shared scoped request lock and safe projection.
- `apps/api/src/modules/requests/request-state.ts` — pure item-transition/completion predicates.
- `apps/api/src/modules/requests/request-transaction.ts` — bounded whole-transaction retries.
- `apps/api/src/modules/requests/routes.ts` — protected PATCH/cancel endpoints.
- `apps/api/tests/request-state.test.ts` — pure validation/state/retry coverage.
- `apps/api/tests/integration/request-mutations.test.ts` — persistence, authorization, concurrency and rollback coverage.
- `apps/api/tests/e2e/audit.spec.ts` — persisted mobile audit filter acceptance.
- `apps/web/src/api/audit.ts` — selectable update/cancellation action filters.
- `apps/web/tests/audit.test.tsx` — scoped request-action filter regression cases.
- `docs/api.md` — request mutation contract.
- `docs/decisions/0008-request-state-and-cancellation.md` — shared M4 lock/state contract.
- `docs/planning/m3/validation-issue-52.md` — actual results, review fixes and file inventory.
