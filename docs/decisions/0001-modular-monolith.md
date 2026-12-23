# ADR 0001: Modular monolith and npm workspaces

**Status:** Accepted design; web/API workspace scaffold introduced in issue #2. Issue #3 adds the native/local PostgreSQL helper; issue #4 adds the independent idle worker/API foundation; domain/job implementation remains pending.

**Source:** Specification sections 1 and 9; issue #1.

## Context

The six-week MVP needs a real browser/API workflow plus recurring background work, with code understandable and testable within the 108-hour planning budget.

## Decision

Use strict TypeScript and npm workspaces for `apps/web` and `apps/api`. React/Vite owns the browser; Express owns HTTP. Run API and worker as separate Node processes from the API workspace, sharing domain functions and infrastructure adapters. Organize by feature with thin routing, explicit authorization, and useful data access boundaries. Add `packages/shared` only when DTOs or validation are actually shared.

Use PostgreSQL/Prisma, private S3-compatible storage, and an SMTP abstraction. The original Compose setup decision is superseded by [ADR 0005](0005-defer-docker.md): M1 uses native/local PostgreSQL, M2 introduces a local SMTP sink, and M4 introduces private development storage. Docker/Compose is deferred. Pin compatible tool/dependency versions and commit the lockfile during scaffolding.

## Consequences

One codebase and database simplify transactions and testing. Separate worker startup allows independent operation, but it requires its own lifecycle and readiness/operational handling. A minimal durable SMTP delivery worker arrives with M2 invitations and configured password resets; later features add their notification types, and M5 adds recurrence/reminder processing. An M1 worker entry point alone is not a scheduler or delivery system. No microservices, event bus, or generic repository framework is required.

## Validation and ownership

Issue #2 scaffolds the workspace, #3 supplies native/local PostgreSQL setup, and #4 supplies API/worker entry points. Record actual build/startup check results in each implementation PR; the architecture-only issue #1 ran no runtime checks.
