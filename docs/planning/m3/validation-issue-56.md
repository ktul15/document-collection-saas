# Issue #56 — manual request creation and management UI

Local validation on 2026-12-30, Node 24.21.0 / npm 11.19.0. Clean user-prepared `feature/56-connect-manual-request-creation-and-manual-UI` started at `711eae3`, matching live remote `dev`. Read-only issue #56 inspection established scope.

## Behavior and approach

Owner/staff workspace Requests navigation connects the existing creation/query/edit/cancel APIs. Bounded URL filters cover search, status, client and inclusive due timestamps; navigation rejects invalid/unknown/repeated values. Active client/template choices have searchable 20-item pages. Creation requires a loaded revision-bound item preview; saved detail shows immutable snapshots, authoritative progress and bounded activity. Client detail adds request counts/due bounds and filtered navigation. Open requests permit revision-bound due-date/instructions edits and confirmed terminal cancellation with a required reason.

One normalized payload/key remains in workspace memory for an unchanged creation attempt, including uncertain results and successful same-authority checks. Changing normalized content or explicitly selecting a new attempt changes intent/key; unchanged preview refresh and normalization-equivalent edits preserve the attempt. Callers are warned to check existing requests first. Locally expired retry windows block automatic reuse. Saved-request feedback distinguishes queued email (delivery unconfirmed), no eligible recipient and disabled email. Reload loses unsaved drafts and retry keys. Request drafts follow existing workspace scope/generation fencing; no browser storage or draft/key URL persistence. Upload/review/history controls remain explicitly unavailable until M4; recurrence remains M5.

## Initial validation

| Command | Result |
| --- | --- |
| `npm run lint` | Passed. |
| `npm run typecheck` | Passed both workspaces. |
| `npm run format:check` | Passed. |
| `npm exec --workspace @document-collection/web -- vitest run tests/requests.test.tsx` | Passed 6 request cases. |
| `npm exec --workspace @document-collection/web -- vitest run tests/clients.test.tsx tests/templates.test.tsx tests/requests.test.tsx` | Passed 48 tests before adding the sixth request case; later full suite includes it. |
| `npm run test:unit` | Passed 21 infrastructure, 126 web and 202 API tests. |
| `npm run build` | Passed inside both guarded browser runs; no redundant standalone build. Vite warned that the main minified chunk exceeds 500 kB. |
| `git diff --check` | Passed. |
| `npm run test:e2e` | Final guarded run passed all 12 Chromium cases, migration replay/upgrade checks and test-schema cleanup. First run had 10 passes and 2 failures: the new preview exact-text locator and an unchanged registration keyboard-focus assertion. After correcting the preview locator, both passed on rerun. |

Initial sandbox infrastructure checks failed due to local socket/process restrictions; the permitted rerun passed. The existing marked PostgreSQL cluster was started, authenticated readiness passed, and it was stopped afterward to restore its initial state. Tests use the guarded disposable test schema; no development schema reset or migration deployment was performed. First full unit run exposed missing request mocks in existing client/template UI fixtures; updated fixtures and final full unit run passed. An authority test initially expected no disabled queries after logout; corrected it to assert that no query retains private response data.

The new 375×812 Chromium flow creates through the UI, drops the first successful real API response, retries with an identical key, verifies exactly one persisted request, reloads detail, edits the source template through the UI, confirms unchanged saved snapshot items, edits due date/instructions, confirms cancellation/activity, filters via URL, checks horizontal reflow/empty browser storage and denies the resulting client role. It does not exercise SMTP delivery or physical mobile hardware.

## Boundaries and review

No backend/schema/migration/dependency/environment/service change. Existing server tenant/role authorization and CSRF contracts remain authoritative. No separate integration run is required for this UI-only change; browser orchestration exercises real PostgreSQL, committed migrations and cleanup. Browser email feedback proves durable enqueue outcome, not SMTP delivery. Headless Chromium at mobile width does not certify a physical device or screen reader.

Senior-code-reviewer reviewed all 17 changed/created files. Four findings were presented, and the user selected all four for fixing:

