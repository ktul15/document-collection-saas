## Goal

Verify M2 isolation and end-to-end exit. Part of M2 (specification sections 4, 6, 8, 10–12, 14–17); planning tracker #27.

## Dependencies and order

Order 14. Requires: #36 (Connect client management and contact invitation UI); #39 (Connect owner team and workspace settings UI); #40 (Deliver owner-only audit history API and UI); #37 (Add guarded synthetic M2 demo seeds)

## Estimate

Specification allocation: 1.5 hours within the original 18-hour M2 target. Working estimate: 3 hours including focused tests/docs. These are effort estimates, not deadlines or guarantees; review/CI delays may add time. Do not drop required security or delivery to fit the target.

## Scope

Extend shared guarded real PostgreSQL and Chromium harnesses for registration session, login/logout, workspace switching, client administration, invitation through local sink, reset and revoked access. Add explicit two-tenant and same-tenant two-client read/write/list/search tests, disabled/archived state checks, role matrix, invalid ID handling, token races and worker recovery. Update clean setup, contracts, M2 evidence and M3 handoff; inspect each actual PR CI run before merge.

## Expected files

apps/api/tests/integration/; apps/api/tests/e2e/; apps/web/tests/; .github/workflows/ci.yml; docs/testing/README.md; docs/planning/m2/; docs/implementation-checklist.md; README.md. Paths are anticipated; add focused test files and update the root lockfile only if dependencies change. Generated Prisma client is regenerated, never edited.

## Acceptance criteria

- [ ] Unit/API/database/browser checks exercise persisted state and actual SMTP sink without mocks for acceptance. Capture exact commands/results and remaining limitations. Integration includes CSRF, last-owner races, invitation accept/revoke, reset session invalidation, duplicate jobs, lease reclamation/stale acknowledgment and no cross-scope audit access. M2 is not Done if required delivery/UI/isolation is missing. Files/download isolation is explicitly tracked for #17/M4 rather than claimed tested now. Include account-global reset delivery with zero/multiple memberships and concurrent old-password login/reset regression.
- [ ] Real backend persistence, safe error handling and relevant negative/concurrent tests pass; API/setup documentation reflects delivered behavior.

## Security considerations

Reuse exclusive guarded DB lifecycle and synthetic data. CI binds SMTP locally, uses test keys and publishes no email body/token artifacts. Preserve DB-independent unit tests and existing M1 registration checks.

## Verification commands and manual checks

Run from repository root with Node 24.21.0/npm 11.19.0: `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build`, `npm run format:check`. For persistence changes: `npm run prisma:validate`, `npm run prisma:generate`, `npm run db:prepare-tests`, `npm run test:integration`; read docs/development/prisma.md and docs/development/local-postgresql.md before operations, using only marked test resources. For browser workflows: `npm run test:browser:install` then `npm run test:e2e`, following docs/testing/README.md. Run the task-specific acceptance cases above; native sink capture applies to #16 and its invitation/reset producers. New guarded seed/mail commands must be documented with their implementation; none are claimed to exist today. Record actual results and inspect the actual PR CI run before merging.

## Explicitly deferred

File/download isolation (M4), recurring/reminder load (M5), full manual lifecycle demo (M4), external deployment and production load claims.

## Delivery workflow

Start `feature/38-<short-description>` from up-to-date dev; move the project card to In Progress. Mandatory senior-code-reviewer review of every changed file and user fix selection precede staging/commit. Include `Closes #38` in commit body. Merge only passing work into dev, push dev, close issue identifying branch/target, then mark Done with evidence. No main promotion or M2 implementation is authorized by planning issue #27.
