# Issue #39 validation — owner team and workspace settings

Implementation on `feature/39-connect-owner-team0-workspace-settings-UI`, based on live `dev` commit `245a4e5b135b01cb5e15ff3bdb4a9792e52aa6a6` verified read-only. Node 24.21.0/npm 11.19.0. Synthetic data only.

## Delivered behavior

Owners use existing #31/#33 APIs for bounded active/revoked membership pages, staff invitation creation/list/revocation, confirmed staff access revocation and name/IANA-timezone/default-reminder settings. Owner controls require scoped workspace authority. Staff/client cannot mount them; client contacts remain in Clients. The invitation API lacks role filtering, so all issuances are paginated with role/status labels; controls act only on staff issuances. Owner removal/transfer and reminder execution remain unavailable.

Reuse the credentialed/no-store transport, fresh CSRF bootstrap, response validation, safe fixed errors and session invalidation. Scoped in-memory drafts and pending locks survive same-authority rechecks; account/workspace/role changes and failed authority discard them. Successful writes reload persisted data without optimistic updates. No migrations, dependencies, environment changes or external services added. Creating invitations still requires the existing configured email queue; queued feedback does not assert SMTP delivery.

## Actual checks

- `npm run lint` — passed.
- `npm run typecheck` — passed.
- `npm run format:check` — passed.
- `npm run test:unit` — passed: 21 infrastructure, 86 web and 117 API tests (224 total). Includes 14 new team cases for validation, CSRF, pending-submit protection, safe errors, confirmations, pages, role denial and stale/pending identity refresh.
- `npm run db:start`, `npm run db:prepare-tests`, `npm run test:browser:install` — passed using checkout-marked local resources and pinned Chromium.
- `npm run test:e2e` — passed: six Chromium cases. Its required `npm run build` passed for both applications; no separate redundant build. Clean migration replay, unchanged redeploy and populated historical upgrade checks passed. Dedicated test servers and test data were cleaned by the wrapper.
- New 375 × 812 real-backend case verifies settings persistence after reload, keyboard submission, staff invitation issuance/revocation, confirmed staff access revocation, revoked list, last-owner 409, no horizontal overflow, live owner-to-staff downgrade and server-side 403 for team reads/settings writes/staff invitations. No worker is started by the browser runner; it verifies persisted queue issuance, not SMTP delivery.
- `npm run test:integration` — passed: 159 tests in 12 files, including real PostgreSQL authorization/invitation concurrency and native SMTP capture. Existing guarded replay/upgrade checks and test-data cleanup passed.
- `git diff --check` — passed.

Initial validation exposed an impure render clock call and ambiguous test assertions/owner fixtures; these were corrected before final checks. The first sandboxed unit invocation could not bind local sockets or inspect processes; the authorized run with local process/socket access passed. No runtime code or unrelated infrastructure changes were needed.

## Handoff limits

Senior-code-reviewer review, user selection of all three findings and the reviewer recheck are complete; no new findings remain. Git/GitHub delivery steps belong to the user: no staging, commit, push, PR, issue/project mutation, CI monitoring or merge performed. No actual PR CI result is claimed. Browser emulation does not establish real-device/screen-reader certification, and existing server integration tests remain authoritative for locking/transaction races.

## Selected review fixes

The senior-code-reviewer reviewed all ten changed/created files and reported three findings. The user selected all three: refresh workspace/identity metadata after settings saves, restrict email-configuration 503 guidance to invitation creation, and requery the persisted invitation before asserting confirmation has not revoked it. All three are implemented. Route-level tests now assert the heading/timezone/selected workspace update without reload; settings/revocation outages assert general service guidance. Browser checks also assert updated metadata before reload and read fresh invitation state before confirmation.

Affected-check results: `npm run lint`, `npm run typecheck`, `npm run format:check`, and `npm run test --workspace @document-collection/web` passed (89 tests, including 17 team cases). Unchanged infrastructure/API unit and PostgreSQL integration results above are reused. The guarded `npm run test:e2e` rerun passed all six cases and rebuilt both applications successfully. Test servers/data were cleaned; PostgreSQL is restored to its original stopped state. The senior-code-reviewer rechecked the selected fixes, tests and updated evidence: all three findings resolved, no new findings. The review gate is complete.
