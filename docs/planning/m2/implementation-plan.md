# M2 implementation plan — identity and client access

Status: reviewed implementation plan; all six review fixes and owner-only audit history approved on 2026-12-24. No M2 features implemented. Planning issue [#27](https://github.com/ktul15/document-collection-saas/issues/27); branch `feature/27-m2-implementation-plan`, based on current `dev` after PR #26. Planning review/user selection is recorded in the validation record; a final review verifies the selected fixes before staging or committing. No deadline is assigned.

## Purpose and inspected baseline

M2 turns owner registration into usable, authorized firm/client access. This enables the M3 request workflows without exposing another firm's or client's data. Sources read: repository AGENTS.md, complete product specification (especially sections 4, FR-01–03, FR-10/12, 10–12, 14–17), M2 handoff, session ADR, schema, registration routes/service/store, app factory, worker entry point and public React routes. Root scripts and M1 tracking were inspected. GitHub issues, milestones, fields, cards and board views were inspected with gh CLI.

M1 has four identity/tenancy models; Session is persisted schema only, MembershipRole permits OWNER/STAFF, and there is no Client relation. Registration creates user/organization/owner atomically with no session. App credentialed CORS alone is not CSRF protection; protected business routes do not exist. Worker performs startup/readiness/shutdown and stays idle. Login, staff and client pages remain placeholders. Existing real DB/browser harnesses test M1, not full tenant authorization. Preserve M1 contracts except intentional documented registration-session additions.

M1 issues #1–#10 and milestone #1 are closed. Existing #16 is incorporated unchanged in identity and expanded with implementation detail; #17 stays open for M4 private storage, outside this milestone. No duplicate SMTP issue, Docker/Compose, service installation or local DB operations are part of this planning change. The approved review split turns #36 into client UI and adds #39 team/settings UI and #40 owner audit API/UI.

## Ordered deliverables and estimates

The specification's **18-hour M2 target is preserved** in the allocation column. The **42-hour working estimate** includes focused implementation/tests/docs, but excludes review turnaround and unforeseen integration work. An 18-hour commitment is unrealistic for this scope with secure token handling, concurrent acceptance/revocation, real delivery recovery and usable UI. At 18 hours, stop and reassess remaining work; do not call M2 complete or silently defer required behavior. Any scope reduction needs an explicit decision. No calendar deadlines are implied.

Project Estimate (hours) uses the working estimate. Dependencies are blocking completion prerequisites; all tasks can deliver a runnable incremental slice. Unit/integration tests belong to each issue; the final acceptance task adds cross-feature verification rather than postponing security testing. The original 41-hour working estimate increases by one hour to 42 after independently estimating client UI (1.5 h), owner team/settings UI (1 h) and owner audit API/UI (1.5 h), replacing the former combined 3-hour task. The 18-hour target is unchanged. Small target allocations describe the fixed budget, not realistic standalone delivery commitments.

| Order | Issue / deliverable | Requires | Target allocation | Working estimate |
|---|---|---|---:|---:|
| 1 | [#28 Secure session lifecycle and authenticated registration](https://github.com/ktul15/document-collection-saas/issues/28) | M1 | 3 h | 6 h |
| 2 | [#29 Add client-aware membership constraints](https://github.com/ktul15/document-collection-saas/issues/29) | #28 | 1 h | 2.5 h |
| 3 | [#30 Introduce security-action audit persistence](https://github.com/ktul15/document-collection-saas/issues/30) | #29 | 0.75 h | 2 h |
| 4 | [#31 Enforce workspace roles and membership revocation](https://github.com/ktul15/document-collection-saas/issues/31) | #30 | 1.5 h | 4 h |
| 5 | [#32 Deliver authorized client management API](https://github.com/ktul15/document-collection-saas/issues/32) | #31 | 1.25 h | 3 h |
| 6 | [#16 Set up local SMTP sink and durable invitation/reset delivery](https://github.com/ktul15/document-collection-saas/issues/16) | #30 | 3 h | 6 h |
| 7 | [#33 Implement staff and client invitation lifecycle](https://github.com/ktul15/document-collection-saas/issues/33) | #31, #32, #16 | 2.25 h | 4.5 h |
| 8 | [#34 Implement configured password reset](https://github.com/ktul15/document-collection-saas/issues/34) | #28, #30, #16 | 1 h | 2.5 h |
| 9 | [#35 Connect authentication and workspace UI](https://github.com/ktul15/document-collection-saas/issues/35) | #31, #33, #34 | 1 h | 3 h |
| 10 | [#36 Connect client management and contact invitation UI](https://github.com/ktul15/document-collection-saas/issues/36) | #35, #32, #33 | 0.5 h | 1.5 h |
| 11 | [#39 Connect owner team and workspace settings UI](https://github.com/ktul15/document-collection-saas/issues/39) | #35, #31, #33 | 0.25 h | 1 h |
| 12 | [#40 Deliver owner-only audit history API and UI](https://github.com/ktul15/document-collection-saas/issues/40) | #35, #31, #30 | 0.25 h | 1.5 h |
| 13 | [#37 Add guarded synthetic M2 demo seeds](https://github.com/ktul15/document-collection-saas/issues/37) | #33, #34, #32 | 0.75 h | 1.5 h |
| 14 | [#38 Verify M2 isolation and end-to-end exit](https://github.com/ktul15/document-collection-saas/issues/38) | #36, #39, #40, #37 | 1.5 h | 3 h |
| | **Total** | | **18 h** | **42 h** |

Each [issue body](issues/) defines goal, scope, expected files, acceptance, security, commands, estimate and explicitly deferred work. [issues.json](issues.json) records the ordered dependency graph and links; [github-resources.json](github-resources.json) records milestone/project identifiers.

## Sequence and integration contracts

Start with sessions, then the client-aware schema and audit writer. Establish active membership policy before exposing client/workspace endpoints. The audit foundation precedes business mutations so security events are not bolted on after flows ship. Session events are wired retroactively in the audit task; global unknown-email failures use sanitized operational logs rather than invented tenant IDs.

After audit persistence, #16 can progress independently of client API work. Its enqueue API, event keys, encrypted short-lived mail payload, eligibility hook and transaction boundary must be explicit. Invitation/reset rows retain token hashes; email delivery requires recoverable token material, so encrypted payloads use an external configuration key and are purged promptly. Invitations stay in tenant-owned notificationJobs with non-null organizationId. Global reset uses separate accountNotificationJobs with required user/reset-token references and a unique logical key per issuance: one job irrespective of zero or multiple active memberships, with no invented tenant. Membership revocation alone does not invalidate account recovery; account disablement and token use/expiry/supersession do. Neither organization audit/status APIs nor tenant job queries expose account mail. Sending is outside transactions with leased claims and token-guarded acknowledgments in both lanes. Real producer integration and expiry/revocation checks finish in invitation/reset issues, avoiding a circular dependency on #16. SMTP test sink is native and loopback-only. Best-effort at-least-once delivery can duplicate mail after provider acceptance and a worker crash; database deduplication does not remove that risk.

Invitations require client schema, authorization, client archive rules and working asynchronous delivery. Reset requires sessions, audit and delivery and can precede invitation UI. New invitation users can set passwords; existing users authenticate as the invited email. Creation/reissue persists invitation + audit + email enqueue atomically; acceptance separately creates/reactivates membership + consumes token + audits + creates/rotates session atomically and only then sets cookies. Acceptance does not enqueue invitation-creation email. Login and reset lock the same User row; login revalidates verified credentials/status before issuing its session, preventing a concurrent old-password login from surviving reset. Test both orderings with synchronization barriers. A user has one membership per organization; reject conflicting role/client invitations instead of silently overwriting it. Revocation must be observed on subsequent calls even for an old valid session. No public client signup, owner transfer or custom roles.

Build authentication/workspace UI once these API contracts exist, then management UI and owner audit queries. Synthetic seeds can land after the underlying persisted workflows. Complete real multi-tenant API and local-mail/browser acceptance last. Do not introduce business pages that depend solely on browser guards or fake backend metrics.

## Decisions and boundaries to preserve

- Opaque hashed server-side session, login rotation, absolute expiry, logout/reset invalidation, account status checks, secure production cookie and verified Origin plus suitable CSRF token protection. Define local cookie/proxy/CORS behavior and anti-enumeration/rate limits before exposing auth endpoints.
- Tenant membership resolved on every scoped call; client queries add the membership's client ID. Composite foreign keys and role/client SQL checks enforce same-organization references. Staff see all clients in their firm. Last owner cannot be removed; no ownership transfer in MVP.
- Workspace name, IANA timezone and default reminder preference are owner editable; reminder execution remains M5. Workspace switching uses only accessible active memberships.
- Archive retains staff-visible history and denies client access/new invitations until reactivation. Reactivation never revives revoked membership. Later request/recurrence/upload producers must use the same archive eligibility policy.
- **Approved audit-access decision:** owner-only organization history in M2 and relevant staff request activity in M3/M4. User approved this on 2026-12-24; [ADR 0006](../../decisions/0006-organization-audit-access.md) records it and the specification role table now agrees with FR-12.
- Append-only sanitized security events are atomic with critical mutations. Account-global session/reset events are associated only with relevant memberships; unknown-email auth failures must not create tenant-visible identifying records.
- Explicitly enabled email requires valid configuration; disabled email and unavailability have clear API/UI states. In enabled local acceptance, invitation/reset delivery is mandatory, not postponed until M5.
- M2 seeds cover only existing identity/client/audit models. M3 adds templates/requests, M4 adds submissions and synthetic marked documents plus file/download isolation, M5 adds recurring rules/reminders. Do not imply full-spec seeds or file isolation are validated in M2.

## Verification and exit gate

During implementation use Node 24.21.0/npm 11.19.0 and the existing root scripts. Every issue lists relevant commands; changed persistence requires reviewed new SQL migrations, Prisma generation/validation and guarded real PostgreSQL tests. Read local DB/Prisma/testing guides before operations; never edit the applied M1 migration or generated client. Extend the existing exclusive test lifecycle rather than adding an unguarded DB reset.

Exit requires real registration session/login/logout, current identity/workspace selection, immediate revoked/disabled/archived denial, owner/staff/client role boundaries, clients CRUD/search/archive, staff and client invitations through captured SMTP, configured reset/session invalidation, security audits, guarded synthetic seeds and responsive error/empty/loading UX. Test two tenants with similar client names and two clients in one tenant across read/write/list/search/guessed IDs. Test token expiry/reuse/mismatch and acceptance/revocation/reset races; worker retry/duplicate logical enqueue/claim recovery/stale completion; CSRF and sensitive-output redaction. File/download tests remain a named M4 gate.

Run `npm run lint`, `npm run typecheck`, `npm run format:check`, `npm run test:unit`, `npm run prisma:validate`, `npm run prisma:generate`, `npm run db:prepare-tests`, `npm run test:integration`, `npm run build`, and browser installation/`npm run test:e2e` as appropriate. Document exact new native mail/seed commands when implemented; they do not exist yet. Extend CI for local SMTP acceptance only where needed, protect token-bearing artifacts, and inspect each actual PR run before merge. Capture exact results and limitations in M2 validation/handoff files. No numeric coverage claim or production readiness is implied.

## Tracking and contributor workflow

All 14 implementation issues belong to the M2 milestone and Project 17 in Todo, with working estimates. Existing view 1 is named “M1 Kanban”, layout BOARD_LAYOUT, filter null; it includes M2 cards because it has no milestone/label filter. Keep its existing configuration rather than creating a duplicate board. Planning #27 is a separate In Progress card; implementation cards must not be started by this planning work. No due dates are set.

For each implementation issue, create `feature/<issue-number>-<description>` from up-to-date dev and move its card In Progress. Before staging or committing, run senior-code-reviewer on every changed file, report every finding/suggestion and obtain the user's fix selection. Include `Closes #<number>` in commit body. Merge passing feature work to dev, push dev, close the issue with branch/merge-target evidence, mark Done and provide the mandatory why/what/how/validation/every-modified-file summary. Never commit directly to dev/main or promote main as part of this work.

## Planning validation record

Planning-only checks and GitHub readback are recorded separately in [validation-planning.md](validation-planning.md). No runtime tests, seed execution, SMTP capture or database operations are claimed by this plan. All M2 implementation remains unstarted. The [detailed issue #28 plan](issue-28-implementation-plan.md) includes anonymous/authenticated CSRF bootstrap, required isolated test-secret provisioning, email-specific unique-error mapping and registration browser compatibility. #28 remains the recommended first implementation issue with a six-hour working estimate.
