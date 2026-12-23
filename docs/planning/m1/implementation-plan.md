# M1 Implementation Plan

## Objective and exit condition

Deliver the specification’s first 18-hour milestone: runnable workspace, native/local PostgreSQL setup, initial schema/indexes, API routes, UI shell, authentication groundwork, and architecture documentation. The application builds and meaningful tests run against PostgreSQL. Issues #1–#9 are merged. Issue #10 verifies the clean setup and M2 handoff; its final review, PR CI and merge remain delivery gates.

## Scope decisions

- Use React/Vite, Express, strict TypeScript, npm workspaces, and native/local PostgreSQL/Prisma in M1. Docker/Compose is deferred; introduce a local SMTP sink in M2 and private S3-compatible development storage in M4. Pin compatible versions when each dependency is introduced.
- M1 delivers atomic owner registration and password hashing. Full login/logout/sessions, current-user endpoint, invitations, authorization flows, client management, and tenant-isolation acceptance scenarios are M2. FR-01 remains incomplete until session establishment is delivered. M2 also introduces the minimal durable asynchronous email-delivery foundation required by invitations and configured password resets; M3/M4 add their notification event types, and M5 extends it with recurrence/reminders.
- M1 schema includes users, organizations, memberships, and sessions. Add business tables with their milestones; document the full intended relational model now.
- PostgreSQL is the database baseline. Issue #11 corrected the earlier MongoDB guidance in AGENTS.md on `dev`; issue #1 records that resolution without modifying AGENTS.md. See the [architecture](../../architecture.md) and [implementation checklist](../../implementation-checklist.md).
- No external app deployment, real client records, production credentials, or business-workflow mocks are needed.

## Service setup deferred from M1

The user-approved [ADR 0005](../../decisions/0005-defer-docker.md) defers Docker and narrows #3 to native/local PostgreSQL. Dependencies #4/#5 still require #3's database setup. #4 validates only implemented/enabled feature settings; M1 does not require SMTP or storage credentials. #9 provisions an isolated CI PostgreSQL instance and #10 documents the Docker-free local path.

