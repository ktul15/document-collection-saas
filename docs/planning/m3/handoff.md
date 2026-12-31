# M3 handoff — templates and reliable manual requests

Updated 2026-12-31. The specification remains authoritative. Read-only live GitHub inspection confirmed #48–#58 and M2 #16, #28–#40 closed; #59 and private storage #17 remain open. Project cards and actual PR CI were not inspected. Current local checks and the acceptance map are in [issue #59 evidence](validation-issue-59.md). Review/user selection and delivery remain gates until recorded there.

## Delivered baseline

- Tenant-owned ordered templates with revision-checked replacement and archival; immutable request-item snapshots preserve historical definitions.
- Atomic manual request creation, revision-bound previews, organization-timezone due dates, tenant-scoped 24-hour idempotency receipts and bounded worker cleanup. Replays require fresh authority and preserve original notification outcomes.
- OPEN request due-date/instructions edits, terminal cancellation, scoped bounded list/search/detail/activity/client summaries and authoritative dashboard aggregates.
- Owner/staff responsive template/request/dashboard screens with authority gates, transient drafts, stale-write feedback and explicit cancellation/archive confirmation.
- Transactional generic new-request notifications to eligible client memberships, existing encrypted durable queue/native SMTP, fresh delivery eligibility and payload purge. Queued does not mean delivered; client links open the authenticated workspace landing.
- Guarded synthetic M2/M3 demo fixture in a separate marked demo target. Integration verifies repeat/reset/concurrency/rollback safety using only the disposable test database; no real documents or mail are seeded.

## M4 starting boundary

Private storage #17 gates uploads/downloads. Implement the own-client request portal, private bounded signature-checked uploads, immutable submission versions, rejection/replacement, current-version review and approval-driven completion. M3 CLIENT roles deliberately receive 403 on staff template/request/activity/summary/dashboard routes, including their own client's requests. Do not interpret that denial as completed portal acceptance.

Reuse fresh server authorization and tenant/client predicates, thin routes and explicit service/store boundaries. Upload/review/completion must share the User → Organization → Request locking/state contract in [ADR 0008](../../decisions/0008-request-state-and-cancellation.md). Terminal cancellation must reject all producers. Preserve request-item definitions, coordinate database/storage failures with durable cleanup, and add actual cross-client/cross-tenant file tests. M3 demo approval states are synthetic fixtures, not working review/completion workflows.

Recurrence/reminders remain M5. Extend template archive to pause dependent rules once rules exist. Reuse the durable worker; no in-memory scheduling or external SMTP inside retriable transactions. Retain at-least-once delivery and final-eligibility race limitations.

## Operational and delivery gates

No new migration, dependency, environment setting or service is introduced by #59. Existing committed migrations must be deployed explicitly; startup never migrates. Use pinned Node/npm, PostgreSQL 18, Mailpit and Chromium per README. Integration/browser orchestration shares one exclusive marked disposable test database and must run sequentially. Never reset development or seed a production target.

The user owns staging, commits, pushes, PRs, actual CI inspection, merges and issue/project updates. Feature branches merge into dev; main promotion is separate. Local macOS/headless mobile results do not certify Linux CI, physical devices, screen readers, production security, backup/restore, load or deployment. Real financial documents remain prohibited for this portfolio foundation.
