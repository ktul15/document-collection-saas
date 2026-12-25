# Issue #34 — configured password reset validation

Date: 2026-12-25. Branch: `feature/34-password-reset`; clean at start, based on remote `dev` at `18a1252f3d98623caabd9fa308f48097237c42d3` (verified read-only). Live issue #34 was OPEN. Git/GitHub delivery remains with the user; no Git/GitHub mutations performed.

## Delivered behavior

Account-wide request/confirm APIs reuse Origin/CSRF, strict validation, bounded shared password work, the User lock, transactional audit writer and encrypted durable account queue. Tokens expire after 30 minutes; a new issuance supersedes older links, with a 60-second account cooldown. Request responses are generic and padded to a 250–300 ms minimum normal-path window. One email is enqueued per issuance regardless of workspace count. Confirmation consumes once, updates credentials, revokes all sessions/other reset tokens and audits currently eligible workspaces atomically; fresh login is required. The ordinary worker checks account/token/recipient eligibility independently of membership status.

No schema, migration, dependency or environment changes. Existing opt-in email configuration/native sink is required. Reset UI remains #35. Token/job history is retained without automated deletion; existing per-process limits and SMTP final-check/duplicate-delivery limitations remain.

## Actual checks

Node v24.21.0/npm 11.19.0; existing native PostgreSQL/Mailpit reused.

- `npm run lint`: passed.
- `npm run typecheck`: passed.
- `npm run format:check`: passed.
- `npm run test:unit`: passed, 17 infrastructure + 21 web + 118 API tests.
- `npm run build`: passed, web and API.
- `npm run prisma:validate`: passed.
- `npm run prisma:generate`: passed, ignored client regenerated.
- `npm run db:prepare-tests`: passed; marked test/shadow resources only, development data preserved.
- `npm run test:integration`: passed, 153 tests across 11 files, including 7 reset tests and real Mailpit capture. Clean replay, no-op deploy and all populated historical upgrade checks passed.
- `git diff --check`: passed.

Initial typechecking found a test-only response-header cast; corrected before the passing run. Initial formatting found route formatting; corrected before passing. Initial sandboxed deterministic tests could not bind loopback sockets/inspect process ownership; the same documented command passed with required local permissions. No development reset/migration deployment, browser workflow changes or browser tests. CI and external provider delivery are unverified.

## Mandatory review

Senior-code-reviewer reviewed all 16 changed files and related patterns. No blocking runtime correctness/security defects found. The user selected all three findings for correction:

1. Low: remove stale README/API statements deferring delivered reset and SMTP/job configuration.
2. Optional low: assert concurrent confirmation loser is PASSWORD_RESET_INVALID and explicitly seed/check revocation of another outstanding token.
3. Optional low: test reset-service integration with shared password capacity, including saturation and release after success/failure, rather than only the helper.

All three selected fixes are implemented. README/API no longer defer delivered reset or email configuration. Confirmation tests require the precise business error from the concurrent loser and independently seed/check another outstanding token's revocation. Gated real-database tests share one PasswordWork instance across reset/login/registration, prove saturation during reset hashing, and prove login/reset can proceed after successful or failed hashing; failed hashing preserves token usability. The redundant helper-only unit test was replaced by these service tests.

Follow-up validation: `npm run lint`, `npm run typecheck`, `npm run format:check`, focused `npm exec --workspace @document-collection/api -- vitest run tests/password-reset.test.ts` (1 test), and `git diff --check` passed. `npm run test:integration` passed again: 155 tests across 11 files, including 9 reset cases, real Mailpit capture and all migration replay/upgrade guards. Senior-code-reviewer rechecked all selected fixes and reported no new substantive findings. Earlier successful production build and unrelated deterministic results are reused because runtime/build inputs are unchanged. Git/GitHub delivery remains with the user.

## Modified files

- `README.md`: delivered recovery and remaining UI scope.
- `apps/api/src/app.ts`: inject reset service into auth routes.
- `apps/api/src/server.ts`: construct reset service with shared password capacity.
- `apps/api/src/middleware/errors.ts`: safe invalid-reset error.
- `apps/api/src/modules/auth/routes.ts`: CSRF-protected request/confirm and shared rate limit.
- `apps/api/src/modules/auth/password-reset-schema.ts`: strict email/token/password validation.
- `apps/api/src/modules/auth/password-reset-service.ts`: transactional issuance/confirmation and session revocation.
- `apps/api/src/modules/auth/password-reset-store.ts`: account delivery eligibility under User lock.
- `apps/api/src/modules/audit/audit-events.ts`: explicit password-reset action schema.
- `apps/api/src/modules/audit/audit-writer.ts`: account-wide reset audit attribution.
- `apps/api/src/worker/index.ts`: register real reset delivery handler.
- `apps/api/tests/password-reset.test.ts`: schema/input validation checks.
- `apps/api/tests/integration/password-reset.test.ts`: HTTP/persistence, lifecycle, rollback, login races, shared password capacity and SMTP delivery/retry checks.
- `docs/api.md`: recovery API, configuration and security contracts.
- `docs/development/email.md`: delivered account reset integration and retention.
- `docs/planning/m2/validation-issue-34.md`: actual validation and delivery limitations.