- [M2 email setup/durable delivery — #16](https://github.com/ktul15/document-collection-saas/issues/16) must precede completion of invitation/configured reset flows. It depends on #3/#5 persistence groundwork and is implemented with the M2 security workflows.
- [M4 private storage setup — #17](https://github.com/ktul15/document-collection-saas/issues/17) must precede completion of uploads/downloads, after #3/#5 and the M2 authorization/M3 request foundations.

These requirements remain mandatory, but their estimates belong to detailed M2/M4 planning. The M1 18-hour total and #3's 1.5-hour planning target are unchanged. No services are provisioned by this scope revision.

## Task breakdown

| Task | Deliverable / issue draft | Estimate | Depends on |
|---|---|---:|---|
| M1.01 | [Record M1 architecture and implementation boundaries](issues/01-architecture.md) | 1 h | None |
| M1.02 | [Scaffold the strict TypeScript workspace and quality scripts](issues/02-workspace.md) | 2 h | architecture |
| M1.03 | [Set up local PostgreSQL and development configuration](issues/03-infrastructure.md) | 1.5 h | workspace |
| M1.04 | [Implement validated configuration and API/worker entry points](issues/04-api-foundation.md) | 1.5 h | workspace, infrastructure |
| M1.05 | [Create identity and tenancy schema with reviewed PostgreSQL migrations](issues/05-database.md) | 2.5 h | architecture, workspace, infrastructure |
| M1.06 | [Implement transactional owner registration and password hashing](issues/06-owner-registration.md) | 2 h | api-foundation, database |
| M1.07 | [Build the responsive UI shell and registration form](issues/07-web-shell.md) | 2 h | workspace, api-foundation, owner-registration |
| M1.08 | [Establish isolated unit and PostgreSQL integration testing](issues/08-test-foundation.md) | 2 h | database, owner-registration, web-shell |
| M1.09 | [Add baseline CI for installs, checks, migrations, tests, and builds](issues/09-ci.md) | 1.5 h | test-foundation |
| M1.10 | [Document clean setup and verify the M1 exit checklist](issues/10-handoff.md) | 2 h | infrastructure, api-foundation, database, owner-registration, web-shell, test-foundation, ci |

**Total: 18 hours.** Estimates are planning targets; report scope pressure instead of silently dropping acceptance criteria. Every task has an issue draft containing affected files, scope, acceptance criteria, dependencies, and verification.

## Execution order

Start with architecture, then workspace and native/local PostgreSQL setup. Establish the API/configuration and relational schema before registration. Connect the UI to the real endpoint, consolidate tests, add CI, then verify the documented clean setup. Dependencies must be completed before dependent tasks start. Tests described in feature issues are part of those changes; the testing task adds shared isolation and orchestration rather than postponing correctness.

## GitHub setup

- Requested repository: public `document-collection-saas`, under the verified authenticated account `ktul15`.
- Project: `Document Collection SaaS`; link it to the repository.
- Repository milestone: `M1 — Foundation and authentication groundwork`, with no invented due date.
- One GitHub issue per task above; apply `milestone:m1`, attach the repository milestone, add to the project, and resolve dependency keys into issue links.
- Kanban view: **Todo → In Progress → In Review → Done**, grouped by Status and filtered to M1 when needed. Add estimate/order fields if supported; keep the issue body as the authoritative estimate.
- Start every issue in Todo. Move to In Progress when work begins, In Review when a PR and validation evidence exist, and Done only after merge and acceptance criteria pass. Closing a planning issue must not imply implementation is complete.
- Prefer one focused PR per task; link the issue and include checks performed. Avoid automatic assignment, deadlines, or branch protection changes without a separate requirement.

## Technical exit checklist — evidence verified

- [x] Fresh lockfile install and native/local PostgreSQL startup documented and verified without Docker.
- [x] PostgreSQL migrations and integrity tests pass.
- [x] API and worker start; readiness detects database failures.
- [x] Real owner registration is atomic, hashes passwords, and returns safe fields.
- [x] Responsive registration UI handles loading, validation, and server errors.
- [x] Lint, typecheck, tests, production builds, and registration smoke results recorded.
- [x] Baseline dev CI is green; README, architecture, data model, API notes, and implementation checklist are reconciled. The issue #10 PR run remains a final merge gate.
- [x] M2 dependencies and incomplete requirements explicitly listed.

Evidence: [issue #10 clean-checkout record](validation-issue-10.md) and [M2 handoff](../m2/handoff.md). These technical checks do not close the issue/milestone before review, successful PR CI and merge; GitHub remains authoritative for delivery state.

## Publication status

Created the public [repository](https://github.com/ktul15/document-collection-saas), [M1 milestone](https://github.com/ktul15/document-collection-saas/milestone/1), and [issues #1–#10](https://github.com/ktul15/document-collection-saas/issues?q=is%3Aissue+milestone%3A%22M1+%E2%80%94+Foundation+and+authentication+groundwork%22). `issues.json` contains verified issue URLs; issue bodies link their dependencies. The linked [GitHub Project](https://github.com/users/ktul15/projects/17) provides an [M1 Kanban board](https://github.com/users/ktul15/projects/17/views/1) grouped by Status: Todo → In Progress → In Review → Done. All 10 issues were initially added to Todo with their estimates recorded; consult the board for current status. The repository is public; the project retains its default private visibility. Issues #1 and #2 are complete. Issue #3 is merged with native PostgreSQL setup. Issue #4 is merged. Issue #5 merged in PR #21. Issue #6 merged in PR #22. Issue #7 merged in PR #23. Issue #8 merged in PR #24. Issue #9 merged in PR #25 after green actual CI. Issue #10 verifies clean setup and records the M2 handoff; review/merge state is tracked in GitHub. Consult GitHub for current delivery state.
