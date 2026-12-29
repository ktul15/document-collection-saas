# Issue #54 validation

Branch: `feature/54-durable-delivery-for-new-request-notifications`, based on remote `dev` at `0a0a28c`. Initial working tree was clean. Git/GitHub inspection was read-only; delivery remains user-owned.

## Scope

Manual request creation atomically enqueues one encrypted NEW_REQUEST tenant job per eligible active client membership. Receipt status is persisted for idempotent replay (`QUEUED`, `NO_RECIPIENT`, `EMAIL_UNAVAILABLE`). The worker rechecks current request/client/membership/user/address eligibility and sends generic mail with the ordinary authenticated `/workspace` link. No recipient metadata enters response/audit/logs. Existing SMTP/retry/lease/key infrastructure is reused; at-least-once acceptance/acknowledgment and final eligibility races remain.

Deploy `202612290001_new_request_notifications` explicitly before updated API/worker startup. It adds same-tenant request/membership references, source/event checks, logical pair uniqueness and receipt status. No dependency, environment variable or service additions. Development migration deployment was not performed.

## Checks

- `npm run prisma:format`, `npm run prisma:generate`, `npm run prisma:validate`: passed.
- `npm run typecheck`, `npm run lint`, `npm run format:check`: passed after correcting new test typing/assertions.
- `npm run test:unit`: passed; 21 infrastructure, 99 web and 202 API tests. Initial focused SMTP tests were sandbox-blocked (`listen EPERM`); the full suite passed with local socket permission.
- `npm run test:infra`: 21 passed after updating the migration preservation harness.
- `npm run build`: passed for web/API.
- `npm exec --workspace @document-collection/api -- vitest run tests/notifications.test.ts`: 9 passed after moving mail rendering before SMTP resource allocation.
- `npm run test:integration`: passed; 19 files / 260 tests, including native SMTP and existing invitation/reset, encryption/key, retry, lease and stale-acknowledgment regressions. Clean replay, no-op redeploy and populated historical upgrades passed. Initial attempts stopped on the initially stopped marked cluster and historical queue snapshots that needed to exclude the new nullable columns while preserving comparisons of all prior fields. The harness additionally checks that legacy jobs retain NULL request/recipient references.

Only the marked disposable test schema is reset by guarded integration orchestration. The existing project cluster was started for validation; its original stopped state was restored afterward. Native SMTP uses synthetic recipients and the existing private owned test sink. No browser/UI changes were made; browser testing and actual PR CI were not run.

The senior-code-reviewer reviewed all 23 changed files and found no blocking correctness/security defects. The user selected all three optional P3 suggestions. Fixes now use actual CRLF characters, independently test Request FK failures with matching nonexistent/foreign source/request IDs and Prisma P2003 assertions, and verify a populated pre-#54 request/snapshot/receipt upgrade plus the historical EMAIL_UNAVAILABLE default. Review-fix validation passed: root lint/typecheck/format:check and git diff --check; 21 infrastructure tests; 9 focused notification tests; guarded integration 19 files / 260 tests, including the populated pre-#54 upgrade. The senior-code-reviewer rechecked all selected fixes and reported no new findings. Unchanged production build and unrelated unit results above were reused. No staging, commits, pushes, PR/issue/project updates or merges were performed.

## Modified files

- `README.md`: notification setup, receipt outcomes and migration requirement.
- `apps/api/prisma/schema.prisma`: request/recipient relations and persisted receipt status.
- `apps/api/prisma/migrations/202612290001_new_request_notifications/migration.sql`: additive constraints, foreign keys, uniqueness and receipt column.
- `apps/api/src/modules/auth/password-reset-store.ts`: reject non-token payloads in reset eligibility.
- `apps/api/src/modules/invitations/invitation-store.ts`: reject non-token payloads in invitation eligibility.
- `apps/api/src/modules/notifications/payload.ts`: strict event-specific payload validation and compatible encryption/decryption.
- `apps/api/src/modules/notifications/runner.ts`: NEW_REQUEST dispatch and event-aware decryption.
- `apps/api/src/modules/notifications/smtp.ts`: generic request mail and ordinary workspace URL.
- `apps/api/src/modules/notifications/store.ts`: NEW_REQUEST enqueue, recipient context and queue projections.
- `apps/api/src/modules/requests/request-notifications.ts`: recipient discovery, transactional producer and fresh delivery eligibility.
- `apps/api/src/modules/requests/request-service.ts`: atomic enqueue and notification receipt persistence.
- `apps/api/src/modules/requests/request-store.ts`: safe stable notification receipts on creation/replay.
- `apps/api/src/server.ts`: pass configured email into the request service.
- `apps/api/src/worker/index.ts`: register the real new-request eligibility handler.
- `apps/api/tests/integration/notifications.test.ts`: retain explicit token-event fixture types and guards.
- `apps/api/tests/integration/request-creation.test.ts`: assert the extended safe creation receipt.
- `apps/api/tests/integration/request-notifications.test.ts`: recipient eligibility, deduplication, rollback, SQL constraints, privacy and native SMTP.
- `apps/api/tests/notifications.test.ts`: bounded strict non-bearer payload validation.
- `apps/api/tests/support/postgres.ts`: delete dependent notification jobs before request/membership fixtures.
- `docs/api.md`: request notification response and delivery contract.
- `docs/development/email.md`: producer, payload, eligibility, migration and delivery limits.
- `infra/postgres/prisma.js`: preserve historical queue comparisons and verify populated pre-#54 requests/snapshots/receipts across the upgrade.
- `docs/planning/m3/validation-issue-54.md`: local validation, limitations and changed-file inventory.
