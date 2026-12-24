## Goal

Deliver owner-only audit history API and UI. Part of M2 (specification sections 4, 6, 8, 10–12, 14–17); planning tracker #27.

## Dependencies and order

Order 12. Requires: #35 (Connect authentication and workspace UI); #31 (Enforce workspace roles and membership revocation); #30 (Introduce security-action audit persistence)

## Estimate

Specification allocation: 0.25 hours within the original 18-hour M2 target. Working estimate: 1.5 hours including focused tests/docs. These are effort estimates, not deadlines or guarantees; review/CI delays may add time. Do not drop required security or delivery to fit the target.

## Scope

Implement GET /organizations/:orgId/audit-events and a read-only owner history page with bounded deterministic pagination, whitelisted action/entity/date filters and timestamps. Apply the user-approved owner-only organization-history decision in ADR 0006, resolving the section 4/FR-12 discrepancy. Staff request activity remains M3/M4.

## Expected files

apps/api/src/modules/audit/; apps/api/tests/; apps/web/src/features/workspace/; apps/web/src/api/; apps/web/tests/; docs/api.md. Paths are anticipated; add focused test files and update the root lockfile only if dependencies change. Generated Prisma client is regenerated, never edited.

## Acceptance criteria

- [ ] Owners see sanitized events only in their organization. Staff/client are denied organization history; guessed organization IDs, list/search/filter/pagination cannot cross tenant scope. API exposes no audit update/delete actions. Real UI provides loading/error/empty states, filter reset, accessible responsive history and timestamps.
- [ ] Real backend persistence, safe error handling and relevant negative/concurrent tests pass; API/setup documentation reflects delivered behavior.

## Security considerations

Validate filter/ordering inputs, cap page size and sanitize metadata/actor projection. Never expose secrets, private mail bodies or unrelated account-global security activity. Server authorization remains authoritative.

## Verification commands and manual checks

Run from repository root with Node 24.21.0/npm 11.19.0: `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build`, `npm run format:check`. For persistence changes: `npm run prisma:validate`, `npm run prisma:generate`, `npm run db:prepare-tests`, `npm run test:integration`; read docs/development/prisma.md and docs/development/local-postgresql.md before operations, using only marked test resources. For browser workflows: `npm run test:browser:install` then `npm run test:e2e`, following docs/testing/README.md. Run the task-specific acceptance cases above; native sink capture applies to #16 and its invitation/reset producers. New guarded seed/mail commands must be documented with their implementation; none are claimed to exist today. Record actual results and inspect the actual PR CI run before merging.

## Explicitly deferred

Request-level activity for staff (M3/M4), exports, audit backfill and administrative event editing.

## Delivery workflow

Start `feature/40-<short-description>` from up-to-date dev; move the project card to In Progress. Mandatory senior-code-reviewer review of every changed file and user fix selection precede staging/commit. Include `Closes #40` in commit body. Merge only passing work into dev, push dev, close issue identifying branch/target, then mark Done with evidence. No main promotion or M2 implementation is authorized by planning issue #27.