1. P1: refreshing an unchanged preview or making normalization-equivalent edits clears an uncertain attempt's key, permitting duplicate creation. Preserve the key when normalized content is unchanged; add lost-response regressions.
2. P1: URL-selected missing/foreign resources trigger repeated 404 identity refresh/remount loops. Recover navigation or bound authority rechecks; test workspace changes with request URLs.
3. P2: successful request creation/edit/cancellation leaves a simultaneously mounted client request summary stale. Invalidate/refetch the affected summary.
4. P2: client-overview navigation does not exit a request creation form because the in-memory creation flag takes precedence over URL filters. Coordinate navigation and draft/pending state.

All four selected fixes are implemented:

- The creation attempt survives preview refresh and field editing; submission compares the normalized payload to reuse the existing key or create a new one. Unchanged preview/whitespace regressions verify payload and key equality; changed revisions rotate keys.
- A resource 404 checks workspace authority once. Only confirmed workspace absence triggers identity refresh, while unavailable requests/client filters show recoverable errors without remount loops. Tests cover missing IDs, explicit retry, selected request URLs across workspace switches and actual workspace loss.
- Confirmed create/edit/cancel writes invalidate the exact affected client request summary. A simultaneously mounted overview test verifies fresh counts and due dates after each write.
- Client-overview navigation is coordinated through scope-fenced request state. Unsaved/uncertain work requires explicit discard confirmation; pending writes disable navigation. The regression checks keep/discard and pending behavior.

Post-review validation:

| Command | Result |
| --- | --- |
| `npm exec --workspace @document-collection/web -- vitest run tests/requests.test.tsx` | Passed all 15 request cases. |
| `npm run lint` | Passed. |
| `npm run typecheck` | Passed both workspaces. |
| `npm run format:check` | Passed. |
| `npm run test:unit` | Passed: 21 infrastructure, 135 web, 202 API tests. |
| `npm run test:e2e` | Passed all 12 Chromium cases (18.1s), guarded migration replay/upgrade checks and test-schema cleanup. |
| `npm run build` | Passed inside the guarded browser runner; unchanged main-chunk size warning remains. |
| `git diff --check` | Passed. |

The extended real-backend mobile case refreshes an unchanged preview and adds trailing whitespace after a committed response is lost, then proves the retry keeps its key and leaves exactly one request. It also verifies mounted client summary updates after creation, due-date edits and cancellation, and keep/discard navigation from the creation form. PostgreSQL was started for validation and was stopped afterward to restore its initial state.

Senior-code-reviewer rechecked all affected files and the final validation record: R1–R4 are resolved, with no new actionable findings or suggestions. No review findings remain intentionally deferred. No Git/GitHub mutations were performed. No Git/GitHub mutations were performed. GitHub issue/project updates, staging, commits, pushes, PRs, CI inspection and merges remain user-owned and unverified.


## Modified files

- `README.md`: staff request behavior, retry limitations and validation link.
- `apps/web/src/api/session.ts`: optional idempotency header through existing CSRF transport.
- `apps/web/src/api/requests.ts`: safe request DTOs, validation, date conversion and transport.
- `apps/web/src/features/auth/WorkspacePage.tsx`: staff navigation and scoped request-draft lifecycle.
- `apps/web/src/features/clients/ClientsPanel.tsx`: mount client request overview.
- `apps/web/src/features/requests/ActivePicker.tsx`: searchable paginated active client/template selection.
- `apps/web/src/features/requests/ClientRequestOverview.tsx`: counts, due dates and filtered navigation.
- `apps/web/src/features/requests/RequestCreate.tsx`: preview, creation attempt and receipt feedback.
- `apps/web/src/features/requests/RequestDetail.tsx`: snapshots, activity, edits and cancellation.
- `apps/web/src/features/requests/RequestsPanel.tsx`: request navigation/list/filter/pagination states.
- `apps/web/src/features/requests/request-draft.ts`: in-memory request form and attempt state.
- `apps/web/src/features/requests/request-navigation.ts`: strict URL navigation validation.
- `apps/web/tests/clients.test.tsx`: request-summary/list mocks for existing client regressions.
- `apps/web/tests/templates.test.tsx`: request-list mock for existing workspace regressions.
- `apps/web/tests/requests.test.tsx`: request retry/conflict/navigation/authority unit tests.
- `apps/api/tests/e2e/requests.spec.ts`: real-backend mobile-width request acceptance flow.
- `docs/planning/m3/validation-issue-56.md`: actual checks, limitations, review findings and file manifest.
