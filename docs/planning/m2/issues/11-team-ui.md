## Goal

Connect owner team and workspace settings UI. Part of M2 (specification sections 4, 6, 8, 10–12, 14–17); planning tracker #27.

## Dependencies and order

Order 11. Requires: #35 (Connect authentication and workspace UI); #31 (Enforce workspace roles and membership revocation); #33 (Implement staff and client invitation lifecycle)

## Estimate

Specification allocation: 0.25 hours within the original 18-hour M2 target. Working estimate: 1 hours including focused tests/docs. These are effort estimates, not deadlines or guarantees; review/CI delays may add time. Do not drop required security or delivery to fit the target.

## Scope

Build owner-only team membership list, staff invitation create/list/revoke, staff access revocation and workspace name/IANA-timezone/default-reminder settings forms using #31/#33 APIs. Show role labels and last-owner refusal clearly. Staff continue managing client contacts via #36, without access to owner team/settings pages.

## Expected files

apps/web/src/features/workspace/; apps/web/src/api/; apps/web/tests/. Paths are anticipated; add focused test files and update the root lockfile only if dependencies change. Generated Prisma client is regenerated, never edited.

## Acceptance criteria

- [ ] Owner can manage staff/invitations and validated settings with persisted API results. Staff/client are denied owner pages and server mutations. Last-owner access cannot be removed. Loading/error/empty/pagination, pending-submit protection, confirmations and mobile keyboard-accessible forms work. Stale membership changes clear unauthorized state.
- [ ] Real backend persistence, safe error handling and relevant negative/concurrent tests pass; API/setup documentation reflects delivered behavior.

## Security considerations

Enforce server-backed policies; do not infer authority from selected workspace or cached role. Preserve CSRF protections and avoid bearer tokens in UI state or errors.

## Verification commands and manual checks

Run from repository root with Node 24.21.0/npm 11.19.0: `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build`, `npm run format:check`. For persistence changes: `npm run prisma:validate`, `npm run prisma:generate`, `npm run db:prepare-tests`, `npm run test:integration`; read docs/development/prisma.md and docs/development/local-postgresql.md before operations, using only marked test resources. For browser workflows: `npm run test:browser:install` then `npm run test:e2e`, following docs/testing/README.md. Run the task-specific acceptance cases above; native sink capture applies to #16 and its invitation/reset producers. New guarded seed/mail commands must be documented with their implementation; none are claimed to exist today. Record actual results and inspect the actual PR CI run before merging.

## Explicitly deferred

Client management UI (#36), audit viewer (#40), ownership transfer, custom permissions and reminder execution (M5).

## Delivery workflow

Start `feature/39-<short-description>` from up-to-date dev; move the project card to In Progress. Mandatory senior-code-reviewer review of every changed file and user fix selection precede staging/commit. Include `Closes #39` in commit body. Merge only passing work into dev, push dev, close issue identifying branch/target, then mark Done with evidence. No main promotion or M2 implementation is authorized by planning issue #27.
