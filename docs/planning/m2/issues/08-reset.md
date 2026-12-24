## Goal

Implement configured password reset. Part of M2 (specification sections 4, 6, 8, 10–12, 14–17); planning tracker #27.

## Dependencies and order

Order 8. Requires: #28 (Secure session lifecycle and authenticated registration); #30 (Introduce security-action audit persistence); #16 (Set up local SMTP sink and durable invitation/reset delivery)

## Estimate

Specification allocation: 1 hours within the original 18-hour M2 target. Working estimate: 2.5 hours including focused tests/docs. These are effort estimates, not deadlines or guarantees; review/CI delays may add time. Do not drop required security or delivery to fit the target.

## Scope

Implement POST /auth/password-reset/request and /confirm when delivery is explicitly enabled. Hash expiring single-use tokens; enqueue encrypted short-lived delivery payload transactionally. Give generic request responses for unknown/disabled accounts, bound request rates, and define supersession of old tokens. Confirm changes password and atomically consumes token, invalidates all sessions/other reset tokens and audits affected workspace security actions. Require fresh login after reset. Reset is account-global: enqueue exactly one accountNotificationJobs job per reset-token issuance in the same transaction, keyed by that issuance, for ACTIVE users including those with zero or multiple active memberships. Never require a workspace or enqueue one mail per membership. Membership revocation alone cannot invalidate reset delivery; supersession, token use/expiry and account disablement can. Lock the same User row as login before credential replacement and all-session revocation; login must revalidate the password hash/status after verification under that lock.

## Expected files

apps/api/prisma/; apps/api/src/modules/auth/; apps/api/src/modules/notifications/; apps/api/tests/; docs/api.md. Paths are anticipated; add focused test files and update the root lockfile only if dependencies change. Generated Prisma client is regenerated, never edited.

## Acceptance criteria

- [ ] Known and unknown emails have safe equivalent responses with no raw token. Expired/revoked/reused token fails; concurrent confirmation succeeds once. Existing sessions stop working immediately after confirmation. Worker skips superseded/expired reset mail; failures retry durably. Disabled delivery exposes clear unavailable UI/API contract, not simulated success. Synchronize login/reset with barriers: pause login after old-password verification, commit reset, resume login and prove no old-password session remains valid; also test reverse ordering. Test zero/multiple memberships, one reset delivery per issuance and membership revocation without loss of account recovery.
- [ ] Real backend persistence, safe error handling and relevant negative/concurrent tests pass; API/setup documentation reflects delivered behavior.

## Security considerations

Prevent enumeration via response content and avoid readily distinguishable timing; bound Argon2 work, redact mail/URLs, CSRF/Origin protection and no automatic login from reset link.

## Verification commands and manual checks

Run from repository root with Node 24.21.0/npm 11.19.0: `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build`, `npm run format:check`. For persistence changes: `npm run prisma:validate`, `npm run prisma:generate`, `npm run db:prepare-tests`, `npm run test:integration`; read docs/development/prisma.md and docs/development/local-postgresql.md before operations, using only marked test resources. For browser workflows: `npm run test:browser:install` then `npm run test:e2e`, following docs/testing/README.md. Run the task-specific acceptance cases above; native sink capture applies to #16 and its invitation/reset producers. New guarded seed/mail commands must be documented with their implementation; none are claimed to exist today. Record actual results and inspect the actual PR CI run before merging.

## Explicitly deferred

Password-change settings, MFA recovery and production provider verification.

## Delivery workflow

Start `feature/34-<short-description>` from up-to-date dev; move the project card to In Progress. Mandatory senior-code-reviewer review of every changed file and user fix selection precede staging/commit. Include `Closes #34` in commit body. Merge only passing work into dev, push dev, close issue identifying branch/target, then mark Done with evidence. No main promotion or M2 implementation is authorized by planning issue #27.
