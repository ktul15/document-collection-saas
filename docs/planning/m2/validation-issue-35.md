# Issue #35 — authentication and workspace UI

Implemented on `feature/35-connect-authentication-workspace-UI`, based on remote `dev` `ca1d770` verified read-only on 2026-12-25. Working tree was clean before implementation. Node v24.21.0 / npm 11.19.0. No Git/GitHub mutations were performed.

## Why / what / how

Connect the existing identity/access APIs so owners and invited contacts can use persistent sessions rather than public layout previews. Login/logout, registration session handoff, workspace selection, invitation acceptance and configured password recovery now use real credentialed same-origin transport and fresh CSRF proofs. Client landing exposes safe account/workspace context; client administration and document workflows remain deferred.

Identity refresh cancels superseded reads, clears private queries, and hides private UI while checking. Each workspace selection validates the scoped organization response; auth denials, scoped 404, focus/visibility, expiry and visible-workspace polling refresh discovery. Tokens/passwords stay out of browser storage and query/mutation variables; email fragments are scrubbed before router startup with a no-referrer policy. Reopening the original link is necessary after reload/navigation away. Existing forms/components, React Hook Form/Zod, TanStack Query and guarded PostgreSQL runners are reused. No API/schema/migration/dependency change.

## Actual validation

- `npm run lint` — passed.
- `npm run typecheck` — passed for both workspaces.
- `npm run format:check` — passed.
- `npm run test:unit` — passed: 17 infrastructure, 41 frontend and 117 API tests. Initial sandbox run failed on local socket/process-inspection restrictions; rerun with required permissions passed. Focused frontend tests were also run during implementation; initial registration mocks were corrected to distinguish the new identity bootstrap from registration requests.
- `npm run db:start && npm run db:prepare-tests` — started the marked cluster and prepared marked test/shadow resources; development data was not reset.
- `npm run test:browser:install` — passed; pinned Chromium available.
- `npm run test:e2e` — passed: four Chromium cases at 375 × 812. Its nested `npm run build` passed both production builds; successful builds were not redundantly rerun. Clean/no-op migration replay and populated historical upgrade checks passed. Test database and owned servers were cleaned up.
- `npm run test:integration` — passed: 155 tests across 11 files, including existing real PostgreSQL/SMTP and negative/concurrent invitation/reset/access regressions. Guarded migration replay/upgrades and cleanup passed.
- `git diff --check` — passed.
- `npm run db:stop` — passed; restored the marked cluster to its initial stopped state.

Browser cases verify owner registration/keyboard field validation/login/logout/reload, client invitation consumption and safe landing, server-validated workspace switching, archive/revocation without reload, existing-account invitation login/acceptance, persisted configured reset issuance/confirmation/session revocation, old-password denial/new-password login, token reuse denial, scrubbed-link reload, no-referrer meta, empty browser storage and horizontal reflow.

Browser email configuration uses an ephemeral key in API/Playwright Node processes only. No worker/SMTP connection is started; reset links are read from real encrypted test jobs in Node, and invitation consumption uses synthetic persisted issuances. Browser coverage does not claim SMTP delivery; existing integration tests cover real producer/SMTP/concurrency behavior. No actual mobile-device/screen-reader certification, production deployment, live email delivery or CI result is claimed. Existing opt-in email configuration is required for recovery and invitation issuance; unavailable-delivery UI is covered deterministically.

## Modified files

- `README.md` — delivered UI routes, session refresh and token/email behavior.
- `apps/web/index.html` — no-referrer policy.
- `apps/web/src/main.tsx` — scrub email bearer links before router startup.
- `apps/web/src/api/registration.ts` — return created user ID for centralized identity confirmation.
- `apps/web/src/api/session.ts` — validated identity/workspace DTOs, credentialed CSRF transport and safe errors.
- `apps/web/src/app/Routes.tsx` — session provider, real auth/workspace routes and current availability copy.
- `apps/web/src/features/auth/RegisterPage.tsx` — centralized identity refresh and workspace/login handoff.
- `apps/web/src/features/auth/SessionProvider.tsx` — cancellable identity bootstrap/refresh and private cache clearing.
- `apps/web/src/features/auth/useSession.ts` — typed session context/hook.
- `apps/web/src/features/auth/AuthPage.tsx` — login, invitation and reset forms/states.
- `apps/web/src/features/auth/WorkspacePage.tsx` — account landing, fresh scoped switcher, access refresh and logout.
- `apps/web/src/features/auth/link-token.ts` — memory-only bearer capture and history replacement.
- `apps/web/src/styles.css` — accessible select styling and long-content reflow.
- `apps/web/tests/registration.test.tsx` — session-bootstrap-aware registration and real-route regression tests.
- `apps/web/tests/session.test.tsx` — auth, cache, denial, race, token and reset/invitation unit tests.
- `apps/api/tests/e2e/registration.spec.ts` — real login/workspace/reload/logout UI regression.
- `apps/api/tests/e2e/authentication.spec.ts` — real database invitation/workspace/access/reset browser flows.
- `infra/postgres/browser-tests.js` — isolated API/Node email configuration for persisted browser reset acceptance.
- `docs/api.md` — delivered web integration and token/refresh contracts.
- `docs/testing/README.md` — actual UI/browser acceptance scope and email test boundaries.
- `docs/planning/m2/validation-issue-35.md` — this implementation/validation/review record.

