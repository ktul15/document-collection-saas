# Issue #55 — template list and editor UI

Validated locally on 2026-12-29 with Node 24.21.0 / npm 11.19.0. The clean user-prepared `feature/55-connect-template-list-and-editor-ui` branch started at `04ef658`, matching live remote `dev`.

## Delivered behavior

- Owner/staff workspace navigation and real template API integration: literal search, active/archived/all filters, reset and bounded 20-item pagination; create/edit ordered document labels and instructions, accessible field errors and keyboard add/remove/reorder controls.
- Page-memory drafts keep their original expected revision across same-authority checks. Private controls disappear during checks; scope/generation fencing discards changed/lost authority and late old-scope mutation results. Pending locks and deferred feedback survive same-scope remounts. No browser storage is used.
- A stale edit preserves unsaved values and blocks saving until deliberate discard/refresh. Confirmed archive explains future-request exclusion, unchanged historical snapshots and discarded unsaved edits. Archived definitions are read-only; recurrence remains M5.

## Actual validation

| Command | Result |
| --- | --- |
| `npm run lint` | Passed. |
| `npm run typecheck` | Passed both workspaces. |
| `npm run format:check` | Passed. |
| `npm run test:unit` | Passed: 21 infrastructure, 120 web (21 new template cases), 202 API tests. |
| `npm run test:e2e` | Passed all 11 Chromium cases, including the new template case; guarded migrations/upgrade checks and test-schema cleanup passed. |
| `npm run build` | Passed inside the guarded browser orchestration; no redundant standalone build. |
| `git diff --check` | Passed. |

After the final browser-fixture correction, `npx prettier --check apps/api/tests/e2e/templates.spec.ts`, `npx eslint apps/api/tests/e2e/templates.spec.ts --max-warnings 0` and `npm run typecheck --workspace @document-collection/api` passed before repeating the browser suite. Unchanged successful unit/static checks were reused.

The new Chromium case verifies persisted create/reload/edit, unique-label validation, keyboard reorder/focus, same-authority draft retention, a real 409 and explicit refresh, confirmed archival, unchanged real request-item snapshots, mobile 375×812 and desktop 1280×900 reflow, persisted pagination/search/filter reset, staff controls, foreign-tenant denial and client-role exclusion.

Initial sandbox unit/lifecycle checks could not use sockets/process inspection and failed; rerunning with local permissions passed. Initial browser execution passed ten existing cases but the new pagination fixture failed on a redundant nested Prisma tenant field; removing that inherited field yielded the passing rerun. No application changes were needed for that fixture failure.

## Boundaries and review gate

No backend, persistence schema, migration, dependency, environment or service changes. Existing #49 server authorization/CSRF/revision contracts are reused. No separate integration run was needed for this frontend-only change; the real-backend browser runner exercised the marked disposable database. Headless Chromium checks do not certify physical devices or screen readers.

Senior-code-reviewer reviewed all 11 changed/created files and found one P3 accessibility suggestion: removing an item lost keyboard focus. The user selected it for application. Removal now focuses the next surviving document label, or the previous label when the final row is removed. The focused UI test asserts both keyboard-removal paths.

After this fix, focused ESLint and Prettier checks for `TemplatesPanel.tsx` and `templates.test.tsx`, `npm run typecheck --workspace @document-collection/web`, and `npm run test --workspace @document-collection/web -- templates.test.tsx` passed (21 tests). Earlier full-suite/build/browser results above predate the focus fix; those unchanged workflows were not rerun. Reviewer recheck confirmed the P3 resolved with no new findings.

No Git/GitHub mutations were performed. Issue/project updates, staging, commits, pushes, PRs, actual CI inspection and merges remain user-owned; CI and delivery are unverified.
