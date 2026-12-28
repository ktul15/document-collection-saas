# Issue #38 — M2 isolation and end-to-end exit

Date: 2026-12-28. Branch: `feature/38-verify-M2-isolation-end-to-end-exit`, initially clean at current local/remote dev `e0e1ca1`. Read-only GitHub inspection confirmed prerequisites #36/#39/#40/#37 closed. No Git/GitHub mutations were performed.

## Why / what / how

Establish combined acceptance of the delivered M2 identity and client-access foundation before M3. Add explicit denied list/search/write and malformed/unknown-ID regression cases to the existing real PostgreSQL client suite. Add a mobile Chromium workflow from owner registration/client creation/contact invitation through actual captured SMTP links, new-contact acceptance, reload, recovery, session invalidation, fresh login and revoked access. Reuse the exclusive guarded database lifecycle, native sink ownership/cleanup, real delivery runner and production invitation/reset eligibility handlers. No mocked acceptance adapters, new endpoints, migrations, dependencies or configuration settings.

## Acceptance map

All paths below are under `apps/api/tests/` unless specified. Existing cases are reused rather than copied.

| Requirement | Maintained evidence |
|---|---|
| Registration session, rotation, logout, expiry, disabled accounts and CSRF | `integration/registration.test.ts`, `integration/sessions.test.ts`, `sessions.test.ts`, `e2e/registration.spec.ts` |
| Role matrix, tenant/client reads/writes, list/search, invalid IDs and safe errors | `integration/clients.test.ts`, `integration/organizations.test.ts`, `integration/invitations.test.ts`; new client denial/persistence regression |
| Archived/revoked access and workspace switching | Client/organization integration suites; `e2e/authentication.spec.ts`, `e2e/clients.spec.ts`, `e2e/team.spec.ts` |
| Last-owner races and authorization after lock waits | `integration/organizations.test.ts`: duplicate revokes/last owner, waiting session/membership/expiry/disabled-actor checks |
| Invitation accept/revoke, reuse, expiry, archive and token races | `integration/invitations.test.ts`: concurrent existing/new-account acceptance, accept/revoke, active-client and actor-authority lock waits |
| Account-global reset with zero/multiple memberships, session invalidation, old-password login/reset race | `integration/password-reset.test.ts`: issuance, both login/reset commit orders, concurrent confirmation and actual SMTP; `integration/notifications.test.ts` account lanes |
| Duplicate jobs, lease reclamation/stale acknowledgment, retries and worker recovery | `integration/notifications.test.ts`: independent pools, enqueue idempotency, expired ownership, source/compiled worker signals, restart/key recovery and crash-after-ack duplicate window |
| Owner audit and no cross-scope access | `integration/organizations.test.ts`, `audit-history.test.ts`, `e2e/audit.spec.ts`; snapshot count/page and sanitized projections |
| Real SMTP-to-browser invitation and recovery | New `e2e/m2-exit.spec.ts`: actual UI producers, native captured links, real runner/eligibility, SENT/payload purge, persisted consumption and session invalidation |
| Safe synthetic demo repeat/reset | `integration/demo-seed.test.ts`, infrastructure guard tests; existing separate marked demo target |

## Actual validation

Environment: macOS arm64, Node 24.21.0/npm 11.19.0; existing marked PostgreSQL cluster and installed pinned Chromium/Mailpit. Started the stopped marked cluster with `npm run db:start`; `npm run db:prepare-tests` passed without resetting development data. Integration/browser wrappers alone reset the marked test schema, replay all six committed migrations, verify no-op deploy and historical populated upgrades, and clean data before releasing the advisory lock.

- `npm run lint`, `npm run typecheck`, `npm run format:check`: passed before database/browser acceptance.
- `npm run test:unit`: passed, 21 infrastructure + 96 web + 136 API tests (253 total).
- `npm run test:browser:install`: passed; pinned Chromium already available.
- `npm run prisma:validate`, `npm run prisma:generate`: passed; generated ignored client only.
- `npm run test:integration`: passed, 12 files / 162 tests, including native SMTP and compiled/source worker checks.
- `npm run build`: passed inside the standalone guarded browser wrapper; no redundant separate build.
- `npm run test:e2e`: passed, 8 Chromium cases (11.3 seconds), including real captured invitation/reset mail. Initial run was 7/8: new test navigated before logout finished; waiting for the signed-out UI fixed the test synchronization. Lint/typecheck passed again after that test change; unchanged integration/unit checks were not repeated.
- Final `npm run format:check` and `git diff --check`: passed. Documentation remains within the existing `.prettierignore` boundary; source/README formatting was checked.

## Limitations and delivery gates

Senior-code-reviewer reviewed all eight changed files. The user selected all three findings: P2 bearer links in navigation failure logs, P2 unbounded Mailpit HTTP requests, and P3 persistence opened before guarded setup cleanup. All three are fixed: captured-link navigation passes only a fragment-free URL to Playwright, sink reads have one 1.5-second header/body deadline with fixed errors, and validation/setup now reaches guarded resource cleanup. Aborted-navigation and stalled-header/body regressions were added. The reviewer rechecked the affected test and found no new or remaining findings. Post-fix `npm run test:e2e` passed all 10 cases (14.3 seconds), including both new failure-path regressions, production builds and guarded cleanup. `npm run lint`, `npm run typecheck --workspace @document-collection/api`, `npm run format:check` and `git diff --check` passed after the fixes. Unchanged deterministic/integration results were reused. Actual PR CI inspection, staging, commits, pushes, PRs, merges and issue/project updates remain with the user. No CI/delivery or M2 Done claim is made. This is an existing-checkout validation, not a fresh dependency install or external deployment. PostgreSQL was left running for normal local use; the test sink/mail and browser servers are cleaned by their owners.

The browser case invokes the real delivery runner explicitly; continuous/source/compiled worker behavior is validated by integration tests. Headless 375 × 812 Chromium is not physical-device/screen-reader certification. There are no exported mail bodies, tokens, traces, screenshots or recordings. SMTP remains at-least-once with the documented acceptance/ack and final eligibility races. Requests/templates/dashboard remain M3, files/download isolation and private storage remain #17/M4, recurrence/reminders/load remain M5/M6. Production backup/security/provider behavior is unverified.

## Modified files

- `apps/api/tests/integration/clients.test.ts`: explicit search/write denials, malformed/unknown IDs and unchanged persisted client assertions.
- `apps/api/tests/e2e/m2-exit.spec.ts`: real mobile invitation/recovery SMTP-to-browser acceptance, bounded/private failure paths and guarded cleanup.
- `README.md`: combined M2 validation prerequisites and next-work links.
- `docs/api.md`: tested M2 contract boundary; no API changes.
- `docs/testing/README.md`: native SMTP browser prerequisite, lifecycle and runner/process distinction.
- `docs/implementation-checklist.md`: current delivered M2 baseline and outstanding exit gates.
- `docs/planning/m2/handoff.md`: refreshed closed prerequisites, delivered baseline and M3 boundaries.
- `docs/planning/m2/validation-issue-38.md`: acceptance map, exact results and limitations.
