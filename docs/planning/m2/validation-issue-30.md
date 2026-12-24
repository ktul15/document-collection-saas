# Issue #30 validation — security-action audit persistence

Local validation on 2026-12-24, macOS arm64, Node 24.21.0/npm 11.19.0, Prisma 7.10.1 and marked PostgreSQL 18 cluster. Branch: `feature/30-security-audits`, created from updated dev after verifying #29 closed. #30 project card moved In Progress. No staging/commit/merge yet; unrelated untracked `docs/study-guide.md` is excluded.

## Delivered behavior

Added organization-owned AuditEvent with restrictive actor/organization FKs, USER/SYSTEM pairing, object/byte-bounded JSON metadata and timeline/actor indexes. Strict action-specific validation permits only controlled auth actions and minimal enum metadata. The supplied-transaction writer opens no pool or transaction and exposes insertion only. It uses the active transaction provided by trusted internal callers; Prisma structural types do not attest transaction identity at runtime.

Registration, login, actual session replacement and actual logout revoke persist their audits in the same transaction. Account-global events use current ACTIVE memberships, excluding archived CLIENT destinations; no memberships means no tenant rows. Cross-account replacement keeps each account's events in its own firms without exposing the other account. Ordered existing-User locks preserve login/reset coordination and avoid opposite orders in crossed logins. Unknown/wrong/disabled credential failures produce a uniform safe operational event, never tenant history. Viewer APIs, later business producers and historical backfill remain deferred.

One new additive migration; applied M1/#29 SQL unchanged. The create-only workflow applied the previously committed pending #29 migrations to the marked development database as documented, but did not apply the new audit draft there. Test operations reset only the marked test database under the shared exclusive lock. The test runner now verifies a populated pre-audit #29 upgrade in addition to clean replay/no-op/populated M1, and explicitly cleans audit rows first/all six tables without CASCADE.

## Commands and results

- `npm run db:check`, `npm run db:prepare-tests`: passed against marked local resources.
- `npm run prisma:new -- security_audits`: create-only draft generated; SQL reviewed, transaction and named CHECK constraints added.
- `npm run prisma:format`, `npm run prisma:validate`, `npm run prisma:generate`: passed; ignored client regenerated.
- `npm run lint`, `npm run typecheck`, `npm run build`, `npm run format:check`, `git diff --check`: passed.
- `npm run test:unit`: 12 infrastructure + 21 web + 79 API tests passed (112 deterministic tests).
- `npm run test:integration`: 73 tests across six files passed; clean replay/no-op deployment, populated-M1 and populated-pre-audit client/contact upgrades passed without backfill. Assertions include exact SQL constraints, safe metadata, uniform failed-login logs, real trigger-induced registration/login/logout/replacement failure rollback, audit-specific restrictive FKs, tenant association, zero-eligible-membership accounts, observed contended logout and synchronized crossed-account rotations. Existing credential-reset simulations remain passing.
- `npm run test:browser:install`, `npm run test:e2e`: pinned Chromium available; one real mobile registration/session/login/logout smoke passed, including exact persisted audit actions and metadata. Browser processes and test data cleaned successfully.

## Corrections during validation

Initial lint failures were test matcher typing issues and were corrected. The first database run rejected transactions due to an attempted root-client guard: the pinned Prisma proxy exposes the probed method, so that unsupported introspection was removed. All production writers still receive callback transactions explicitly. Subsequent failures were test setup issues: a strict login payload included registration-only fields, and the concurrency observer counted direct blockers instead of the complete wait chain. The corrected suite passed; no persistence checks were skipped or replaced with mocks.

## Limits and pending delivery

The ledger is append-only through application code, not tamper-proof against database owners. Polymorphic subjects and actor FKs require trusted scoped producers; they are not authorization. Membership attribution is an event-time database snapshot. Owner-only query API/UI remains #40; membership/client/invitation/reset workflows extend the documented contracts in #31–#34. No email, worker job or production retention guarantee.

Mandatory senior-code-reviewer review of all issue changes and user fix selection precedes staging/commit. Actual feature PR CI, merge into dev, issue closure and project Done transition remain pending; record their evidence when delivered. No main promotion or deployment.
