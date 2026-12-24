## Goal

Deliver authorized client management API. Part of M2 (specification sections 4, 6, 8, 10–12, 14–17); planning tracker #27.

## Dependencies and order

Order 5. Requires: #31 (Enforce workspace roles and membership revocation)

## Estimate

Specification allocation: 1.25 hours within the original 18-hour M2 target. Working estimate: 3 hours including focused tests/docs. These are effort estimates, not deadlines or guarantees; review/CI delays may add time. Do not drop required security or delivery to fit the target.

## Scope

Implement list/create/detail/edit and archive/reactivate client endpoints. Owner/staff manage business name/reference/contact metadata/internal notes; bounded search, active/archive filters, deterministic pagination default 20/max 100. Clients may read only their active own record via a safe projection. Recheck archived-client eligibility on every client call and invitation operation.

## Expected files

apps/api/src/modules/clients/; apps/api/tests/; docs/api.md. Paths are anticipated; add focused test files and update the root lockfile only if dependencies change. Generated Prisma client is regenerated, never edited.

## Acceptance criteria

- [ ] Staff can still view archived records; archive preserves history, disables client access and blocks invitations/new activity. Reactivation restores eligible active memberships, not revoked memberships. Lists/search and guessed IDs cannot cross tenant/client scope. Mutations are validated, CSRF protected and archive/reactivate audited.
- [ ] Real backend persistence, safe error handling and relevant negative/concurrent tests pass; API/setup documentation reflects delivered behavior.

## Security considerations

Explicit organization and client query predicates; client DTO never exposes internal notes. No hard delete. Concurrency tests cover archive versus client access/state mutation.

## Verification commands and manual checks

Run from repository root with Node 24.21.0/npm 11.19.0: `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build`, `npm run format:check`. For persistence changes: `npm run prisma:validate`, `npm run prisma:generate`, `npm run db:prepare-tests`, `npm run test:integration`; read docs/development/prisma.md and docs/development/local-postgresql.md before operations, using only marked test resources. For browser workflows: `npm run test:browser:install` then `npm run test:e2e`, following docs/testing/README.md. Run the task-specific acceptance cases above; native sink capture applies to #16 and its invitation/reset producers. New guarded seed/mail commands must be documented with their implementation; none are claimed to exist today. Record actual results and inspect the actual PR CI run before merging.

## Explicitly deferred

Open/completed request counts, due dates and recurring-rule overview await M3/M5 tables; show honest unavailable sections rather than fabricated zero metrics.

## Delivery workflow

Start `feature/32-<short-description>` from up-to-date dev; move the project card to In Progress. Mandatory senior-code-reviewer review of every changed file and user fix selection precede staging/commit. Include `Closes #32` in commit body. Merge only passing work into dev, push dev, close issue identifying branch/target, then mark Done with evidence. No main promotion or M2 implementation is authorized by planning issue #27.
