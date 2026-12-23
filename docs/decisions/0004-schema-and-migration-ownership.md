# ADR 0004: Staged schema and reviewed migrations

**Status:** Accepted design; issue #5 implements the M1 identity/tenancy migration.
**Source:** Specification sections 9, 10, 14, and 15; issue #1.

## Context

The specification defines the full logical data model, but implementing all tables before their workflows would create unused schema and premature coupling. Prisma alone may not express every PostgreSQL constraint or index.

## Decision

The API workspace owns the Prisma schema and versioned migrations at `apps/api/prisma/`. Commit schema changes and reviewed migration SQL together. Use custom SQL for required partial indexes/composite constraints unsupported by the selected ORM version. Both API and worker use the same schema; apply migrations explicitly in setup/deployment rather than independently at each process startup. Production schema push is not the migration strategy.

| Milestone | Planned schema delivery |
|---|---|
| M1 | Users, organizations, memberships, sessions; identity/tenant uniqueness, foreign keys, role/status checks, expiry indexes. |
| M2 | Clients, invitations, security-action audit persistence, and minimal notification jobs with event uniqueness, delivery state, schedule, attempts, leases and claim tokens; client membership scope, session lifecycle refinements, and password-reset persistence where configured. |
| M3 | Templates, template items, requests, request items, request activity/audit extensions, idempotency records. |
| M4 | Submissions, current-submission relationships, immutable version metadata and review fields; orphan reconciliation persistence as needed. |
| M5 | Recurring rules, occurrence uniqueness, processing cursors, reminder-specific notification extensions, and expiry/orphan cleanup execution; extend the M2 delivery foundation. |
| M6 | Evidence-driven constraints/index refinements and acceptance/regression validation. |

This staging preserves the complete logical model in specification section 10; it does not remove requirements. Later migrations add client references and checks to M1 membership rows before client-role memberships are enabled. Audit/invitation records required for M2 security actions must be introduced with those actions, even if broader request activity views arrive in M3.

M2 introduces the minimal durable email-delivery foundation required by FR-10 for invitations and configured password resets. Enqueue jobs atomically with the relevant database change; enforce unique logical event keys, bounded retries/backoff, recoverable leases, and token-guarded acknowledgement. The worker sends through SMTP outside database transactions, rechecks current token/recipient eligibility, and never logs bearer tokens or email bodies. Set up native Mailpit or an equivalent local sink in M2 ([#16](https://github.com/ktul15/document-collection-saas/issues/16)) and test failure/retry/recovery as part of that milestone. Preserve best-effort at-least-once delivery; do not claim exactly-once email. New-request and rejection emails extend this foundation with their respective M3/M4 workflows. M5 adds recurrence and reminder scheduling, eligibility, operational visibility, and maintenance rather than postponing earlier email delivery.

Use UUID keys, snake_case SQL names, timestamptz instants, and explicit calendar timezones. SQL constraints enforce required fields, valid values, relational chains, and logical uniqueness. Business services enforce workflow rules transactionally; they must not assume a row check can validate arbitrary cross-table state.

## Consequences

Each feature issue owns its migration, required data/backfill handling, and tests. Review upgrade implications and existing data before enforcing new constraints. Do not modify applied shared migrations to hide drift. Tests use a dedicated PostgreSQL database with committed migrations applied; guard reset/seed commands against production. No automatic TTL deletion is assumed: expiry is checked at use and bounded cleanup is delivered explicitly.

## Validation

Issue #5 must apply migrations to a fresh database, verify repeat application is a no-op, and test constraints/rollback. Later milestones test their relational and concurrency requirements. No migration or database command has run for this documentation-only issue.

## M1 delivery evidence

Issue #5 adds users, organizations, OWNER/STAFF memberships, and sessions; CLIENT stays unavailable until M2 adds its client relation. See [data model](../data-model.md), [workflow/guarded test setup](../development/prisma.md), and [validation](../planning/m1/validation-issue-5.md). The typed client shares the existing runtime pool, and migrations remain explicit.
