## Goal

Add client-aware membership constraints. Part of M2 (specification sections 4, 6, 8, 10–12, 14–17); planning tracker #27.

## Dependencies and order

Order 2. Requires: #28 (Secure session lifecycle and authenticated registration)

## Estimate

Specification allocation: 1 hours within the original 18-hour M2 target. Working estimate: 2.5 hours including focused tests/docs. These are effort estimates, not deadlines or guarantees; review/CI delays may add time. Do not drop required security or delivery to fit the target.

## Scope

Add Client business name, optional reference/contact metadata/internal notes, archivedAt and tenant keys/indexes. Introduce CLIENT role and required clientId together; OWNER/STAFF must have null clientId. Add same-organization composite foreign keys and preserve unique organization/user membership. Define restricted deletion and explicit revoked-membership reactivation rules.

## Expected files

apps/api/prisma/schema.prisma; apps/api/prisma/migrations/<new>/migration.sql; apps/api/tests/integration/; docs/data-model.md. Paths are anticipated; add focused test files and update the root lockfile only if dependencies change. Generated Prisma client is regenerated, never edited.

## Acceptance criteria

- [ ] Reviewed additive migration applies on clean and existing M1 databases. Cross-tenant client references, CLIENT without a client and staff with a client fail in PostgreSQL. Duplicate organization membership is rejected. Existing owner registrations remain valid.
- [ ] Real backend persistence, safe error handling and relevant negative/concurrent tests pass; API/setup documentation reflects delivered behavior.

## Security considerations

Constraints supplement authorization. Do not edit applied M1 migration or generate client code by hand; no schema push. Real DB negative tests verify constraints.

## Verification commands and manual checks

Run from repository root with Node 24.21.0/npm 11.19.0: `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build`, `npm run format:check`. For persistence changes: `npm run prisma:validate`, `npm run prisma:generate`, `npm run db:prepare-tests`, `npm run test:integration`; read docs/development/prisma.md and docs/development/local-postgresql.md before operations, using only marked test resources. For browser workflows: `npm run test:browser:install` then `npm run test:e2e`, following docs/testing/README.md. Run the task-specific acceptance cases above; native sink capture applies to #16 and its invitation/reset producers. New guarded seed/mail commands must be documented with their implementation; none are claimed to exist today. Record actual results and inspect the actual PR CI run before merging.

## Explicitly deferred

Templates, requests, submissions, storage and contact invitations themselves.

## Delivery workflow

Start `feature/29-<short-description>` from up-to-date dev; move the project card to In Progress. Mandatory senior-code-reviewer review of every changed file and user fix selection precede staging/commit. Include `Closes #29` in commit body. Merge only passing work into dev, push dev, close issue identifying branch/target, then mark Done with evidence. No main promotion or M2 implementation is authorized by planning issue #27.
