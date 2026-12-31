# Issue #61 validation — own-client portal queries

Date: 2026-12-31. Branch: `feature/61-own-client-request-portal-queries`; clean starting HEAD matched live remote dev (`5c883d0`) by read-only inspection. Live issue #61 scope verified. No Git/GitHub mutations performed.

Adds CLIENT-only portal request list/detail/home-summary reads using membership-derived client scope, explicit safe projections and authorized repeatable-read transactions. Outstanding (MISSING + REJECTED) is separate from pending review; current rejection feedback, ordered snapshots and terminal history are readable. Home actionable counts/dates exclude terminal requests. Existing staff routes/policies are unchanged. No migration, dependency, environment or service change; UI, upload/history/download routes remain deferred.

## Checks

Pinned Node 24.21.0/npm 11.19.0 used.

- `npm run lint`, `npm run typecheck`, `npm run format:check` — passed. Initial lint found unsafe response-body access in new assertions; typed projections corrected it. README/API additions separately passed `npm exec -- prettier --check README.md docs/api.md` after the full format check.
- `npm run test:unit` — passed with local socket/process access: 30 infrastructure, 138 web, 219 API tests. Initial sandbox attempt failed local listener checks; unrestricted rerun passed.
- `npm run build` — passed; existing frontend chunk-size warning remains.
- `npm run db:start`, `npm run db:prepare-tests` — passed for the checkout-marked local resources; development data not reset or migrated.
- `npm run test:integration` — passed: 20 files / 275 tests, including clean replay and historical upgrade checks. First run found two invalid new fixtures (final-status submission insertion and session expiry preceding creation); corrected them to respect the existing guards. Focused ESLint/Prettier checks and `npm run typecheck --workspace @document-collection/api` passed before the guarded rerun.
- `git diff --check` — passed.

New integration cases cover same-client contacts, second-client/populated-tenant isolation, literal search, exact safe projections, current rejection feedback, saved states, terminal history, deterministic pagination, empty/invalid/guessed nested IDs, unchanged staff-only policies, disabled users, expired/revoked sessions, archived clients and revoked membership despite another usable workspace. Synthetic persistence fixtures do not claim working upload/review producers.

No UI lifecycle change: browser tests not run. No storage IO, deployment or actual CI result claimed. Cluster was initially stopped; `npm run db:stop` passed after validation, restoring its initial state.

## Review and delivery

Senior-code-reviewer reviewed every changed file and rechecked the two fixture corrections. No correctness/security defects or new recheck findings were reported. The user selected the sole finding for a fix:

1. P3 fixed: the integration regression now publishes a second PENDING_REVIEW version for the same rejected item, changes currentSubmissionId, and checks both contacts receive null feedback and refreshed list/home counts. It also verifies the complete original rejected row is unchanged and both versions remain persisted.

Post-fix focused ESLint/Prettier checks, API typecheck and `git diff --check` passed. Senior-code-reviewer rechecked the selected fix and reported no new findings. The first post-fix integration run passed the replacement regression but failed an unrelated password-reset Mailpit teardown with `Mail process ownership mismatch`; documented guarded `node infra/email/local-email.js stop-tests` cleanup passed. The full guarded integration rerun passed: 20 files / 275 tests (including the API build, migration replay/upgrades and replacement assertions). `npm run db:stop` passed again, restoring the initial stopped state. Prior unit/application build results are reused because only integration fixtures/assertions and this record changed. User retains GitHub issue/project updates, staging, commits, pushes, PRs, actual CI monitoring and merges.