## Review / delivery gate

The senior-code-reviewer reviewed all 21 changed/created files. The user selected all six findings for fixes. All six are implemented and confirmed addressed by the reviewer after rechecking all 21 changed files. The user also selected the new token-completion race for a fix; implementation, focused validation, final browser checks and reviewer recheck are complete. The additional regressions now cover the orderings missing from the original validation.

1. P2: Startup-only token capture misses same-document invitation/reset fragment navigation; new tokens can remain in history while the form retains the prior token (`main.tsx:6`, `link-token.ts:3`, `AuthPage.tsx:218`). Handle/scrub subsequent link navigation and test reopening on the same route.
2. P2: Identity refresh replaces invitation Credentials with loading UI, losing form state, submission locks and errors; incorrect invited-account login can lose its error after the 401 refresh (`AuthPage.tsx:273`). Preserve state/error ownership across refresh and disable acceptance until identity is confirmed.
3. P2: The invitation mode toggle remains enabled while submission is pending; switching away/back remounts an unlocked form and permits concurrent POSTs (`AuthPage.tsx:309`). Share pending/locking above the modes and disable switching while pending.
4. P2: Failed workspace background/reconnect revalidation retains prior query data and renders active-access content alongside the error, without retry (`WorkspacePage.tsx:173`). Gate scoped content on successful validation and show retry after failure. Server authorization is not bypassed.
5. P2: A focus/visibility identity refresh can finish before pending logout commits and temporarily restore private account data (`WorkspacePage.tsx:77`, `SessionProvider.tsx:61`). Fence restoration throughout logout; add the missing ordering test.
6. P3 optional: Generic 503 handling mentions password-recovery email configuration even for login/logout (`session.ts:140`). Use operation-specific recovery guidance.

Selected fixes preserve invitation form/error state across identity refresh with shared pending/locking across account modes; scrub and replace memory tokens on subsequent native/router link navigation; hide failed workspace query data with retry; fence identity restoration throughout logout and pause automatic restoration until explicit recovery; and scope recovery-only 503 guidance to reset screens. No new API/schema/dependency/environment changes.

Follow-up validation: `npm run lint`, `npm run typecheck`, `npm run format:check`, `git diff --check` and `npm run test --workspace @document-collection/web` passed (48 tests). `npm run test:e2e` passed all four Chromium cases, including subsequent same-route invitation/reset links, fresh production builds, guarded migration upgrades and owned-server/test-schema cleanup. `npm run db:stop` restored the initially stopped cluster after the rerun. Earlier infrastructure/API unit (17/117) and 155 integration successes are reused because their inputs are unchanged. No redundant backend/integration rerun was needed. The reviewer rechecked all 21 changed/created files and confirmed all six original findings addressed. One additional finding was identified and subsequently selected for a fix:

7. P2: A pending old submission can erase a newer same-route link token (`AuthPage.tsx:259`, `link-token.ts:33`). The reviewer reproduced a delayed first reset confirmation completing after a second link opened; the old completion globally discards the newer token and replaces its form with the missing/invalid-link state. Proposed fix: capture the link version for completion, discard only the matching version, retain pending protection across same-route link changes, and add the deferred-completion regression. The user selected this fix. Completion now carries its captured link version and discards only a matching current token; the route-level pending lock survives token-version remounts. Two deferred-response regressions (reset and invitation) verify old completion preserves the new form/token, blocks a concurrent submit until settlement and sends the newer token on the next submission. `npm run lint`, `npm run typecheck`, `npm run format:check` and `npm run test --workspace @document-collection/web` passed (50 tests). Final `npm run test:e2e` passed (exit 0): four Chromium cases, fresh web/API production builds, guarded migrations and cleanup. On resuming 2026-12-28, `npm run db:status` confirmed the marked cluster stopped and `git diff --check` passed. The final reviewer recheck was interrupted by a usage limit and successfully retried on resume; no unchanged tests were rerun merely because the task resumed. The reviewer confirmed the selected token-completion fix and both deferred regressions, with no new findings or suggestions. All seven selected findings are addressed and mandatory review/user-selection gates are complete. GitHub issue/project updates, staging, commits, pushes, PRs, actual PR CI inspection and merges remain with the user. Nothing is claimed about those delivery steps.
