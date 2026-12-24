## Goal

Set up local SMTP sink and durable invitation/reset delivery. Part of M2 (specification sections 4, 6, 8, 10–12, 14–17); planning tracker #27.

## Dependencies and order

Order 6. Requires: #30 (Introduce security-action audit persistence)

## Estimate

Specification allocation: 3 hours within the original 18-hour M2 target. Working estimate: 6 hours including focused tests/docs. These are effort estimates, not deadlines or guarantees; review/CI delays may add time. Do not drop required security or delivery to fit the target.

## Scope

Preserve existing issue #16 and its scope, originating from #3/#15. Choose native Mailpit or equivalent loopback-only SMTP/UI sink; document install/start/readiness/stop/retention/cleanup without Docker. Add notification job model, unique organization/logical-event key, transactional enqueue API and SMTP adapter. Worker uses short SKIP LOCKED claims, leases/claim tokens, bounded retries/backoff, expired-claim recovery and token-guarded completion. Send outside transactions. Provide safe job status/operational logs, bounded indexed expiry cleanup and graceful worker shutdown. Define token-bearing payload storage: hashed acceptance tokens alone cannot reconstruct email; use encrypted short-lived payload with separately configured key, redact it and purge after terminal delivery/expiry. No plaintext bearer tokens in DB payloads. Keep organization invitations in tenant-owned notificationJobs with non-null organizationId. Add a separate accountNotificationJobs lane for global password reset, with required userId/reset-token reference, unique logical event key per reset issuance and no organization dependency. Reuse narrow claim/send/acknowledgment helpers across both lanes; do not invent an organization or fan out reset jobs per membership. The reset producer/eligibility integration lands in #34.

## Expected files

infra/email/; apps/api/prisma/; apps/api/src/modules/notifications/; apps/api/src/worker/; apps/api/src/config/; apps/api/tests/; .env.example; README.md; docs/development/email.md. Paths are anticipated; add focused test files and update the root lockfile only if dependencies change. Generated Prisma client is regenerated, never edited.

## Acceptance criteria

- [ ] Synthetic message is captured locally without external delivery. Jobs survive restart; duplicate logical events create one task. Two workers cannot share a valid claim; stale holder cannot acknowledge reclaimed work. Test retry, terminal failure, lease recovery, crash-after-send duplicate risk, DB rollback and graceful shutdown. Recipient/token expiry, revocation and archive eligibility are rechecked immediately before send via typed eligibility hooks; producer integration tests are required in invitation/reset issues. Enabled email with invalid config fails startup; disabled email is explicit and APIs report unavailable behavior honestly. Account reset eligibility depends on ACTIVE user and current unconsumed/unexpired reset token, independently of organization membership revocation/archive. Multi-workspace and zero-active-membership accounts receive one logical reset job per issuance; membership changes alone must not cancel account recovery.
- [ ] Real backend persistence, safe error handling and relevant negative/concurrent tests pass; API/setup documentation reflects delivered behavior.

## Security considerations

Loopback listeners, synthetic recipients, encryption key outside DB/repository, no token-bearing bodies in errors/logs/audits. Revalidate organization/client/recipient eligibility for tenant jobs and account/token eligibility for global reset jobs. Never expose account jobs through organization job/status APIs. Document best-effort at-least-once transport and remaining send/revoke race; never claim exactly once.

## Verification commands and manual checks

Run from repository root with Node 24.21.0/npm 11.19.0: `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build`, `npm run format:check`. For persistence changes: `npm run prisma:validate`, `npm run prisma:generate`, `npm run db:prepare-tests`, `npm run test:integration`; read docs/development/prisma.md and docs/development/local-postgresql.md before operations, using only marked test resources. For browser workflows: `npm run test:browser:install` then `npm run test:e2e`, following docs/testing/README.md. Run the task-specific acceptance cases above; native sink capture applies to #16 and its invitation/reset producers. New guarded seed/mail commands must be documented with their implementation; none are claimed to exist today. Record actual results and inspect the actual PR CI run before merging.

## Explicitly deferred

Recurrence/reminder scans and schedules (M5), new-request/rejection event producers (M3/M4), external provider credentials and Docker/Compose.

## Delivery workflow

Start `feature/16-<short-description>` from up-to-date dev; move the project card to In Progress. Mandatory senior-code-reviewer review of every changed file and user fix selection precede staging/commit. Include `Closes #16` in commit body. Merge only passing work into dev, push dev, close issue identifying branch/target, then mark Done with evidence. No main promotion or M2 implementation is authorized by planning issue #27.
