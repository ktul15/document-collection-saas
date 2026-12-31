# Implementation checklist

**Status (2026-12-31):** Read-only live GitHub inspection confirms M1/M2 and M3 #48–#58 closed; #59 remains open. M3 staff template/request/dashboard workflows, durable new-request mail and guarded demo fixtures are implemented. Combined exit evidence and current review/delivery gates are in [issue #59 validation](planning/m3/validation-issue-59.md); [M3 handoff](planning/m3/handoff.md) defines the M4 boundary. Historical issue-level entries below preserve implementation-time status and do not override live GitHub state. Architecture checkmarks describe decisions, not runtime guarantees.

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

Milestone-level delivery gates remain incomplete. M2 feature issues #16, #28–#37, #39 and #40 are closed as checked on 2026-12-28. Issue #38 records combined acceptance; review/user selection and actual PR CI/delivery are recorded in the current evidence. Historical issue-level checklists below preserve implementation-time gates; they do not override current GitHub status.

- [x] **M2 — Identity and client access:** All milestone issues closed in live inspection; historical acceptance remains in [issue #38 evidence](planning/m2/validation-issue-38.md).
- [ ] **M3 — Requests:** #48–#58 closed; staff template/request/dashboard screens/APIs, immutable snapshots, idempotency, cancellation, new-request mail and synthetic demo implemented. #59 combined verification is under review; user fix selection and actual PR CI/delivery remain gates. See [M3 handoff](planning/m3/handoff.md).
- [ ] **M4 — Manual lifecycle:** Private development storage setup/verification, client portal, bounded validated private uploads/downloads, immutable versions, rejection/replacement, approval/completion, cancellation, storage/DB failure reconciliation, negative authorization and concurrent transition tests; extend asynchronous delivery with rejection notifications. Demonstrate the complete manual lifecycle before proceeding.
- [ ] **M5 — Automation:** Monthly rules with durable cursors and duplicate prevention, extend the M2 durable delivery foundation for reminders, reminder eligibility, bounded retries and recovery, expiry/orphan maintenance execution, and operational visibility. Preserve at-least-once email limitations.
- [ ] **M6 — Acceptance and handoff:** Close missing essentials; accessibility/responsive and security regressions; full lifecycle E2E and synthetic load results; CI/deployment configuration; README, API/data-model/decision documentation and portfolio evidence. Any live deployment requires separately authorized access; report unvalidated provider behavior.

## Deferred service follow-ups

- [x] [#16 — M2 local SMTP sink and durable delivery](https://github.com/ktul15/document-collection-saas/issues/16): required before invitation/configured reset acceptance; preserve synthetic send/capture and worker failure/recovery checks.
- [ ] [#17 — M4 private development storage](https://github.com/ktul15/document-collection-saas/issues/17): required before upload/download acceptance; preserve authenticated/anonymous access, idempotent initialization, restart persistence, and guarded reset checks.

Docker/Compose remains deferred per [ADR 0005](decisions/0005-defer-docker.md); this is a setup sequencing change, not removal of security or persistence requirements. Native PostgreSQL and local SMTP are implemented; private storage remains deferred to #17/M4.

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

## M3 exit — issue #59

- [x] Combined HTTP lifecycle/isolation and mobile UI-to-native-SMTP acceptance implemented using existing guarded runners.
- [x] Acceptance map preserves focused deterministic PostgreSQL concurrency, expiry, rollback and demo safety coverage.
- [x] M4 private storage/portal/upload/review/completion and M5 automation boundaries documented.
- [x] Local integration (266 tests) and Chromium (12 cases) validation passed.
- [ ] Complete mandatory senior review/user fix selection/recheck; record actual results in [issue #59 evidence](planning/m3/validation-issue-59.md).
- [ ] User-owned staging, commits, pushes, PRs, actual CI inspection, merges and issue/project updates.
