# M2 handoff — identity and client access

Updated 2026-12-28. The specification remains authoritative. Live GitHub read-only inspection confirmed #16, #28–#37, #39 and #40 closed; #38 remains open. Project cards and actual PR CI were not inspected. See [issue #38 evidence](validation-issue-38.md) for current local results and remaining delivery gates.

## Delivered baseline

| Area | Implementation and evidence |
|---|---|
| Sessions and authorization | [#28](validation-issue-28.md), [#29](validation-issue-29.md), [#31](validation-issue-31.md): persistent rotated sessions, Origin/CSRF, fresh tenant/client membership checks, role policies, revocation and owner protection. |
| Audit | [#30](validation-issue-30.md), [#40](validation-issue-40.md): transactional sanitized events and owner-only bounded history API/UI. |
| Clients | [#32](validation-issue-32.md), [#36](validation-issue-36.md): CRUD/search/contact pages, archive/reactivation and confirmed access revocation. |
| Invitations and recovery | [#16](validation-issue-16.md), [#33](validation-issue-33.md), [#34](validation-issue-34.md): durable encrypted tenant/account lanes, single-use invitations/reset, native SMTP, leases/retries/recovery and session invalidation. |
| Screens | [#35](validation-issue-35.md), [#39](validation-issue-39.md): registration/login/logout, workspace switching, bearer-link onboarding, owner team/settings. |
| Synthetic demo | [#37](validation-issue-37.md): guarded separate demo database, repeatable seed and explicitly confirmed reset; no sessions/mail/bearers seeded. |

## M3 starting boundary

M3 introduces templates, immutable request-item snapshots, manual request creation with tenant-scoped idempotency, request states, lists/details/activity and basic dashboard. No M3 implementation is authorized by #38. There are no live M3 issues in the inspected issue list; prepare scope/dependencies and a feature branch before implementation.

Reuse thin routes, explicit services/stores, shared validation, fresh server-side workspace authorization and transactional sanitized audit patterns. Read the specification, API/database/testing guides and relevant modules before adding reviewed migrations. Never edit applied SQL or generated Prisma code. Lock shared state consistently and keep external SMTP outside retriable transactions. Extend the existing delivery foundation for new-request notifications rather than adding in-memory business scheduling.

## Boundaries and gates

- #38 senior review, user selection of all three fixes and reviewer recheck are complete; actual PR CI/delivery remain pending. The user owns staging, commits, pushes, PRs, CI inspection, merges and issue/project updates. Feature branches merge into dev; main promotion is separate.
- Test runners exclusively reset only the marked disposable test schema and replay committed migrations. A test replay does not deploy migrations to development. Demo data uses a separately guarded target.
- SMTP is opt-in and loopback-only. Transport remains best-effort at-least-once; a crash after SMTP acceptance can duplicate mail, and revocation after the final eligibility check can race with delivery. No external-provider guarantee is claimed.
- Per-process rate limits/proxy policy, backups, production security review, deployment and load remain unverified. Headless mobile Chromium is not physical-device or screen-reader certification.
- Requests/files and full manual workflow remain M3/M4. [Private storage #17](https://github.com/ktul15/document-collection-saas/issues/17) gates file/download isolation; M2 tests do not claim it. Recurrence/reminders remain M5. Use synthetic data only.
