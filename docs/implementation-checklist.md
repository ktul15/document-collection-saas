# Implementation checklist

**Status:** Issue #1 architecture documentation merged in PR #13. Issue #2 workspace scaffold merged in PR #14 with validation recorded. Issue #3 PostgreSQL setup merged in PR #19. Issue #4 merged in PR #20. Issue #5 merged in PR #21. Issue #6 merged in PR #22. Issue #7 merged in PR #23. Issue #8 merged in PR #24. Issue #9 merged in PR #25 after successful PR and dev CI. Issue #10 completed clean setup/handoff in PR #26; M1 issues #1–#10 and milestone #1 are closed. Issues #28–#30 implement session APIs/CSRF, current-user workspaces, client membership constraints and security audits. Issue #31 implements workspace/member authorization on dev. Issue #32 adds client management locally pending review/delivery. Invitations, document workflows and job processing remain unimplemented. Architecture checkmarks below refer to documented decisions, not implemented runtime guarantees. GitHub issue/project state is authoritative for delivery status; close tasks only after review, merge, and recorded evidence.

## Architecture baseline — issue #1

- [x] Describe runtime boundaries and planned workspace/module responsibilities in [architecture.md](architecture.md).
- [x] Record decisions for [modular monolith](decisions/0001-modular-monolith.md), [tenant integrity](decisions/0002-tenant-relational-integrity.md), [sessions](decisions/0003-server-side-sessions.md), and [migrations](decisions/0004-schema-and-migration-ownership.md).
- [x] Separate M1 registration groundwork from M2 session-established onboarding.
- [x] Preserve the complete target model in specification section 10 while staging schema implementation.
- [x] Reconcile historical MongoDB guidance: [issue #11](https://github.com/ktul15/document-collection-saas/issues/11) corrected AGENTS.md to PostgreSQL on dev. Issue #1 makes no AGENTS.md changes.
- [x] Complete senior review/user selection, commit, merge into dev, and record issue #1 completion evidence (PR #13; commit 9a4deaf).

## M1 — 18-hour planning target (completed in PR #26)

| Complete | Issue | Delivery evidence required |
|---|---|---|
| [x] | [#1 Architecture baseline](https://github.com/ktul15/document-collection-saas/issues/1) | Reviewed architecture/ADRs/checklist, valid links, explicit deferred scope, merged PR. |
| [x] | [#2 TypeScript workspace](https://github.com/ktul15/document-collection-saas/issues/2) | Clean lockfile install; strict types, lint, and web/API builds pass. |
| [x] | [#3 Local PostgreSQL](https://github.com/ktul15/document-collection-saas/issues/3) | Docker-free setup, authenticated SQL, restart persistence, safe environment configuration and guarded reset verified. |
| [x] | [#4 API/worker foundation](https://github.com/ktul15/document-collection-saas/issues/4) | Configuration/error/health checks; independent startup and graceful shutdown. No background processing claim. |
| [x] | [#5 Identity schema](https://github.com/ktul15/document-collection-saas/issues/5) | Fresh/repeat migration application; integrity and rollback tests against real PostgreSQL. |
| [x] | [#6 Owner registration](https://github.com/ktul15/document-collection-saas/issues/6) | Atomic user/organization/owner membership, password hashing, safe responses, validation and rollback tests. No session issued yet. |
| [x] | [#7 Web shell](https://github.com/ktul15/document-collection-saas/issues/7) | Real registration form states, keyboard/mobile checks, frontend checks; no fabricated authenticated dashboard. |
| [x] | [#8 Test foundation](https://github.com/ktul15/document-collection-saas/issues/8) | Isolated migrated test database, unsafe-target guards, repeatable unit/integration tests and real registration browser smoke. |
| [x] | [#9 Baseline CI](https://github.com/ktul15/document-collection-saas/issues/9) | Actual successful install/generation/migration/lint/typecheck/test/build workflow; state where browser smoke runs. |
| [x] | [#10 Clean setup/handoff](https://github.com/ktul15/document-collection-saas/issues/10) | Reproduce README setup, startup, tests, and builds; record limitations and M2 handoff. |

Issue #10 [clean-checkout evidence](planning/m1/validation-issue-10.md) verifies the technical exit checks; [M2 handoff](planning/m2/handoff.md) preserves incomplete requirements. M1 is complete; issue/project state in GitHub remains authoritative for subsequent work.

M1 was closed after startup/build and meaningful test evidence passed. Documentation completion alone does not satisfy M1. Tests belong with each implementation; #8 supplies shared isolation/orchestration rather than postponing correctness. The [M1 plan](planning/m1/implementation-plan.md) and issue bodies define detailed acceptance criteria.

See the [local PostgreSQL guide](development/local-postgresql.md) and [issue #3 validation](planning/m1/validation-issue-3.md) for the setup evidence delivered in PR #19. Issue #4 review/merge status remains authoritative in GitHub.

Issue #4 contracts and evidence are in the [API guide](api.md) and [validation record](planning/m1/validation-issue-4.md). GitHub remains authoritative for review/merge status.

Issue #5 model/workflow/evidence are in [data-model.md](data-model.md), [Prisma setup](development/prisma.md), and [validation](planning/m1/validation-issue-5.md). Issues #6–#9 add registration, UI, shared test orchestration and CI, with their own evidence; none claims full session/tenant/business acceptance.

## Deferred milestones

Milestone-level checks below remain incomplete. Issues #28–#30 implement sessions/CSRF, workspace discovery, client membership constraints and transactional audits. Issue #31 adds workspace role policies and revocation; #32 adds local client management pending review/delivery. These are not complete milestone acceptance claims. Linked service follow-up issues preserve the setup requirements deferred from M1.

- [ ] **M2 — Identity and client access:** Issues #28–#30 implement session lifecycle, authenticated registration, current-user workspaces, client constraints and transactional security audits; #31 adds workspace/member role policies and revocation; #32 adds client management pending review/delivery. Remaining work includes full auth/workspace UI, invitations, client management UI, configured password reset, audit-history API/UI, synthetic seeds and cross-feature tenant/client isolation acceptance. Include a minimal durable notification queue/SMTP worker for asynchronous invitation/reset emails, with unique event keys, leases/claim tokens, bounded retries, expired-claim recovery, eligibility rechecks, safe token handling, and local SMTP sink integration tests. Complete applicable FR-01/FR-02 onboarding behavior here.
- [ ] **M3 — Requests:** Template editor, immutable request item snapshots, manual requests and idempotency, state transitions, activity/audit views, lists/details, and basic dashboard; add asynchronous new-request notifications to the M2 delivery foundation. Introduce required schema with each feature.
- [ ] **M4 — Manual lifecycle:** Private development storage setup/verification, client portal, bounded validated private uploads/downloads, immutable versions, rejection/replacement, approval/completion, cancellation, storage/DB failure reconciliation, negative authorization and concurrent transition tests; extend asynchronous delivery with rejection notifications. Demonstrate the complete manual lifecycle before proceeding.
- [ ] **M5 — Automation:** Monthly rules with durable cursors and duplicate prevention, extend the M2 durable delivery foundation for reminders, reminder eligibility, bounded retries and recovery, expiry/orphan maintenance execution, and operational visibility. Preserve at-least-once email limitations.
- [ ] **M6 — Acceptance and handoff:** Close missing essentials; accessibility/responsive and security regressions; full lifecycle E2E and synthetic load results; CI/deployment configuration; README, API/data-model/decision documentation and portfolio evidence. Any live deployment requires separately authorized access; report unvalidated provider behavior.

## Deferred service follow-ups

- [ ] [#16 — M2 local SMTP sink and durable delivery](https://github.com/ktul15/document-collection-saas/issues/16): required before invitation/configured reset acceptance; preserve synthetic send/capture and worker failure/recovery checks.
- [ ] [#17 — M4 private development storage](https://github.com/ktul15/document-collection-saas/issues/17): required before upload/download acceptance; preserve authenticated/anonymous access, idempotent initialization, restart persistence, and guarded reset checks.

Docker/Compose remains deferred per [ADR 0005](decisions/0005-defer-docker.md); this is a setup sequencing change, not removal of security or persistence requirements. Native PostgreSQL is implemented; SMTP and private-storage services remain deferred.

## Validation record for issue #1

- Design cross-check: specification sections 1, 4, 9, 10, and 17, plus session/security and business-invariant requirements.
- Planned local checks: `git diff --check`, documentation link/anchor validation, and checklist/issue mapping verification. Record actual results in the PR and issue closure comment.
- Issue #1 was documentation only: no runtime checks applied to that issue. That historical architecture-only record does not claim runtime validation. Later issues add registration transactions, real database/browser checks and CI; performance, session authorization and storage behavior remain unvalidated.

Issue #28 implementation evidence and remaining boundaries are recorded in [session validation](planning/m2/validation-issue-28.md); its GitHub review/merge state is authoritative.


## Workspace authorization — issue #31

- [x] Persisted usable-membership checks, archived-contact exclusion, role-safe workspace context and owner-only settings/team listing.
- [x] Owner/staff contact revocation, owner-only staff revocation, last-owner refusal and preserved unrelated workspace sessions.
- [x] Atomic sanitized business audits, strict validation and focused real PostgreSQL rollback/tenant/concurrency tests.
- [ ] Complete senior review/user fix selection, actual PR CI, merge to dev and GitHub issue/project completion. See [validation](planning/m2/validation-issue-31.md).

No client CRUD, invitation/reactivation endpoint, owner transfer, frontend administration, file/download or full M2 acceptance claim is made by #31.


## Client management — issue #32

- [x] Owner/staff persisted directory/create/detail/edit and client-scoped contact listing, with strict bounded search/pagination and tenant predicates.
- [x] Exact own-active-client safe projection; archived-client denial, history preservation and independent membership revocation on reactivation.
- [x] Transactional sanitized create/update/archive/reactivate audits and shared future active-client eligibility boundary.
- [x] Deterministic validation/CSRF tests and real PostgreSQL scope/rollback/concurrency acceptance implemented.
- [ ] Complete senior review/user fix selection, actual PR CI, merge to dev and GitHub issue/project completion. See [validation](planning/m2/validation-issue-32.md).

Client UI, invitations, requests/files, worker eligibility integration and full M2 acceptance remain later issue gates. No migration, dependency or environment change is required by #32.

## Issue #16 — local durable email foundation

- [x] Native checksummed loopback Mailpit lifecycle and owned-state cleanup.
- [x] Tenant/account job lanes, minimal reset-token FK anchor and transactional idempotent enqueue.
- [x] Encrypted short-lived payloads, retained-key validation and terminal/expiry purge.
- [x] SKIP LOCKED claims, lease fencing, retries/recovery, safe status and graceful shutdown.
- [x] Deterministic and real PostgreSQL/native SMTP acceptance implemented.
- [x] Mandatory senior review, user selection of all six fixes, regression verification and repeat review with no findings.
- [ ] Actual PR CI inspection and merge/issue/project completion; final evidence is attached during delivery.
- [ ] #33/#34 real invitation/reset producer eligibility and lifecycle integration (separate issues).
