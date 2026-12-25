# Issue #33 — invitation lifecycle validation

Date: 2026-12-25. Branch: `feature/33-invitation-lifecycle`, created from up-to-date `dev`. Live issue #33 was OPEN; project card moved Todo → In Progress. The mandatory reviewer completed the initial review; the user selected all four findings for correction. This record includes that approved follow-up. Nothing is staged, committed, pushed, merged or closed.

## Delivered behavior

Owners invite STAFF; owners/staff invite CLIENT contacts. Scoped list/create/revoke and explicit reissue preserve tenant and role/client boundaries. Tokens are random, hash-only in invitation persistence, seven-day expiring and single-use; encrypted durable mail carries the bearer for delivery. Pending uniqueness and explicit reissue prevent ambiguous overlapping issuances. Existing accounts authenticate as the normalized invited email, new accounts set name/password anonymously. Compatible membership is activated without changing role/client; conflicts fail safely.

Creation/reissue atomically persist invitation/audit/enqueue. Acceptance separately commits account/membership/consumption/audit/session and emits the session cookie only after success, without enqueueing creation mail. Sorted User → Organization locks and fresh checks serialize with archive and membership revocation. Existing-account acceptance records its session-replacement audit only in the invitation organization, avoiding cross-organization audit FK lock inversion; login/registration retain their existing account audit behavior. The ordinary worker registers source/recipient/token/account/client eligibility. SMTP failure leaves committed issuance queued for bounded retry; revoke/consume/archive skips unsent mail at eligibility. The final eligibility/send race and crash-after-SMTP duplicate window remain as documented by #16.

## Actual validation

Toolchain: Node v24.21.0; npm 11.19.0. Existing native PostgreSQL and installed Mailpit were reused; no dependency changes or external SMTP.

| Command | Result |
|---|---|
| `git checkout dev`; `git pull origin dev` | Already up to date; feature branch created afterward. |
| `npm run prisma:format` | Passed. |
| `npm run prisma:generate` | Passed; ignored generated client refreshed. |
| `npm run db:start` | Started only the marked project cluster, initially stopped. |
| `npm run db:prepare-tests` | Passed; marked disposable test/shadow resources prepared; development data preserved. |
| `npm run test:unit` | Passed: 17 infrastructure + 21 web + 116 API tests. |
| `npm run lint` | Passed, including the final user-selected fixes. |
| `npm run typecheck` | Passed, including the final user-selected fixes. |
| `npm run prisma:validate` | Passed. |
| `npm run format:check` | Passed, including the final user-selected fixes. |
| `npm run build` | Passed for web and API before review; API rebuilt successfully by the post-review integration command. Web code is unchanged. |
| `npm run test:integration` | Post-review run passed: 146 tests across 10 files, including 27 invitation tests and real native SMTP capture. |
| `git diff --check` | Passed. |

The first integration run passed 133/135 tests and exposed two test mistakes: expected schema inventory lacked `invitations`, and the capture test referenced `httpPort` instead of the sink's `uiPort`. Both were corrected; the subsequent run included three additional contention tests and passed 138/138. After all four user-selected fixes, the integration suite passed 146/146 and deterministic tests again passed 17 infrastructure + 21 web + 116 API tests. The first static-check attempts also exposed the fixture variable and port-property errors recorded above. The first post-review lint attempt also caught two redundant non-null assertions in the new race checks; both were removed, and lint/typecheck/format then passed.

The guarded exclusive runner passed clean migration replay, no-op reapplication, populated M1/pre-audit/pre-queue upgrades and a new populated pre-invitation queue upgrade preserving tenant/account queue payload bytes and existing identity/reset data. Test cleanup includes invitations after jobs and before clients/organizations. No development migration deployment or destructive development reset was run.

Invitation tests cover safe projections and encrypted enqueue; owner/staff/contact/cross-tenant denial; STAFF/CLIENT constraints and same-tenant source FKs; anonymous new-user Argon2 acceptance; existing-email proof and compatible revoked-membership reactivation; wrong email, disabled account, expiry/revocation/reuse and incompatible roles/clients; archive denial; explicit reissue/fresh logical event; concurrent new/existing acceptance and accept/revoke races; post-lock archive/authority rechecks; independent membership/consumption/audit/enqueue/session failure rollback for new and existing accounts; disabled delivery; retry after SMTP failure; native sink capture; and skip after revoked/consumed/archived/disabled/incompatible sources. HTTP tests verify CSRF/Origin, public rate limit, generic invalid results, safe success projection and cookies after success.

