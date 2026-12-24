## Goal

Connect client management and contact invitation UI. Part of M2 (specification sections 4, 6, 8, 10–12, 14–17); planning tracker #27.

## Dependencies and order

Order 10. Requires: #35 (Connect authentication and workspace UI); #32 (Deliver authorized client management API); #33 (Implement staff and client invitation lifecycle)

## Estimate

Specification allocation: 0.5 hours within the original 18-hour M2 target. Working estimate: 1.5 hours including focused tests/docs. These are effort estimates, not deadlines or guarantees; review/CI delays may add time. Do not drop required security or delivery to fit the target.

## Scope

Build client list/detail/create/edit/archive/reactivate and client-contact invitation screens using #32/#33 APIs. Owner and staff can manage clients/contacts; clients see only their safe own account context. Use real API data, bounded pagination, search/active/archive filters and filter reset. Label future request/recurrence overview sections unavailable.

## Expected files

apps/web/src/features/clients/; apps/web/src/api/; apps/web/tests/. Paths are anticipated; add focused test files and update the root lockfile only if dependencies change. Generated Prisma client is regenerated, never edited.

## Acceptance criteria

- [ ] Loading/error/empty states, deterministic pagination and responsive accessible forms work with the real backend. Archive/reactivate and contact-access revocation require confirmation. Server errors and revoked permissions refresh safely. A client cannot view the directory or internal notes; staff cannot access another tenant.
- [ ] Real backend persistence, safe error handling and relevant negative/concurrent tests pass; API/setup documentation reflects delivered behavior.

## Security considerations

Keep internal notes/contact directory out of client-safe DTOs; UI visibility never substitutes for server permission checks. Do not leak invitation tokens through errors or browser storage.

## Verification commands and manual checks

Run from repository root with Node 24.21.0/npm 11.19.0: `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build`, `npm run format:check`. For persistence changes: `npm run prisma:validate`, `npm run prisma:generate`, `npm run db:prepare-tests`, `npm run test:integration`; read docs/development/prisma.md and docs/development/local-postgresql.md before operations, using only marked test resources. For browser workflows: `npm run test:browser:install` then `npm run test:e2e`, following docs/testing/README.md. Run the task-specific acceptance cases above; native sink capture applies to #16 and its invitation/reset producers. New guarded seed/mail commands must be documented with their implementation; none are claimed to exist today. Record actual results and inspect the actual PR CI run before merging.

## Explicitly deferred

Owner team/settings UI is #39; organization audit API/viewer is #40. Dashboard metrics, request overview and recurring management remain later milestones.

## Delivery workflow

Start `feature/36-<short-description>` from up-to-date dev; move the project card to In Progress. Mandatory senior-code-reviewer review of every changed file and user fix selection precede staging/commit. Include `Closes #36` in commit body. Merge only passing work into dev, push dev, close issue identifying branch/target, then mark Done with evidence. No main promotion or M2 implementation is authorized by planning issue #27.
