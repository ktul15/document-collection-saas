# Issue #32 validation — client management API

Date: 2026-12-24. Branch: `feature/32-client-management-api`, created from up-to-date dev after confirming #31 closed. Project 17 card moved from Todo to In Progress. Initial senior review, user selection of all three fixes, clean verification review and local validation are complete. PR CI and delivery remain pending. Unrelated `docs/study-guide.md` is preserved and excluded.

## Delivered behavior

Owner/staff directory/create/detail/edit, bounded literal search and deterministic pagination, client-scoped contact membership listing, archive/reactivation with independent revocation, minimal own-active-client detail projection, and atomic sanitized client audit events. No schema migration, dependencies, environment settings or generated-client edits. The active-client helper and documented lock contract prepare later invitation/delivery/request/upload producers; those producers and client UI remain deferred.

## Actual checks

Environment: Node v24.21.0, npm 11.19.0, existing native project PostgreSQL. Read local PostgreSQL, Prisma, testing and CI guides before running guarded commands. `npm run db:status` found the marked cluster stopped; `npm run db:start` started only that cluster. Development data was not reset; integration/browser commands used the marked exclusive test database lifecycle.

| Command | Result |
|---|---|
| `npm run lint` | Passed after fixing two test assertion typing issues. |
| `npm run typecheck` | Passed across both workspaces after explicitly omitting undefined optional Prisma mutation fields. |
| `npm run test:unit` | Passed: 12 infrastructure, 21 web, 103 API tests (136 total, after approved review fixes). |
| `npm run prisma:validate` | Passed. |
| `npm run prisma:generate` | Passed; ignored generated output only. |
| `npm run db:prepare-tests` | Passed; only marked test/shadow resources provisioned, development data preserved. |
| `npm run test:integration` | Passed: 8 files, 98 tests. Clean replay, unchanged redeploy, populated M1 and pre-audit upgrades passed. |
| `npm run build` | Passed both production builds; also passed inside browser orchestration. |
| `npm run format:check` | Initial run identified formatting of two corrected integration assertions; formatted and rerun: passed. |
| `npm run test:browser:install` | Passed with pinned Chromium available. |
| `npm run test:e2e` | Passed: 1 real mobile-viewport registration/session regression; migrations/upgrades/build/server shutdown/test cleanup passed. |
| `git diff --check` | Passed. |

After tightening archive/reactivate handling of a nonempty unsupported-media body, lint/type/unit checks were rerun; the transport test now asserts 415 rather than silently ignoring a text body. These changes do not add a new browser UI. Browser output's NO_COLOR/FORCE_COLOR warning was non-fatal.

## Acceptance evidence and limits

- Real HTTP persistence, nullable metadata clearing/PATCH omission, nonunique reference/contact metadata and no automatic membership/account creation.
- Every endpoint's owner/staff/client capability boundaries, foreign tenant and guessed client IDs, exact own-client response keys, tenant-scoped count/search/page/contact queries and literal LIKE metacharacters.
- Archive preserves metadata/history/memberships; staff can maintain archived records and revoke contacts. Subsequent contact calls/discovery lose the archived workspace while another workspace works; reactivation restores only still-ACTIVE memberships and does not enable disabled accounts.
- Trigger-induced audit INSERT failures roll back create/edit/archive/reactivate; errors omit private database details. Fixed changed-field metadata and no-op suppression are asserted.
- Real PostgreSQL lock contention synchronizes duplicate archive/reactivation, archive versus administrative edit, both archive versus active-client state-producer orderings, and actor membership/session revocation, expiry or disablement while a mutation waits. The producer consuming `requireActiveClient` is synthetic and staff-authorized; the helper independently rejects archived same-tenant targets even though staff membership remains usable: actual invitation/upload/mail races require future producer tests.
- No request/due-date/recurring metrics, file isolation, invitation mail, new client UI, production load or deployment claims. Already-authorized read snapshots may finish; subsequent requests observe committed archive/revocation.

## Files changed

- `apps/api/src/modules/clients/client-schema.ts`: strict metadata, pagination, filter and transition-body schemas.
- `apps/api/src/modules/clients/client-store.ts`: explicit response projections, scoped lookups, literal search predicates and future active-client helper.
- `apps/api/src/modules/clients/client-service.ts`: transactional CRUD/contact directory, current authority checks, ordered locking and audited archive/reactivation.
- `apps/api/src/modules/clients/routes.ts`: authenticated endpoints, transport validation and shared Origin/CSRF protection.
- `apps/api/src/modules/audit/audit-events.ts`: explicit client event schemas with sanitized metadata.
- `apps/api/src/app.ts`: required client service dependency and route composition with existing security instance.
- `apps/api/src/server.ts`: constructs the real client service from shared persistence.
- `apps/api/tests/helpers.ts`: typed client-service unit doubles.
- `apps/api/tests/clients.test.ts`: validation, audit and transport/CSRF cases.
- `apps/api/tests/integration/clients.test.ts`: real persistence, scope, lifecycle, rollback and synchronized concurrency acceptance.
- `apps/api/tests/integration/audit.test.ts`: supplies real client service to app composition.
- `apps/api/tests/integration/organizations.test.ts`: supplies real client service to app composition.
- `apps/api/tests/integration/registration.test.ts`: supplies real client service to app composition.
- `apps/api/tests/integration/sessions.test.ts`: supplies real client service to app composition.
- `README.md`: current client API capability and deferred feature status.
- `docs/api.md`: exact endpoints, validation, DTO, permissions, lifecycle, errors and integration obligations.
- `docs/architecture.md`: client persistence/locking and future producer coordination.
- `docs/testing/README.md`: client acceptance coverage and remaining feature gates.
- `docs/implementation-checklist.md`: local #32 implementation progress and pending delivery gates.
- `docs/planning/m2/issue-32-implementation-plan.md`: accepted implementation direction from planning, retained as proposed historical baseline.
- `docs/planning/m2/validation-issue-32.md`: this actual evidence, scope and limitations record.

## Review and delivery

Initial senior review covered all 21 issue files and identified three findings. User approved all three on 2026-12-24:

1. P2: reject PostgreSQL-incompatible NUL in metadata/search. Added bounded text refinement, six focused metadata schema cases, and create/PATCH/search HTTP assertions returning 422 without service calls.
2. P2: independently prove active-client helper archive eligibility. Changed the synchronized producer to STAFF, whose workspace membership remains usable after archive; added a direct same-tenant archived helper rejection assertion. Both race orderings remain covered.
3. P3: await started transactions on early race-test failure. Register the first promise in the cleanup collection before the first lock-wait assertion in both affected races, and always await it after releasing the blocker.

Verification review and post-fix checks are recorded below before staging/commit. PR CI, merge, issue closure and Done update remain delivery gates. Do not promote main or deploy. GitHub remains authoritative for delivery status.


## Post-review validation

Post-fix `npm run lint`, `npm run typecheck`, `npm run test:unit` (12 infrastructure + 21 web + 103 API = 136), `npm run test:integration` (98), `npm run build`, `npm run format:check` and `git diff --check` all passed. The verification senior review confirmed all three approved fixes resolved with no new findings or suggestions. Original Prisma and Chromium checks above passed; the narrow schema/test fixes were verified by affected suites without repeating the unchanged registration browser scenario. The project PostgreSQL cluster was stopped after the original checks, then started again solely for the approved fix checks. Documentation local link targets were verified for all six changed guides/plans; no missing files. No development data reset was performed.
