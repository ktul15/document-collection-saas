# Issue #53 validation

## Scope

Staff-only request lists/detail/activity and client request-summary read APIs replace unavailable request overview data with persisted state. Reuses fresh session/workspace authorization and repeatable-read transactions; safe explicit projections, literal search and bounded deterministic pages. No schema/migration, dependency, environment or service changes. Client portal, submissions and recurrence remain M4/M5.

## Local validation

- `npm run lint` — passed.
- `npm run typecheck` — passed.
- `npm run format:check` — passed.
- `npm run test:unit` — passed: 21 infrastructure, 99 web and 200 API tests. Initial sandbox run could not bind sockets; the complete run passed with local socket access.
- `npm run build` — passed for web and API.
- `npm run prisma:validate` and `npm run prisma:generate` — passed; unchanged schema, ignored generated client.
- `npm run test:integration` — passed: 18 files / 246 tests, including the new query suite; clean migration replay, no-op redeploy and populated upgrade checks passed. Only the marked disposable test schema was reset.
- `git diff --check` — passed.
- Browser tests not run: no frontend changes.

New tests cover literal wildcard search, filters/inclusive due bounds, stable pagination, persisted approval counts, snapshot ordering, overdue equality/terminal states, real client aggregates, activity whitelist/field minimization, tenant/role/resource isolation and fresh revocation.

## Changed files

- `README.md` — query API entry point and deferred boundaries.
- `docs/api.md` — routes, validation, ordering, safe DTOs and summary semantics.
- `apps/api/src/modules/requests/request-query.ts` — query validation, scoped filters, bounded list/progress and overdue derivation.
- `apps/api/src/modules/requests/request-service.ts` — authorized snapshot reads, detail/activity and client aggregate summary.
- `apps/api/src/modules/requests/routes.ts` — authenticated read routes and strict transport validation.
- `apps/api/tests/request-query.test.ts` — query/overdue boundary tests.
- `apps/api/tests/integration/request-queries.test.ts` — real PostgreSQL read/security regressions.
- `docs/planning/m3/validation-issue-53.md` — actual local validation and handoff gates.

## Delivery gates

Mandatory senior-code-reviewer reviewed all eight files. The user selected all four findings: P2 year-zero/UTC-range timestamp validation; P2 populated two-tenant query regression coverage; P3 route parsing simplification; P3 stale README deferral sentence. All four fixes are applied; senior-code-reviewer recheck confirmed all four addressed with no new findings or suggestions.

Post-fix `npm run lint`, `npm run typecheck`, `npm run format:check`, `git diff --check` and `npm exec --workspace @document-collection/api -- vitest run tests/request-query.test.ts` passed (3 focused tests). Guarded `npm run test:integration` rerun passed, including the API build: 18 files / 247 tests. Migration replay/upgrade checks passed. The marked local PostgreSQL cluster was restored to its initial stopped state. Earlier unchanged web build, infrastructure/web/unaffected unit suites and Prisma schema checks are reused. Git/GitHub mutations, staging, commits, pushes, PRs, actual CI inspection, merges and issue/project updates remain user-owned. No CI/delivery completion claimed.
