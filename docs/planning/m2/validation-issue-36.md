# Issue #36 — client/contact UI validation

Implemented on `feature/36-connect-client-management-contact-invitation-ui`, initially clean at the live `dev` tip `3a09a97`. No Git/GitHub mutations performed. Delivery and actual PR CI inspection remain with the user.

## Delivered behavior

Owner/staff workspace landing uses existing APIs for bounded client search/status pages, detail/create/edit, confirmed archive/reactivate, paginated contact status views, confirmed membership revocation and client invitation creation. Client-role landing retains safe account/workspace context only. No optimistic writes, raw server messages, invitation tokens or browser storage are introduced. Schema-checked credentialed reads are canceled with query signals; scoped permission failures refresh identity. PATCH/DELETE reuse fresh CSRF bootstrap and no-store/timeouts. Request/recurrence overview is explicitly unavailable.

No backend implementation, migration, dependency or environment changes. Native email configuration is required for invitation issuance; creation queues durable delivery. Invitation history/reissue/revoke UI, team/settings and audit remain outside this screen; their existing APIs are unchanged.

## Commands and results

Node 24.21.0 / npm 11.19.0.

- `npm run lint` — passed.
- `npm run typecheck` — passed, both workspaces.
- `npm run format:check` — passed.
- `npm run test:unit` — infrastructure initially blocked by sandbox socket/process permissions. With local permissions, infrastructure 17/17 and API 117/117 passed; frontend exposed a session fixture missing the new directory response. Corrected that fixture. Final focused `npm run test --workspace @document-collection/web` passed 60/60 (10 new client tests plus 50 existing). A separate interrupted run showed approximately 939 seconds elapsed/timeouts; unchanged rerun passed in 3.13 seconds. Successful unaffected suites were reused.
- `npm run build` — passed, web and API.
- `npm run db:start`, `npm run db:prepare-tests`, `npm run test:browser:install` — passed. Started only the marked project cluster and prepared dedicated disposable test resources; development data was not reset.
- `npm run test:e2e` — passed all 5 Chromium workflows (6.9 seconds), including the new real-backend mobile client/contact scenario; migrated-target verification and test-data cleanup passed.
- `git diff --check` — passed.

Frontend coverage includes bounded search/status/reset, safe list errors, pending creation fence, field validation, PATCH/DELETE CSRF, confirmed archive/reactivate/revoke, client-role exclusion, 401/403/404 refresh and late-page cancellation. Existing API suites provide transactional/concurrency coverage; no persistence implementation changed, so standalone integration/Prisma generation was not repeated. Browser validation uses the guarded migrated PostgreSQL target and real API, not mocked persistence.

## Review and limitations

Initial senior-code-reviewer review covered all 12 original changed files and reported four findings: draft loss during routine refresh, stale pending completion/navigation, missing invitation field errors, and unassociated internal-notes errors. The user selected all four fixes. Follow-up senior-code-reviewer review confirmed all four findings resolved, including the new draft module and affected code/tests/docs, with no new issues or suggestions. Review and user-selection gates are complete; staging/commit and all Git/GitHub delivery remain with the user. Chromium viewport emulation does not establish physical-device/screen-reader certification or actual SMTP delivery. No external deployment, CI run, merge, push, issue closure or project-card completion is claimed.


## Selected review fixes

Workspace-page state retains only unsent fields, selected editor, pending state and fixed feedback during identity rechecks. Private screens still unmount and queries clear while validating. Account/workspace/membership-role changes, sign-out and failed authority checks discard drafts; scope generations reject stale completions even after returning to the same workspace. Pending mutations disable editor navigation and share the pending fence across remounts. Invitation email validation matches backend email rules and maps 422 email errors; internal-notes errors use an accessible description. No browser storage, backend or schema changes.

- `npm run lint`, `npm run typecheck`, `npm run format:check`, `git diff --check` — passed after fixes.
- `npm run test --workspace @document-collection/web` — passed 72/72, including 12 review regressions. Successful unchanged infrastructure/API suites above are reused.
- `npm run test:e2e` — passed 5/5 (6.8 seconds), including the unsent-field identity recheck; both application builds, migrated-target checks and test-data cleanup passed. Restored the project database to its initial stopped state after testing.

Follow-up files: WorkspacePage (scoped draft lifetime/completion fencing), ClientsPanel (shared pending/draft/feedback state and accessible errors), new `client-draft.ts` (typed in-memory state), frontend client tests (12 regressions), browser client test (real-backend unsent draft recheck), README/API/testing docs and this validation record. Remaining original files are unchanged since the initial review.


## Modified files

- `README.md` — delivered client/contact workflows, draft lifetime and setup requirements.
- `apps/web/src/api/session.ts` — shared PATCH/DELETE CSRF transport.
- `apps/web/src/api/clients.ts` — validated client/contact DTOs and scoped error refresh.
- `apps/web/src/features/auth/WorkspacePage.tsx` — staff entry, scoped draft lifetime and completion fencing.
- `apps/web/src/features/clients/ClientsPanel.tsx` — real client/contact forms, queries, confirmations and accessible errors.
- `apps/web/src/features/clients/client-draft.ts` — typed in-memory draft, pending and safe feedback state.
- `apps/web/src/styles.css` — responsive client-management forms/lists.
- `apps/web/tests/session.test.tsx` — directory-aware session fixture.
- `apps/web/tests/clients.test.tsx` — workflow, negative, lifecycle and race regressions.
- `apps/api/tests/e2e/clients.spec.ts` — real persisted mobile client/contact and draft-refresh workflow.
- `docs/api.md` — frontend use of existing API contracts and authority checks.
- `docs/testing/README.md` — delivered browser/unit acceptance coverage.
- `docs/planning/m2/validation-issue-36.md` — actual commands/results, review closure and limitations.
