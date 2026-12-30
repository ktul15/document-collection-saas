# Issue #57 — authoritative basic staff dashboard

## Scope and decisions

Owner/staff `GET /organizations/:orgId/dashboard` and responsive Overview use persisted request/item state, existing fresh workspace authorization and one repeatable-read snapshot/time boundary. No counters, migration, dependency, environment setting or service is added. Upcoming dates and safe request-only activity are bounded to ten; client progress is paged (UI ten, API default twenty/max one hundred). Archived clients remain included; canceled requests contribute no progress/review work. Review/uploads remain M4.

Cards open request filters/details using the existing unsaved-work confirmation and pending-write lock. Successful request mutations invalidate dashboard/request-list/affected-client-summary queries; client metadata/status mutations invalidate dashboard queries. Workspace/session gates hide the overview during authority checks and clear scoped responses on loss/change.

## Validation

- Node v24.21.0 / npm 11.19.0.
- `npm run lint`, `npm run typecheck`, `npm run format:check`: passed.
- `git diff --check`: passed.
- `npm run test:unit`: passed (21 infrastructure, 138 web, 202 API tests).
- `npm run test:integration`: passed (262 tests across 19 files, including clean/no-op migration replay and populated historical upgrades).
- `npm run test:e2e`: passed (12 Chromium cases; marked-test database and server cleanup passed).
- `npm run build`: passed inside the guarded browser wrapper. Vite reports a non-blocking 510 kB minified chunk warning (510.09 kB after fixes).

New PostgreSQL assertions independently compare fixture request/item counts and progress, fixed-clock strict overdue/equal/upcoming boundaries, canceled/completed cases, archived clients, client paging/empty organizations, bounded deterministic activity, foreign/mismatched-event exclusions, safe projections and fresh role/membership/session denial. UI tests cover loading/failure/retry/zero/empty states, filter navigation, draft confirmation and pending-write fencing. The existing mobile real-backend request case now checks dashboard creation/edit/cancellation refreshes, progress, card navigation, client-role exclusion and horizontal reflow.

Initial validation caught test-only lint/types and two existing UI fixture handlers missing the new endpoint; these were corrected. The first integration run passed 260 tests and failed two new fixture setups (redundant nested item tenant field and nonexistent membership revokedAt); these were corrected before rerun. The first sandboxed infrastructure run could not open local sockets; subsequent validation uses the same documented commands with socket permission. Only the marked disposable test schema is reset; development/demo data is untouched. PostgreSQL was initially stopped, started for validation and restored to stopped afterward.

## Review and delivery

The senior-code-reviewer inspected every changed/new file and identified P2 missing per-client overdue status (FR-11) and optional P3 indistinguishable recent-activity links. The user selected both fixes. Client rows now expose a same-snapshot count of distinct overdue OPEN requests; terminal requests are excluded and multi-item requests count once. Recent activity includes the joined current request title in its safe projection and link label. Static checks and the focused dashboard unit suite (3 tests) pass after the fixes; the guarded integration rerun passed all 262 tests, and `npm run test:e2e` passed all 12 Chromium cases with production builds after both fixes. The senior-code-reviewer confirmed both fixes pass recheck with no new findings. Review and selected fixes are complete. Unchanged deterministic suites retain the successful results above. No Git/GitHub mutations were performed. Staging, commits, pushes, PRs, CI inspection, merges and issue/project updates remain with the user. No actual PR CI or external deployment is claimed. Headless mobile Chromium does not certify a physical device or screen reader; M4 review/upload workflows and load testing remain outside this issue.

## Modified files

- `README.md`: overview behavior and contract/evidence links.
- `apps/api/src/modules/requests/dashboard-query.ts`: scoped metrics, client progress/overdue counts and titled activity.
- `apps/api/src/modules/requests/request-service.ts`: existing authorized read transaction exposes dashboard service.
- `apps/api/src/modules/requests/routes.ts`: strict bounded dashboard GET route.
- `apps/api/tests/integration/request-queries.test.ts`: independent fixed-clock aggregates, bounds, isolation and authority tests.
- `apps/api/tests/e2e/requests.spec.ts`: real mobile dashboard refresh, navigation and role checks.
- `apps/web/src/api/dashboard.ts`: validated response DTO and scoped query key.
- `apps/web/src/features/dashboard/DashboardPanel.tsx`: responsive metrics, client overdue/progress pages and titled activity.
- `apps/web/src/features/auth/WorkspacePage.tsx`: authority-gated overview and navigation wiring.
- `apps/web/src/features/clients/ClientsPanel.tsx`: invalidate dashboard after confirmed client mutations.
- `apps/web/src/features/requests/RequestCreate.tsx`: invalidate dashboard/list after confirmed creation.
- `apps/web/src/features/requests/RequestDetail.tsx`: invalidate dashboard/list after confirmed edit/cancel.
- `apps/web/src/features/requests/RequestsPanel.tsx`: reuse navigation/draft confirmation for dashboard filters.
- `apps/web/src/features/requests/request-draft.ts`: transient requested dashboard navigation.
- `apps/web/src/styles.css`: responsive metric grid.
- `apps/web/tests/dashboard.test.tsx`: dashboard states, navigation, confirmation and bounds.
- `apps/web/tests/fixtures/dashboard.ts`: shared valid zero-state fixture.
- `apps/web/tests/clients.test.tsx`: valid overview response in existing workspace tests.
- `apps/web/tests/templates.test.tsx`: valid overview response in existing workspace tests.
- `docs/api.md`: dashboard authorization, boundaries, ordering and invalidation contract.
- `docs/planning/m3/validation-issue-57.md`: actual results, limitations and delivery/review state.