## User-selected review fixes

The senior-code-reviewer reviewed all 22 initially changed files and reported four items. The user selected “apply all” before any staging or commit.

1. **Cross-organization audit deadlock (medium):** acceptance now writes its INVITATION session-replacement event only in the target organization instead of calling the account-wide audit fanout while holding one Organization lock. A controlled PostgreSQL advisory gate holds two accounts' accepts after each acquires a different Organization lock, then releases them together; both must commit, rotate one session each and produce exactly one correctly scoped replacement event each. The shared account-event writer is restored unchanged, reducing the final modified-file list to 21 files.
2. **Prisma FK mapping (low):** the invitation-job relation explicitly maps to `notification_jobs_invitation_fkey`, matching the reviewed SQL without editing the migration.
3. **Documentation contradictions (low):** README/API/email descriptions now distinguish delivered invitation routes and membership reactivation from deferred reset/UI work, specify the scoped audit decision and remove duplicated source-FK wording.
4. **Lifecycle coverage (optional low):** reissue covers both pending and actually expired issuance; race losers must return the expected business errors; acceptance injects membership INSERT/UPDATE, invitation consumption UPDATE, audit INSERT and session INSERT failures independently, checking rollback of new accounts and existing membership/session state.

## Limits and next gate

- Initial senior-code-reviewer findings were presented before staging/commit. The user approved all four fixes. Follow-up reviewer results are reported to the user before staging/commit; no staging or commit is part of this fix-only follow-up.
- No browser workflow changed; invitation UI remains #35, so browser tests were not rerun. The current frontend does not consume invitation links. Existing owner/session browser behavior was not revalidated here.
- PR/CI, merge, push, issue closure and Done are pending. No Linux CI result is claimed.
- New migration requires explicit deployment to the marked development database later; API/worker never migrate at startup. Unexpected legacy unsupported INVITATION jobs without source rows fail migration and require deliberate reconciliation.
- Email stays disabled by default; issuance/reissue return 503 when disabled. Local SMTP capture is synthetic and does not establish remote provider deliverability. Captured mail and test sink state were cleaned by tests; the project PostgreSQL cluster remains running.
- In-memory per-process rate limits, token/history retention and the documented external-send race remain limitations. There is no bulk invitation, owner invitation, role reassignment or automatic resend feature.

## Modified files

- `README.md`: describe delivered invitations and remaining reset/UI work.
- `apps/api/prisma/schema.prisma`: invitation model and same-tenant client/job relations.
- `apps/api/prisma/migrations/202612250001_invitations/migration.sql`: additive invitation constraints, pending uniqueness and delivery source FK.
- `apps/api/src/app.ts`: mount invitation routes with the shared auth security context.
- `apps/api/src/server.ts`: wire invitation service with shared bounded password work.
- `apps/api/src/worker/index.ts`: register real invitation delivery eligibility by default.
- `apps/api/src/middleware/errors.ts`: generic public invalid and scoped conflict codes.
- `apps/api/src/modules/audit/audit-events.ts`: strict invitation event schemas and session-replacement reason.
- `apps/api/src/modules/notifications/store.ts`: attach same-tenant invitation source on enqueue.
- `apps/api/src/modules/invitations/invitation-schema.ts`: strict role/client, email, acceptance and pagination validation.
- `apps/api/src/modules/invitations/invitation-store.ts`: safe projection, membership compatibility and fresh delivery eligibility.
- `apps/api/src/modules/invitations/invitation-service.ts`: transactional issuance, list, revoke, reissue and acceptance.
- `apps/api/src/modules/invitations/routes.ts`: thin HTTP routes, CSRF/rate limits and post-commit session cookie.
- `apps/api/tests/invitations.test.ts`: deterministic input, HTTP security, cookie and rate-limit checks.
- `apps/api/tests/integration/invitations.test.ts`: real persistence, rollback, authority, races and SMTP coverage.
- `apps/api/tests/integration/identity.test.ts`: include invitations in expected schema inventory.
- `apps/api/tests/support/postgres.ts`: clean invitation sources in FK order.
- `infra/postgres/prisma.js`: include invitations in cleanup and verify populated queue upgrade.
- `docs/api.md`: exact invitation input/output, error, security and transactional contracts.
- `docs/development/email.md`: document invitation producer and worker integration.
- `docs/planning/m2/validation-issue-33.md`: actual local evidence, files and remaining gates.
