# Issue #51 validation

Implemented on `feature/51-atomic-manual-request-creation-retry-idempotency`, initially clean and equal to live remote `dev` at `af9fb9c`. Read-only GitHub inspection confirmed #49/#50 closed. No Git/GitHub mutations performed.

## Scope

Owner/staff manual POST with immutable ordered snapshots, preview revision, date-only timezone deadline, transactional sanitized audit and 24-hour tenant/operation/key receipt. Existing #50 schema/indexes are reused; no migration, package or environment change. Worker cleanup runs independently of SMTP. New-request queue integration remains M3.07.

## Commands and results

- `npm run lint` — passed.
- `npm run typecheck` — passed.
- `npm run format:check` — passed (docs remain within existing ignore boundaries).
- `npm run prisma:validate` and `npm run prisma:generate` — passed; only ignored generated client refreshed.
- `npm run test:unit` — passed with local socket/process permissions: 21 infrastructure, 96 web and 189 API tests. Initial sandbox run was blocked by EPERM on loopback listeners/process inspection.
- `npm run build` — passed for web and API.
- `npm run db:start` / `npm run db:stop` — started only the existing checkout-marked cluster for tests/review and restored its original stopped state afterward.
- `npm run test:integration` — initial run: 223 passed, one new timing assertion failed because Prisma's record timestamp followed the explicit expiry decision by 12 ms. Corrected to bracket expiry using POST start/end times; focused ESLint and API typecheck passed. Guarded full rerun passed: 16 files, 224 tests.
- `git diff --check` — passed, including final review fixes.

Integration uses the exclusive marked disposable test schema and synthetic data, including migration replay/upgrade checks, HTTP authorization/CSRF, duplicate/conflicting retries, atomic rollback on item/audit/key insertion failures, snapshot preservation, stale/foreign/archived resources, DST/offset dates, transactional expired-key reuse, indexed bounded cleanup and deterministic lock barriers for archive/access changes. The initial implementation had no browser changes. Review fixes add request audit dropdown options and browser regression coverage; final browser validation is recorded below. No development/demo schema reset or migration deployment performed.

## Review and delivery gate

Mandatory senior-code-reviewer reviewed the initial 19 changed/created files and found two P2 issues (ambiguous next-midnight fallback and missing server request audit filters), plus one optional P3 suggestion (web request audit filters). User selected all three fixes. All are applied with regressions. Senior reviewer rechecked the fixes and all five newly modified files, confirmed all three findings addressed and reported no new findings/suggestions (24 files total). No new migration/dependency changes. Actual PR CI is not inspected. Staging, commits, pushes, PRs, CI monitoring, merges and issue/project updates remain user-owned.

## Selected review fixes and affected validation

- Deadline conversion considers nearby timezone offsets and validates actual date boundaries, preserving the final instant of a date before repeated midnight or a skipped late-night hour. Added Havana fallback, Nuuk gap, Lord Howe half-hour and Apia skipped-date boundary cases.
- Server audit query accepts request.created/REQUEST, with unit and persisted HTTP tests for action/entity/combined filters, owner-only access and tenant isolation.
- Web audit dropdown includes both request options; component and mobile Chromium regressions exercise selecting/submitting them.
- `npm run lint`, `npm run typecheck`, `npm run format:check` — passed after production fixes. Subsequent browser-spec changes passed focused ESLint, Prettier and API typecheck.
- `npm exec --workspace @document-collection/api -- vitest run tests/audit-history.test.ts tests/requests.test.ts tests/idempotency-cleanup.test.ts` — 44 passed and one socket test blocked by sandbox EPERM; rerunning only audit-history.test.ts with loopback permission passed all 20. All 45 focused API tests passed across these runs.
- `npm exec --workspace @document-collection/web -- vitest run tests/audit.test.tsx` — 8 passed.
- `npm run test:integration` — review-fix run passed: 16 files, 230 tests, including guarded migration replay/upgrade and cleanup.
- `npm run test:e2e` — passed: 10 Chromium tests, including request audit filters at 375 × 812; final web/API production build and guarded test-database cleanup passed. Ran sequentially after integration. This is headless emulation, not physical-device certification.


## Modified files

- `README.md` — creation API and maintenance entry points.
- `apps/api/src/app.ts` — route dependency/mount and Idempotency-Key CORS permission.
- `apps/api/src/server.ts` — runtime request service wiring.
- `apps/api/src/middleware/errors.ts` — safe idempotency conflict response.
- `apps/api/src/modules/audit/audit-events.ts` — sanitized request creation event.
- `apps/api/src/modules/requests/request-schema.ts` — normalized validation and payload fingerprint.
- `apps/api/src/modules/requests/request-service.ts` — authorized atomic creation/replay orchestration.
- `apps/api/src/modules/requests/request-store.ts` — receipt lookup, deadline conversion and snapshot persistence.
- `apps/api/src/modules/requests/routes.ts` — authenticated protected POST.
- `apps/api/src/modules/requests/idempotency-cleanup.ts` — bounded indexed cleanup and polling lifecycle.
- `apps/api/src/runtime/logger.ts` — controlled cleanup failure event.
- `apps/api/src/worker/index.ts` — independent cleanup startup/drain/shutdown.
- `apps/api/tests/requests.test.ts` — input normalization, fingerprints and audit validation.
- `apps/api/tests/idempotency-cleanup.test.ts` — nonoverlap, retries and shutdown tests.
- `apps/api/tests/integration/request-creation.test.ts` — real database/HTTP/concurrency acceptance coverage.
- `docs/api.md` — POST, replay, expiry and authorization contract.
- `docs/decisions/0007-manual-request-snapshots-idempotency.md` — snapshot/locking/receipt decisions and trade-offs.
- `docs/development/request-maintenance.md` — worker maintenance and operational boundaries.
- `docs/planning/m3/validation-issue-51.md` — actual validation, review gate and file inventory.

- `apps/api/src/modules/audit/audit-query.ts` — request action/entity filter allowlists.
- `apps/api/tests/audit-history.test.ts` — request audit query validation regression.
- `apps/web/src/api/audit.ts` — request action/entity dropdown options.
- `apps/web/tests/audit.test.tsx` — request filter selection/submission regression.
- `apps/api/tests/e2e/audit.spec.ts` — real persisted request audit filtering in mobile Chromium.
