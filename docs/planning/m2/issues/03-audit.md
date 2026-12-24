## Goal

Introduce security-action audit persistence. Part of M2 (specification sections 4, 6, 8, 10–12, 14–17); planning tracker #27.

## Dependencies and order

Order 3. Requires: #29 (Add client-aware membership constraints)

## Estimate

Specification allocation: 0.75 hours within the original 18-hour M2 target. Working estimate: 2 hours including focused tests/docs. These are effort estimates, not deadlines or guarantees; review/CI delays may add time. Do not drop required security or delivery to fit the target.

## Scope

Add tenant-owned append-only AuditEvent and a small transaction-aware sanitized event writer. Wire registration/login/logout and define events for subsequent membership, invitation, reset and client archive/reactivation tasks. Link successful resets to accessible organizations without inventing a tenant for unknown emails. Define global failed-login handling as sanitized operational security logs, not cross-tenant audit data.

## Expected files

apps/api/prisma/; apps/api/src/modules/audit/; apps/api/src/modules/auth/; apps/api/tests/; docs/api.md; docs/data-model.md. Paths are anticipated; add focused test files and update the root lockfile only if dependencies change. Generated Prisma client is regenerated, never edited.

## Acceptance criteria

- [ ] Business transaction rollback removes its audit event. Events contain actor/system identity, action, entity ID, timestamp and bounded whitelisted metadata. Application exposes no update/delete audit API; tokens/passwords and mail bodies never enter audits. Tests assert redaction and rollback.
- [ ] Real backend persistence, safe error handling and relevant negative/concurrent tests pass; API/setup documentation reflects delivered behavior.

## Security considerations

Tenant-scoped event writes and access; no sensitive contact/internal-note snapshots. Failed authentication must not reveal whether an email exists.

## Verification commands and manual checks

Run from repository root with Node 24.21.0/npm 11.19.0: `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build`, `npm run format:check`. For persistence changes: `npm run prisma:validate`, `npm run prisma:generate`, `npm run db:prepare-tests`, `npm run test:integration`; read docs/development/prisma.md and docs/development/local-postgresql.md before operations, using only marked test resources. For browser workflows: `npm run test:browser:install` then `npm run test:e2e`, following docs/testing/README.md. Run the task-specific acceptance cases above; native sink capture applies to #16 and its invitation/reset producers. New guarded seed/mail commands must be documented with their implementation; none are claimed to exist today. Record actual results and inspect the actual PR CI run before merging.

## Explicitly deferred

Full audit viewer and historical backfill; viewer is a later task in this M2 plan.

## Delivery workflow

Start `feature/30-<short-description>` from up-to-date dev; move the project card to In Progress. Mandatory senior-code-reviewer review of every changed file and user fix selection precede staging/commit. Include `Closes #30` in commit body. Merge only passing work into dev, push dev, close issue identifying branch/target, then mark Done with evidence. No main promotion or M2 implementation is authorized by planning issue #27.
