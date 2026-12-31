# Issue #60 validation — submission and cleanup persistence

Date: 2026-12-31. Branch: `feature/60-immutable-submission-versions-cleanup-persistence`; clean starting HEAD matched local/remote `dev` (`cfec4f9`) by read-only inspection. No Git/GitHub mutations performed.

Adds additive submission/intent schema, composite current identity, immutable metadata/final review guards, typed scoped CAS, cleanup candidate selection and database-time-fenced acknowledgement/retry. Existing M3 state/snapshots remain unchanged with nullable current identity and no fabricated files. Upload/download endpoints, review services and actual cleanup execution remain deferred.

## Checks

Pinned Node 24.21.0/npm 11.19.0 used.

- `npm run prisma:format`, `npm run prisma:validate`, `npm run prisma:generate` — passed; generated client remains ignored.
- `npm run lint`, `npm run typecheck`, `npm run format:check` — passed.
- `npm run test:unit` — passed with local socket/process permission: 30 infrastructure, 138 web, 218 API tests. Initial sandbox run failed socket/process checks; unrestricted rerun passed.
- `npm run build` — passed; existing frontend chunk-size warning remains.
- `npm run db:start`, `npm run db:prepare-tests` — passed for the checkout-marked native cluster; development data not reset or migrated.
- `npm run test:integration` — passed: 20 files / 270 tests. Clean deploy, unchanged replay and populated historical/M3 snapshot upgrade checks passed, including approved/rejected synthetic states and zero file backfill. First run found the existing exact table inventory needed the two new tables and encountered a Mailpit teardown ownership error; updated inventory and focused ESLint/Prettier checks passed, then the full guarded rerun passed without the teardown error.
- `git diff --check` — passed.

No browser lifecycle/UI changes; E2E and real object IO were not run. No production, deployment or CI result is claimed. Cluster was initially stopped, started for validation, then stopped to restore its original state.

## Review and delivery

Mandatory senior-code-reviewer reviewed every changed file. The user selected all three findings for fixes:

1. P2 fixed: `finishCleanup` locks the intent then uses database `clock_timestamp()` with current state/token and no-submission checks on every acknowledgement/retry. Caller-supplied fence time was removed.
2. P3 fixed: added same-organization cross-client/request/item/intent/current-pointer constraint cases.
3. P3 fixed: added PostgreSQL lease expiration and conditional reclaim/token rotation, followed by rejected old-holder acknowledgement/retry and successful new-holder acknowledgement.

Post-fix `npm run lint`, `npm run typecheck`, `npm run format:check` and `git diff --check` passed. `npm run test:integration` passed after fixes: 20 files / 271 tests, including the API build, migration replay/upgrades, same-organization constraints and database-expiry/reclaim tests. Senior-code-reviewer rechecked the selected fixes and found no new findings. Prior unit/web build/Prisma results are reused because their inputs are unaffected; the integration command rebuilds the changed API.

User retains staging, commits, pushes, PRs, actual CI monitoring, merges and issue/project updates. No delivery action has been performed.
