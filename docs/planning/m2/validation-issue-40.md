# Issue #40 validation — owner audit history

Implementation branch: `feature/40-owner-only-audit-history-api-ui`; verified clean at start and based on remote `dev` at `97f9ca0`. Issue scope was read live. No Git/GitHub mutations performed.

## Delivered

Owner-only organization history API and read-only workspace panel. Strict action/entity/UTC datetime filters, bounded offset pagination, deterministic timestamp/ID descending order, per-response repeatable-read authorization/count/page snapshot, explicit safe actor/metadata projection. Existing schema, auth, error transport and workspace authority patterns reused. No migration/dependency/environment/service changes.

## Actual checks

- `npm run lint`, `npm run typecheck`, `npm run format:check`, `npm run build`: passed.
- `npm run test:unit`: passed (21 infrastructure, 94 web, 132 API tests). Initial sandbox run failed on socket/process restrictions; rerun with permitted local access exposed a workspace fixture missing the new audit request, then passed after updating that fixture.
- `npm run db:start`, `npm run db:prepare-tests`: passed; marked project cluster was initially stopped. Development data was not reset. The cluster was stopped after testing to restore its initial state.
- `npm run test:integration`: passed (12 files, 161 tests). Initial run: 160 passed, one historical missing-audit-route assertion failed; updated to authentication/read-only contracts. New tenant/filter/sanitization/snapshot tests passed in that run.
- `npm run test:browser:install`: passed. `npm run test:e2e`: passed (7 Chromium cases, including the new audit workflow; guarded test cleanup passed).
- `git diff --check`: passed.

API coverage includes staff/client denial, foreign/revoked scope denial, strict filter bounds, ordering ties, safe metadata, empty/date-filtered pages, no mutation endpoints, no audit-on-read, and consistent repeatable-read results during concurrent inserts. Frontend coverage includes loading, safe error/retry, reset, page/filter requests, reversed dates and authority refresh; existing role tests now exclude history requests for staff/client. New mobile browser case checks persisted history/filtering/paging/reset, reflow, keyboard submission and downgrade denial.

## Review and delivery

Mandatory senior-code-reviewer inspected all initial 18 changed/new files. User selected all three findings for fixes:

1. P2 resolved: filter inputs, applied filters and page now live in scoped workspace-page state, survive successful same-authority rechecks and clear on changed/failed authority. Focus/visibility regressions hide private data during validation and check state preservation plus workspace-change reset; Chromium checks focused-page preservation.
2. P2 resolved: both timestamp filters reject year 0000; unit and real HTTP tests cover rejection and supported years 0001/9999.
3. P3 resolved: a focused test asserts the actual service opens a RepeatableRead transaction, complementing the real concurrent-insert snapshot test.

The reviewer checked the selected fixes, new navigation helper and affected tests/docs: no new findings. Post-fix checks: lint, typecheck and format check passed; unit suites passed (21 infrastructure, 96 web, 136 API), plus the final focused audit UI suite (7 tests). `npm run test:integration` passed (12 files, 161 tests); `npm run test:e2e` passed (7 Chromium cases, including preserved audit navigation on refresh), with successful production builds and guarded cleanup. `git diff --check` passed. The marked PostgreSQL cluster was restored to its initially stopped state.

Headless Chromium is not physical-device/screen-reader certification. Offset pages can shift between requests after concurrent commits. Git/GitHub delivery, actual PR CI inspection and merging remain with the user; none are claimed complete.

## Modified files

- `README.md`: owner history usage and scoped navigation behavior.
- `apps/api/src/modules/audit/audit-query.ts`: strict bounded query/filter/date validation.
- `apps/api/src/modules/audit/audit-reader.ts`: scoped page/count and sanitized event projection.
- `apps/api/src/modules/orgs/org-service.ts`: authenticated owner-only snapshot read.
- `apps/api/src/modules/orgs/routes.ts`: validated GET audit endpoint.
- `apps/api/tests/helpers.ts`: audit service mock.
- `apps/api/tests/audit-history.test.ts`: query/routing/date-boundary and service isolation regressions.
- `apps/api/tests/integration/audit.test.ts`: authenticated read/no-audit-write regression.
- `apps/api/tests/integration/organizations.test.ts`: tenant/role/filter/page/sanitization/date and concurrent snapshot acceptance.
- `apps/api/tests/e2e/audit.spec.ts`: real-backend mobile audit workflow and refresh preservation.
- `apps/web/src/api/audit.ts`: event response validation and filter choices.
- `apps/web/src/features/auth/WorkspacePage.tsx`: owner-only panel and scoped navigation lifecycle.
- `apps/web/src/features/workspace/AuditPanel.tsx`: controlled read-only history UI and states.
- `apps/web/src/features/workspace/audit-navigation.ts`: empty navigation state/type.
- `apps/web/tests/audit.test.tsx`: history states/filters/denials and authority-refresh regressions.
- `apps/web/tests/clients.test.tsx`: workspace fixture handles audit requests.
- `apps/web/tests/team.test.tsx`: non-owner history exclusion.
- `docs/api.md`: endpoint, privacy, date and navigation contracts.
- `docs/planning/m2/validation-issue-40.md`: actual validation, review and file-change record.
