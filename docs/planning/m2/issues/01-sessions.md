## Goal

Secure session lifecycle and authenticated registration. Part of M2 (specification sections 4, 6, 8, 10–12, 14–17); planning tracker #27.

## Dependencies and order

Order 1. Requires: M1 complete; recommended first M2 implementation issue.

## Estimate

Specification allocation: 3 hours within the original 18-hour M2 target. Working estimate: 6 hours including focused tests/docs. These are effort estimates, not deadlines or guarantees; review/CI delays may add time. Do not drop required security or delivery to fit the target.

## Scope

Implement POST /auth/login, /auth/logout and GET /auth/me; establish a session after registration in the same database transaction as identity creation. Reuse Argon2 verification and the existing Session table. Define absolute expiry and rotation semantics; never extend expired sessions implicitly. Return safe identity and active workspace/role DTOs. Add a CSRF bootstrap contract and verified Origin plus session-bound CSRF validation for mutations, including login/registration protection against login CSRF. Document local versus production cookie settings and deliberately configured proxy/CORS behavior. Preserve the existing registration browser workflow with CSRF bootstrap, credentials and honest authenticated success messaging; full auth UI remains #35. See docs/planning/m2/issue-28-implementation-plan.md for the detailed contract. Provision isolated generated CSRF test secrets in the real API/browser runners and relevant CI steps without relying on developer .env files or production defaults.

## Expected files

apps/api/src/modules/auth/; apps/api/src/middleware/; apps/api/src/config/environment.ts; apps/api/src/app.ts; apps/api/tests/; docs/decisions/0003-server-side-sessions.md; docs/api.md; .env.example; apps/web/src/api/registration.ts; apps/web/src/features/auth/RegisterPage.tsx; apps/web/tests/; infra/postgres/browser-tests.js; infra/postgres/prisma.js; apps/api/tests/support/postgres.ts; .github/workflows/ci.yml. Paths are anticipated; add focused test files and update the root lockfile only if dependencies change. Generated Prisma client is regenerated, never edited.

## Acceptance criteria

- [ ] Login rotates the presented session; logout revokes and clears it. Expired/revoked sessions and disabled users fail every protected call. Registration rollback leaves neither partial identity nor session; cookie issuance follows commit. Authentication failure is generic, rate limited and hashing concurrency bounded. Missing/wrong Origin or CSRF proof is rejected without mutation. Production cookies are HttpOnly/Secure with explicit SameSite/path/domain; responses are no-store. Existing explicit duplicate-registration behavior is documented. Narrow Prisma P2002 translation to the normalized-email constraint; session uniqueness/insert failures roll back safely without being reported as duplicate email. Test a login paused after password verification against credential replacement/session revocation under the same User-row lock; old credentials must not create a surviving session.
- [ ] Real backend persistence, safe error handling and relevant negative/concurrent tests pass; API/setup documentation reflects delivered behavior.

## Security considerations

Never log passwords, cookies, CSRF secrets or session tokens; store only bearer-token hashes. Use established randomness/hashing APIs. Tests cover fixation, rotation, logout, expiry, disabled users, cookie flags, CSRF and DB failure.

## Verification commands and manual checks

Run from repository root with Node 24.21.0/npm 11.19.0: `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build`, `npm run format:check`. For persistence changes: `npm run prisma:validate`, `npm run prisma:generate`, `npm run db:prepare-tests`, `npm run test:integration`; read docs/development/prisma.md and docs/development/local-postgresql.md before operations, using only marked test resources. For browser workflows: `npm run test:browser:install` then `npm run test:e2e`, following docs/testing/README.md. Run the task-specific acceptance cases above; native sink capture applies to #16 and its invitation/reset producers. New guarded seed/mail commands must be documented with their implementation; none are claimed to exist today. Record actual results and inspect the actual PR CI run before merging.

## Explicitly deferred

SSO, MFA, remember-me variants, multi-instance rate-limit infrastructure and production deployment.

## Delivery workflow

Start `feature/28-<short-description>` from up-to-date dev; move the project card to In Progress. Mandatory senior-code-reviewer review of every changed file and user fix selection precede staging/commit. Include `Closes #28` in commit body. Merge only passing work into dev, push dev, close issue identifying branch/target, then mark Done with evidence. No main promotion or M2 implementation is authorized by planning issue #27.
