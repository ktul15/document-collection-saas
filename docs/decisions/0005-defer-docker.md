# ADR 0005: Defer Docker and stage development services

**Status:** Accepted user decision. Issue #3 implements isolated native/local PostgreSQL; M2/M4 services remain pending.

**Source:** User-requested scope change tracked in [issue #15](https://github.com/ktul15/document-collection-saas/issues/15). Supersedes only the local Compose portion of [ADR 0001](0001-modular-monolith.md); runtime boundaries and PostgreSQL/Prisma remain unchanged.

## Context

The user wants to defer Docker. Requiring PostgreSQL, object storage, and a mail sink together in M1 adds service setup before the email and upload workflows need it.

## Decision

| Stage | Setup and validation responsibility |
|---|---|
| M1 — [#3](https://github.com/ktul15/document-collection-saas/issues/3) | Native/local PostgreSQL, project development database/role, safe .env.example placeholders, authenticated SQL, readiness and restart persistence, documented startup/shutdown and guarded local reset. |
| M1 — [#4](https://github.com/ktul15/document-collection-saas/issues/4) | Load/validate configuration needed by implemented M1 behavior; database-aware readiness and API/worker lifecycle. Do not require or connect to unused SMTP/storage services. |
| M1 — [#5](https://github.com/ktul15/document-collection-saas/issues/5) | Prisma schema, reviewed migrations, and real PostgreSQL constraint/transaction tests. |
| M2 — [#16](https://github.com/ktul15/document-collection-saas/issues/16) | Native Mailpit or equivalent local SMTP sink and minimal durable asynchronous invitation/reset delivery, with send/capture, retry, lease recovery, and eligibility tests. Must work before M2 email workflows are complete. |
| M4 — [#17](https://github.com/ktul15/document-collection-saas/issues/17) | Native MinIO or equivalent private S3-compatible development service/adapter, idempotent bucket setup, authenticated access, anonymous denial, restart persistence, and guarded reset before upload acceptance. |

SMTP/storage settings become required with their enabled workflows; invalid settings must never silently disable an enabled feature. M3/M4 notification events extend the M2 foundation and M5 adds recurrence/reminders. Deferral does not relax tenant authorization, real persistence, private-file access, asynchronous email, or failure handling requirements.

No Docker installation, Compose file, application packaging, or service provisioning is part of this planning change. Reconsider optional orchestration only through a later explicitly approved decision. Native tool/service versions and exact installation steps will be verified by their implementation issues; no new version or provider is selected here. Inspect existing installations before changing anything. Paid or remote services require separate authorization.

## Consequences

Developers initially manage a local PostgreSQL process rather than a Compose stack. The three service setups must still be documented and reproducible when delivered, with project-scoped data and clearly separate destructive resets. CI must supply an isolated PostgreSQL instance; select and verify runner-native provisioning in #9 without requiring developer-installed Docker. Environment-dependent commands must not target production.

The M1 task count, dependency keys, and 18-hour planning target stay unchanged; #3 retains its 1.5-hour target for narrower work. Estimate #16/#17 during their milestone planning rather than treating deferred work as free or completed. Issue #3 remains Todo; #16/#17 begin Todo. GitHub is authoritative for future status changes.

## Validation

This decision is documentation only. Check local links, JSON/task consistency, scope references, and whitespace; synchronize the revised GitHub issue bodies. No PostgreSQL installation, database setup, SMTP/storage readiness, Docker check, or application behavior is claimed by this change. Historical issue #2 validation remains intact with a supersession note.

## Issue #3 implementation evidence

The project uses PostgreSQL 18 binaries with an isolated cluster under ignored `.local/postgres/`, bound to `127.0.0.1:55432`. See the [setup guide](../development/local-postgresql.md) and [validation record](../planning/m1/validation-issue-3.md). Application DB integration and remaining service setups are still deferred to their feature issues.
